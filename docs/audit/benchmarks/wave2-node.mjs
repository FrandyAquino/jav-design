/** Copiar a la raíz de una copia aislada. Solo Node 24 y tsx, sin navegador ni proveedor. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { pagesFixture } from "./scripts/benchmark/pagesFixture.ts";

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const quantile = p => sorted[Math.ceil(sorted.length * p) - 1];
  return { n: values.length, p50: quantile(.5), p95: quantile(.95), max: sorted.at(-1), values };
}

async function home() {
  // Mismo adaptador que homeMount.test.ts. El inspector de color necesita un DOM.
  // Suspense devuelve la reserva de Inicio. No se miden estilos, efectos ni pintura.
  const reactAdapter = import.meta.url + "?ssr";
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name === "react" && context.parentURL?.includes("/src/editor/")) return { url: reactAdapter, shortCircuit: true };
      return next(name, context);
    },
    load(url, context, next) {
      const module = source => ({ source, format: "module", shortCircuit: true });
      if (url === reactAdapter) return module(`
        export * from "react";
        export {default} from "react";
        import {useSyncExternalStore as read} from "react";
        export function useSyncExternalStore(subscribe, snapshot) { return read(subscribe, snapshot, snapshot); }
      `);
      if (url.endsWith(".css")) return module("export default {}");
      if (url.endsWith("/inspector/Inspector.tsx")) return module("export const Inspector = () => null");
      return next(url, context);
    },
  });
  try {
    const { App } = await import("./src/editor/app/App.tsx");
    const { useEditor } = await import("./src/editor/state/store.ts");
    const { doc, nodes } = pagesFixture();
    const initial = { ...useEditor.getInitialState() };
    useEditor.setState({ doc, docId: "qa", pageId: doc.pages[0].id, connected: true });
    Object.assign(useEditor.getInitialState(), useEditor.getState());
    function measure(search) {
      globalThis.location = { search };
      const cpu = process.cpuUsage();
      const start = performance.now();
      const markup = renderToString(createElement(App));
      const ms = performance.now() - start;
      const { system, user } = process.cpuUsage(cpu);
      const count = markup.match(/data-jav-id=/g)?.length ?? 0;
      if (search) assert.equal(count, nodes);
      else assert.match(markup, /Abriendo Inicio/);
      return { count, ms, cpuMs: (system + user) / 1000 };
    }
    const samples = { home: [], editor: [] };
    for (let i = -2; i < 20; i++) {
      for (const name of (i % 2 ? ["home", "editor"] : ["editor", "home"])) {
        const run = measure(name === "home" ? "" : "?view=editor");
        if (i >= 0) samples[name].push(run);
      }
    }
    Object.assign(useEditor.getInitialState(), initial);
    useEditor.setState(initial, true);
    delete globalThis.location;
    return Object.fromEntries(Object.entries(samples).map(([name, rows]) => {
      assert.ok(rows.every(row => row.count === rows[0].count));
      return [name, { nodeViews: rows[0].count, ms: stats(rows.map(r => r.ms)), cpuMs: stats(rows.map(r => r.cpuMs)) }];
    }));
  } finally { hooks.deregister(); }
}

async function traces() {
  const { createSendDiagnostics } = await import("./src/editor/services/sendDiagnostics.ts");
  const { TurnDiagnostics } = await import("./src/server/agents/turnDiagnostics.ts");
  const { parseSettings } = await import("./src/core/agents/settings.ts");
  const settings = parseSettings("codex", {});
  const key = randomUUID();
  const samples = [[], []];
  for (let i = -4; i < 40; i++) {
    const runs = Array.from({ length: 200 }, (_, n) => ({ ref: randomUUID(), threadId: "t" + n, revision: n + 1 }));
    for (const trace of i % 2 ? [true, false] : [false, true]) {
      const editor = createSendDiagnostics(undefined, { trace });
      const server = new TurnDiagnostics(undefined, { trace });
      const start = performance.now();
      for (const { ref, threadId, revision } of runs) {
        const thread = { id: threadId, provider: "codex", sessions: {} };
        editor.begin(ref, threadId);
        if (revision % 2) editor.stage(ref, "capture");
        editor.sent(ref);
        server.begin(thread, "designer", "codex", settings, ["dato ficticio"], { sendRef: ref, preparationMs: 0, queueWaitMs: 0 });
        const turnId = thread.turnDiagnostics[0].id;
        const call = "fixture-" + revision;
        server.observe(thread, { type: "thread.started" });
        server.observe(thread, { type: "item.started", item: { type: "mcp_tool_call", id: call } });
        editor.observe(thread);
        editor.ack(ref, "accepted", threadId);
        server.observe(thread, { type: "item.completed", item: { type: "agent_message", text: "privado" } });
        const observed = { documentKey: key, revision };
        const commit = server.commit(thread, turnId, call, observed);
        if (trace) {
          editor.received(commit, observed);
          editor.frame(commit, { ...observed, editableToolCallId: commit.toolCallId });
        }
        server.finish(thread, "success");
      }
      // Cota conservadora por turno completo, sin dividir por el número de eventos.
      const perTurn = (performance.now() - start) / runs.length;
      if (i >= 0) samples[Number(trace)].push(perTurn);
      for (const events of [server.traceSnapshot(), editor.traceSnapshot()]) {
        assert.equal(events.length, trace ? 200 : 0);
        assert.doesNotMatch(JSON.stringify(events), /privado|dato ficticio|fixture-/);
      }
      if (trace) assert.ok(editor.snapshot().every(row => row.firstEditableFrameMs !== undefined));
    }
  }
  return { offMsPerTurn: stats(samples[0]), onMsPerTurn: stats(samples[1]), overheadMsPerTurn: stats(samples[1].map((ms, i) => ms - samples[0][i])) };
}

const mode = process.argv[2];
assert.ok(mode === "home" || mode === "trace");
console.log(JSON.stringify({ node: process.version, mode, measurements: await (mode === "home" ? home() : traces()) }));
