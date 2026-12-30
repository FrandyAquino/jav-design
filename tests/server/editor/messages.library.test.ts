import assert from "node:assert/strict";
import { test } from "node:test";
import type { WebSocket } from "ws";
import type { AgentRunner } from "../../../src/server/agents/runner.ts";
import { LibraryConflictError } from "../../../src/server/api/libraryRpc.ts";
import { EDITOR_ORIGIN } from "../../../src/server/api/editorOrigin.ts";
import type { Rpc } from "../../../src/server/api/rpc.ts";
import type { EditorHub } from "../../../src/server/editor/hub.ts";
import {
  createEditorMessageHandler,
  createLibraryChangeNotifier,
  LIBRARY_CHANGED_DELAY_MS,
  libraryActionParams,
  type EditorMessage,
} from "../../../src/server/editor/messages.ts";
import type { DocStore } from "../../../src/server/storage/documents.ts";

// Spec 032 · D11 (WS del editor) y D7/S9 (difusión con antirrebote).

type Sent = Record<string, unknown>;

function socket() {
  const sent: Sent[] = [];
  const ws = { send: (s: string) => sent.push(JSON.parse(s) as Sent) } as unknown as WebSocket;
  return { ws, sent };
}

function make(rpcImpl: Partial<Record<"listLibraries" | "library", (p: Record<string, unknown>) => Promise<unknown>>>) {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const rpc = {
    async listLibraries(p: Record<string, unknown>) {
      calls.push({ method: "listLibraries", params: p });
      return rpcImpl.listLibraries!(p);
    },
    async library(p: Record<string, unknown>) {
      calls.push({ method: "library", params: p });
      return rpcImpl.library!(p);
    },
  } as unknown as Rpc;
  const handle = createEditorMessageHandler({
    hub: {} as EditorHub,
    rpc,
    store: {} as DocStore,
    agents: {} as AgentRunner,
    launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"],
  });
  return { handle, calls };
}

const HOSTILE = { agent: "Nova · Diseño", docId: "otro", chat: true, group: { id: "g1" }, noRemote: false, readOnly: false, askConflicts: false };
const msg = (m: Record<string, unknown>) => m as unknown as EditorMessage;

const DONE = { ok: true, action: "use", summary: "Usar «Botón» de «Kit Marca»", added: [{ original: "btn", id: "labcd_btn", name: "Botón" }], updated: [], kept: [], removed: [], warnings: ["w"], conflicts: ["$x"], library: { id: "lib-aaaaaaaaaa", name: "Kit" } };

test("library:list: solo `library` y firma «Tú»; respuesta solo a ese socket con units {items, total}", async () => {
  const { handle, calls } = make({
    listLibraries: async () => ({ self: null, available: [], links: [], units: [{ id: "btn", name: "Botón", kind: "component" }], unitsTotal: 230, secret: "x" }),
  });
  const { ws, sent } = socket();
  await handle(ws, msg({ type: "library:list", ref: "r1", library: "Kit Marca", ...HOSTILE }));
  assert.deepEqual(calls, [{ method: "listLibraries", params: { library: "Kit Marca", agent: "Tú" } }]);
  assert.deepEqual(sent, [{ type: "library:list", ref: "r1", ok: true, self: null, available: [], links: [], units: { items: [{ id: "btn", name: "Botón", kind: "component" }], total: 230 } }]);
});

test("library:list: `library` no texto o largo no llega; error → ok:false sin relanzar", async () => {
  const { handle, calls } = make({ listLibraries: async () => { throw new Error("No se pudo leer"); } });
  const { ws, sent } = socket();
  await handle(ws, msg({ type: "library:list", ref: "r2", library: { toString: () => "x" } }));
  await handle(ws, msg({ type: "library:list", ref: "r3", library: "x".repeat(201) }));
  assert.deepEqual(calls.map((c) => c.params), [{ agent: "Tú" }, { agent: "Tú" }]);
  assert.deepEqual(sent, [
    { type: "library:list", ref: "r2", ok: false, error: "No se pudo leer" },
    { type: "library:list", ref: "r3", ok: false, error: "No se pudo leer" },
  ]);
});

test("library:action campo a campo y firmado «Tú» (agent, docId, group, chat, noRemote del cliente no llegan)", async () => {
  const { handle, calls } = make({ library: async () => DONE });
  const { ws, sent } = socket();
  await handle(ws, msg({ type: "library:action", ref: "a1", action: "update", library: "lib-aaaaaaaaaa", to: "kit", variables: "rename", components: ["a"], ...HOSTILE }));
  assert.deepEqual(calls, [{ method: "library", params: { action: "update", library: "lib-aaaaaaaaaa", components: ["a"], to: "kit", variables: "rename", agent: "Tú", [EDITOR_ORIGIN]: true } }]);
  assert.deepEqual(sent, [
    { type: "library:done", ref: "a1", ok: true, summary: DONE.summary, added: DONE.added, updated: [], kept: [], removed: [], warnings: ["w"], conflicts: ["$x"] },
  ]);
});

test("libraryActionParams: lista blanca de acción y modo, topes, askConflicts solo en «Usar» sin modo", () => {
  for (const action of [undefined, "", "delete", "__proto__", "constructor", 3, ["use"]]) assert.equal(libraryActionParams({ action }), null);
  assert.deepEqual(libraryActionParams({ action: "use", library: "Kit", components: ["a", 4, "", "x".repeat(201), ...Array.from({ length: 30 }, (_, i) => `c${i}`)] }), {
    action: "use",
    library: "Kit",
    components: ["a", ...Array.from({ length: 19 }, (_, i) => `c${i}`)],
    askConflicts: true,
    agent: "Tú",
  });
  assert.deepEqual(libraryActionParams({ action: "use", library: "Kit", variables: "keep" }), { action: "use", library: "Kit", variables: "keep", agent: "Tú" });
  assert.deepEqual(libraryActionParams({ action: "publish", variables: "todo", library: 7, to: {} }), { action: "publish", agent: "Tú" });
  assert.deepEqual(libraryActionParams({ action: "update", askConflicts: true } as Parameters<typeof libraryActionParams>[0]), { action: "update", agent: "Tú" });
});

test("library:action desconocida → ok:false sin llamar al RPC", async () => {
  const { handle, calls } = make({ library: async () => DONE });
  const { ws, sent } = socket();
  await handle(ws, msg({ type: "library:action", ref: "a2", action: "__proto__" }));
  assert.equal(calls.length, 0);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].ok, false);
  assert.equal(sent[0].type, "library:done");
});

test("library:action: conflictos de «Usar» vuelven con sus variables; otros errores, solo el texto", async () => {
  const conflict = { name: "color.primary", here: { type: "color", value: "#000" }, copied: { type: "color", value: "#fff" }, renameTo: "color.primary-2", extra: "no" };
  let fail: Error = new LibraryConflictError("1 variable de «Kit» ya existe en este documento con otro valor", [conflict as never]);
  const { handle, calls } = make({ library: async () => { throw fail; } });
  const { ws, sent } = socket();
  await handle(ws, msg({ type: "library:action", ref: "a3", action: "use", library: "Kit" }));
  assert.equal(calls[0].params.askConflicts, true);
  assert.deepEqual(sent[0], {
    type: "library:done",
    ref: "a3",
    ok: false,
    error: "1 variable de «Kit» ya existe en este documento con otro valor",
    conflicts: [{ name: "color.primary", here: conflict.here, copied: conflict.copied, renameTo: "color.primary-2" }],
  });
  fail = new Error("Un documento no puede usar su propia librería");
  await handle(ws, msg({ type: "library:action", ref: "a4", action: "use", library: "Kit", variables: "replace" }));
  assert.equal(calls[1].params.askConflicts, undefined);
  assert.deepEqual(sent[1], { type: "library:done", ref: "a4", ok: false, error: "Un documento no puede usar su propia librería" });
});

// ── Difusión ──────────────────────────────────────────────────────────

function fakeClock() {
  let now = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let seq = 0;
  return {
    setTimer: (fn: () => void, ms: number) => {
      const t = { at: now + ms, fn, id: ++seq };
      timers.push(t);
      return t.id;
    },
    clearTimer: (id: unknown) => {
      const i = timers.findIndex((t) => t.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
    advance(ms: number) {
      now += ms;
      for (const t of [...timers].sort((a, b) => a.at - b.at)) {
        if (t.at > now) continue;
        timers.splice(timers.indexOf(t), 1);
        t.fn();
      }
    },
  };
}

const LIB = "lib-abcdefghij";
const LIB2 = "lib-0123456789";

test("library:changed: 5 cambios en 1 s → 1 aviso a los 1,5 s, sin contenido", () => {
  const clock = fakeClock();
  const out: unknown[] = [];
  const n = createLibraryChangeNotifier({ broadcast: (m) => out.push(m), setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  for (let i = 0; i < 5; i++) {
    n.change("kit-marca", { library: { id: LIB } });
    clock.advance(200);
  }
  assert.equal(out.length, 0);
  clock.advance(LIBRARY_CHANGED_DELAY_MS - 1000);
  assert.deepEqual(out, [{ type: "library:changed", id: LIB, docId: "kit-marca" }]);
  assert.equal(n.pending, 0);
});

test("library:changed: el reloj no se reinicia (cambios continuos avisan cada 1,5 s)", () => {
  const clock = fakeClock();
  const out: unknown[] = [];
  const n = createLibraryChangeNotifier({ broadcast: (m) => out.push(m), setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  for (let i = 0; i < 30; i++) {
    n.change("kit", { library: { id: LIB } });
    clock.advance(100);
  }
  assert.equal(out.length, 2);
});

test("library:changed: por librería, sin librería nada, id inválido nada, dejar de compartir avisa con el id que tenía", () => {
  const clock = fakeClock();
  const out: { id: string; docId: string }[] = [];
  const n = createLibraryChangeNotifier({ broadcast: (m) => out.push(m), setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  n.change("app", {});
  n.change("app", null);
  n.change("raro", { library: { id: "../../etc" } });
  n.change("raro", { library: { id: { toString: () => LIB } } });
  n.change("kit", { library: { id: LIB } });
  n.change("otra", { library: { id: LIB2 } });
  clock.advance(LIBRARY_CHANGED_DELAY_MS);
  assert.deepEqual(out.map((m) => m.id).sort(), [LIB, LIB2].sort());
  out.length = 0;
  n.change("kit", {});
  clock.advance(LIBRARY_CHANGED_DELAY_MS);
  assert.deepEqual(out, [{ type: "library:changed", id: LIB, docId: "kit" }]);
  out.length = 0;
  n.change("kit", {});
  clock.advance(LIBRARY_CHANGED_DELAY_MS);
  assert.deepEqual(out, []);
});

test("library:changed: dispose cancela los pendientes", () => {
  const clock = fakeClock();
  const out: unknown[] = [];
  const n = createLibraryChangeNotifier({ broadcast: (m) => out.push(m), setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  n.change("kit", { library: { id: LIB } });
  n.dispose();
  clock.advance(LIBRARY_CHANGED_DELAY_MS * 2);
  assert.deepEqual(out, []);
});
