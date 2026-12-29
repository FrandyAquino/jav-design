import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { WebSocket } from "ws";
import type { AgentRunner } from "../../../src/server/agents/runner.ts";
import type { Rpc } from "../../../src/server/api/rpc.ts";
import type { ImportWebResult, WebImportHooks, WebImportInput, WebRpc } from "../../../src/server/api/webRpc.ts";
import type { EditorHub } from "../../../src/server/editor/hub.ts";
import { createEditorMessageHandler, type EditorMessage } from "../../../src/server/editor/messages.ts";
import type { DocStore } from "../../../src/server/storage/documents.ts";

// Importar una web desde el editor (spec 025 · D9, S11): `web:import` → `web:progress`* + un `web:imported`, solo a ese
// socket, campo a campo y firmado «Tú»; `web:cancel` solo del mismo socket y `ref`; cerrar el socket cancela.

type Sent = Record<string, unknown>;

function socket() {
  const sent: Sent[] = [];
  const emitter = new EventEmitter();
  const ws = Object.assign(emitter, { send: (s: string) => sent.push(JSON.parse(s) as Sent) }) as unknown as WebSocket;
  return { ws, sent, close: () => emitter.emit("close") };
}

const RESULT: ImportWebResult = {
  id: "w1",
  name: "localhost · Escritorio 1440",
  origin: "http://localhost:3000",
  device: "desktop",
  width: 1440,
  height: 900,
  nodes: 12,
  texts: 3,
  images: 1,
  svgs: 0,
  placeholders: 0,
  blocked: 0,
  warnings: [],
};

/** Importador de prueba: avisa de dos pasos y espera a que se le suelte (o a que se cancele). */
function fakeWeb(opts: { fail?: string } = {}) {
  const calls: { input: WebImportInput; hooks: WebImportHooks }[] = [];
  let release: () => void = () => {};
  const web: Pick<WebRpc, "runWebImport"> = {
    async runWebImport(input, hooks = {}) {
      calls.push({ input, hooks });
      hooks.onStep?.("launch");
      hooks.onStep?.("load");
      await new Promise<void>((resolve, reject) => {
        release = resolve;
        hooks.signal?.addEventListener("abort", () => reject(new Error("No se pudo importar la web: cancelada")));
      });
      if (opts.fail) throw new Error(opts.fail);
      return RESULT;
    },
  };
  return { web, calls, release: () => release() };
}

function make(web?: Pick<WebRpc, "runWebImport">) {
  return createEditorMessageHandler({
    hub: {} as EditorHub,
    rpc: {} as Rpc,
    // La ventana muestra «d1»/«p1», que también es el destino del servidor.
    store: { active: "d1", activePage: () => "p1" } as unknown as DocStore,
    agents: {} as AgentRunner,
    launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"],
    ...(web ? { web } : {}),
  });
}

const importMsg = (extra: Record<string, unknown> = {}) =>
  ({ type: "web:import", ref: "r1", url: "localhost:3000", device: "mobile", selector: "#precios", docId: "d1", page: "p1", ...extra }) as unknown as EditorMessage;
const tick = () => new Promise((r) => setImmediate(r));

test("web:import: campo a campo y «Tú» aunque el mensaje traiga agent/chat/group/parentId (docId/page solo se comparan)", async () => {
  const fake = fakeWeb();
  const handle = make(fake.web);
  const a = socket();
  const done = handle(a.ws, importMsg({ agent: "Nova · Diseñador", chat: true, group: { id: "g1" }, parentId: "x", width: 999 }));
  await tick();
  assert.deepEqual(fake.calls[0]!.input, { url: "localhost:3000", device: "mobile", selector: "#precios", agent: "Tú", embedFonts: true });
  fake.release();
  await done;
  assert.deepEqual(a.sent, [
    { type: "web:progress", ref: "r1", step: "launch" },
    { type: "web:progress", ref: "r1", step: "load" },
    { type: "web:imported", ref: "r1", ok: true, ...RESULT },
  ]);
});

test("web:import: tipos raros del cliente no pasan (url no texto → vacía; device/selector no texto se omiten)", async () => {
  const fake = fakeWeb();
  const handle = make(fake.web);
  const a = socket();
  const done = handle(a.ws, importMsg({ url: { toString: () => "x" }, device: 3, selector: ["a"] }));
  await tick();
  assert.deepEqual(fake.calls[0]!.input, { url: "", agent: "Tú", embedFonts: true });
  fake.release();
  await done;
});

test("web:progress y web:imported solo al socket que pregunta; un fallo → un único ok:false sin relanzar", async () => {
  const fake = fakeWeb({ fail: "No se pudo importar la web: la página respondió con el error 404" });
  const handle = make(fake.web);
  const a = socket();
  const b = socket();
  const done = handle(a.ws, importMsg());
  await tick();
  fake.release();
  await done; // no lanza
  assert.deepEqual(b.sent, []);
  const replies = a.sent.filter((m) => m.type === "web:imported");
  assert.deepEqual(replies, [{ type: "web:imported", ref: "r1", ok: false, error: "No se pudo importar la web: la página respondió con el error 404" }]);
  assert.ok(!a.sent.some((m) => m.type === "error"));
});

test("web:cancel de otro socket o con otro ref no cancela; el del mismo socket y ref sí", async () => {
  const fake = fakeWeb();
  const handle = make(fake.web);
  const a = socket();
  const b = socket();
  const done = handle(a.ws, importMsg());
  await tick();
  const signal = fake.calls[0]!.hooks.signal!;
  await handle(b.ws, { type: "web:cancel", ref: "r1" } as EditorMessage);
  await handle(a.ws, { type: "web:cancel", ref: "otro" } as EditorMessage);
  assert.equal(signal.aborted, false);
  await handle(a.ws, { type: "web:cancel", ref: "r1" } as EditorMessage);
  assert.equal(signal.aborted, true);
  await done;
  const replies = a.sent.filter((m) => m.type === "web:imported");
  assert.deepEqual(replies, [{ type: "web:imported", ref: "r1", ok: false, error: "Importación cancelada", code: "canceled" }]);
  assert.deepEqual(b.sent, []);
});

test("cerrar el socket cancela la importación en curso", async () => {
  const fake = fakeWeb();
  const handle = make(fake.web);
  const a = socket();
  const done = handle(a.ws, importMsg());
  await tick();
  a.close();
  assert.equal(fake.calls[0]!.hooks.signal!.aborted, true);
  await done;
});

test("una segunda importación en el mismo socket se rechaza sin llamar; sin `web`, desactivada", async () => {
  const fake = fakeWeb();
  const handle = make(fake.web);
  const a = socket();
  const first = handle(a.ws, importMsg());
  await tick();
  await handle(a.ws, importMsg({ ref: "r2" }));
  assert.equal(fake.calls.length, 1);
  assert.deepEqual(a.sent.at(-1), { type: "web:imported", ref: "r2", ok: false, error: "Ya hay una importación de web en curso; espera a que termine.", code: "busy" });
  fake.release();
  await first;

  const off = socket();
  await make()(off.ws, importMsg());
  assert.deepEqual(off.sent, [{ type: "web:imported", ref: "r1", ok: false, error: "La importación de webs está desactivada (JAV_WEB_IMPORT=0)." }]);
});

test("tras web:cancel, un web:import inmediato del mismo socket no responde «en curso» aunque la anterior siga limpiando", async () => {
  // La cancelada tarda en terminar (en el servidor real: matar Chrome y borrar el perfil).
  let finishCleanup: () => void = () => {};
  const cleanup = new Promise<void>((r) => (finishCleanup = r));
  const calls: { input: WebImportInput; hooks: WebImportHooks }[] = [];
  const releases: (() => void)[] = [];
  const web: Pick<WebRpc, "runWebImport"> = {
    async runWebImport(input, hooks = {}) {
      calls.push({ input, hooks });
      hooks.onStep?.("launch");
      await new Promise<void>((resolve, reject) => {
        releases.push(resolve);
        hooks.signal?.addEventListener("abort", () => void cleanup.then(() => reject(new Error("cancelada"))));
      });
      return RESULT;
    },
  };
  const handle = make(web);
  const a = socket();
  const first = handle(a.ws, importMsg());
  await tick();
  await handle(a.ws, { type: "web:cancel", ref: "r1" } as EditorMessage);
  assert.equal(calls[0]!.hooks.signal!.aborted, true);
  const second = handle(a.ws, importMsg({ ref: "r2" }));
  await tick();
  assert.equal(calls.length, 2, "la nueva llegó al importador");
  assert.ok(!a.sent.some((m) => m.type === "web:imported" && m.code === "busy"));
  assert.deepEqual(a.sent.at(-1), { type: "web:progress", ref: "r2", step: "launch" });
  // Un cancel con el ref viejo ya no toca la nueva.
  await handle(a.ws, { type: "web:cancel", ref: "r1" } as EditorMessage);
  assert.equal(calls[1]!.hooks.signal!.aborted, false);
  finishCleanup();
  await first;
  releases[1]!();
  await second;
  const replies = a.sent.filter((m) => m.type === "web:imported");
  assert.deepEqual(replies, [
    { type: "web:imported", ref: "r1", ok: false, error: "Importación cancelada", code: "canceled" },
    { type: "web:imported", ref: "r2", ok: true, ...RESULT },
  ]);
});

test("#21: web:cancel después del commit no oculta el resultado: llega el éxito definitivo", async () => {
  let release: () => void = () => {};
  const web: Pick<WebRpc, "runWebImport"> = {
    async runWebImport(_input, hooks = {}) {
      hooks.onStep?.("insert");
      await new Promise<void>((r) => (release = r)); // el lote ya está confirmado: abortar no lo deshace
      return RESULT;
    },
  };
  const handle = make(web);
  const a = socket();
  const done = handle(a.ws, importMsg());
  await tick();
  await handle(a.ws, { type: "web:cancel", ref: "r1" } as EditorMessage);
  release();
  await done;
  assert.deepEqual(a.sent.filter((m) => m.type === "web:imported"), [{ type: "web:imported", ref: "r1", ok: true, ...RESULT }]);
});
