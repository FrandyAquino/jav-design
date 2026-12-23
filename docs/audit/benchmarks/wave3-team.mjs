/** Copiar a la raíz de la copia aislada. Node SSR. No incluye DOM, estilos ni pintura. */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useEditor } from "./src/editor/state/store.ts";
import { useTeams } from "./src/editor/state/teams.ts";
import { loadPrefs } from "./src/editor/features/agent/prefs.ts";
const version = process.argv[2];
assert.ok(["base", "candidate"].includes(version));
const hooks = registerHooks({
  load(url, context, next) {
    if (url.endsWith(".css")) return { source: "export default {}", format: "module", shortCircuit: true };
    return next(url, context);
  },
});
const { TeamStatus } = await import("./src/editor/features/teams/TeamStatus.tsx");
const team = {
  id: "qa", objective: "Revisar", target: { docId: "doc", pageId: "page", frameId: "a" },
  participants: [], decisions: [], messages: [], generation: 1, round: 1, planRound: 1,
  checkpoint: { changed: 0, reverted: false }, usage: { inputTokens: 0, outputTokens: 0, costKnown: false },
};
const prefs = { ...loadPrefs(), provider: "codex" };
Object.assign(useEditor.getInitialState(), { docId: "doc", connected: true });
const result = {};
for (const phase of ["reviewing", "completed"]) {
  const tasks = Array.from({ length: 5 }, (_, i) => ({ id: String(i), title: "Tarea", dependencies: [], criteria: [], state: phase }));
  const samples = [];
  for (let i = -3; i < 30; i++) {
    Object.assign(useTeams.getInitialState(), { teams: { qa: { ...team, phase, tasks } } });
    const start = performance.now();
    const html = renderToStaticMarkup(createElement(TeamStatus, { prefs, onChat() {} }));
    const duration = performance.now() - start;
    const status = html.match(/<p role="status"[^>]*>([^<]*)<\/p>/)?.[1];
    const counts = Object.fromEntries([...html.matchAll(/<dt>([^<]+)<\/dt><dd[^>]*>(\d+)<\/dd>/g)].map(m => [m[1], Number(m[2])]));
    const approved = phase === "completed" ? 5 : 0;
    if (version === "base") assert.ok(status.includes(approved + "/5 tareas"));
    else {
      assert.equal(counts.Aprobadas, approved);
      assert.equal(counts["Entregadas para revisión"], 5 - approved);
      assert.equal(counts["En curso"], 0);
      assert.equal(counts.Bloqueadas, 0);
    }
    if (i >= 0) samples.push(duration);
    result[phase] = { status, counts };
  }
  const sorted = samples.toSorted((a, b) => a - b);
  result[phase].ssrMs = { n: samples.length, p50: sorted[14], p95: sorted[28], max: sorted[29], samples };
}
hooks.deregister();
console.log(JSON.stringify({ version, result }));
