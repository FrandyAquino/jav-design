import assert from "node:assert/strict";
import { test } from "node:test";
import type { WebSocket } from "ws";
import type { AgentRunner } from "../../../src/server/agents/runner.ts";
import { DOCUMENT_ERRORS, DocumentActionError, type DocumentRpc } from "../../../src/server/api/documentRpc.ts";
import { EDITOR_ORIGIN } from "../../../src/server/api/editorOrigin.ts";
import type { Rpc } from "../../../src/server/api/rpc.ts";
import type { EditorHub } from "../../../src/server/editor/hub.ts";
import { createEditorMessageHandler, type EditorMessage } from "../../../src/server/editor/messages.ts";
import type { DocStore } from "../../../src/server/storage/documents.ts";

// Sprint 6 · `doc:rename` / `doc:duplicate` / `doc:delete` → `doc:managed` solo a este socket, campo a campo.

type Sent = Record<string, unknown>;

function socket() {
  const sent: Sent[] = [];
  const ws = { send: (s: string) => sent.push(JSON.parse(s) as Sent) } as unknown as WebSocket;
  return { ws, sent };
}

function make(documents?: Partial<DocumentRpc>, native = false) {
  const calls: { method: string; params: unknown }[] = [];
  const wrap = <K extends keyof DocumentRpc>(method: K) =>
    (async (params: unknown) => {
      calls.push({ method, params });
      return (documents![method] as (p: unknown) => Promise<unknown>)(params);
    }) as unknown as DocumentRpc[K];
  const handle = createEditorMessageHandler({
    hub: { isNativeEditor: () => native } as unknown as EditorHub,
    rpc: {} as Rpc,
    store: {} as DocStore,
    agents: {} as AgentRunner,
    launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"],
    ...(documents ? { documents: {
      rename: wrap("rename"), duplicate: wrap("duplicate"), remove: wrap("remove"), trash: wrap("trash"), reveal: wrap("reveal"),
    } } : {}),
  });
  return { handle, calls };
}

const msg = (m: Record<string, unknown>) => m as unknown as EditorMessage;

test("doc:rename pasa solo {id, name} y responde doc:managed con el mismo ref", async () => {
  const { handle, calls } = make({ rename: async () => ({ id: "a", name: "Nuevo", active: "a" }) });
  const { ws, sent } = socket();
  await handle(ws, msg({ type: "doc:rename", ref: "r1", id: "a", name: "Nuevo", agent: "Nova", docId: "otro", chat: true }));
  assert.deepEqual(calls, [{ method: "rename", params: { id: "a", name: "Nuevo" } }]);
  assert.deepEqual(sent, [{ type: "doc:managed", ref: "r1", action: "rename", ok: true, id: "a", name: "Nuevo", active: "a" }]);
});

test("doc:duplicate y doc:delete: campo a campo", async () => {
  const { handle, calls } = make({
    duplicate: async () => ({ id: "b", name: "A (copia)", active: "b" }),
    remove: async () => ({ id: "a", active: "b", created: false }),
  });
  const { ws, sent } = socket();
  await handle(ws, msg({ type: "doc:duplicate", ref: "r2", id: "a", name: "x", agent: "Nova" }));
  await handle(ws, msg({ type: "doc:delete", ref: "r3", id: "a", name: "A", force: true }));
  assert.deepEqual(calls, [
    { method: "duplicate", params: { id: "a" } },
    { method: "remove", params: { id: "a", name: "A" } },
  ]);
  assert.deepEqual(sent, [
    { type: "doc:managed", ref: "r2", action: "duplicate", ok: true, id: "b", name: "A (copia)", active: "b" },
    { type: "doc:managed", ref: "r3", action: "delete", ok: true, id: "a", active: "b", created: false },
  ]);
});

test("doc:trash y doc:reveal solo se despachan desde la ventana nativa", async () => {
  const backend: Partial<DocumentRpc> = {
    trash: async () => ({ id: "a", active: "b", created: false }),
    reveal: async () => ({ id: "b", active: "b" }),
    rename: async () => ({ id: "b", name: "Nuevo", active: "b" }),
  };
  const messages = [
    msg({ type: "doc:trash", ref: "t", id: "a", name: "A", path: "/otro", action: "delete" }),
    msg({ type: "doc:reveal", ref: "v", id: "b", name: "ignorado", path: "/otro" }),
    msg({ type: "doc:rename", ref: "r", id: "b", name: "Nuevo", expectedName: "B", path: "/otro" }),
  ];
  const browser = make(backend);
  const remote = socket();
  for (const message of messages.slice(0, 2)) await browser.handle(remote.ws, message);
  assert.deepEqual(browser.calls, []);
  assert.deepEqual(remote.sent.map(body => body.error), [DOCUMENT_ERRORS.nativeOnly, DOCUMENT_ERRORS.nativeOnly]);

  const native = make(backend, true);
  const { ws, sent } = socket();
  for (const message of messages) await native.handle(ws, message);
  assert.deepEqual(native.calls, [
    { method: "trash", params: { id: "a", name: "A" } },
    { method: "reveal", params: { id: "b" } },
    { method: "rename", params: { id: "b", name: "Nuevo", expectedName: "B" } },
  ]);
  assert.deepEqual(sent, [
    { type: "doc:managed", ref: "t", action: "trash", ok: true, id: "a", active: "b", created: false },
    { type: "doc:managed", ref: "v", action: "reveal", ok: true, id: "b", active: "b" },
    { type: "doc:managed", ref: "r", action: "rename", ok: true, id: "b", name: "Nuevo", active: "b" },
  ]);
});

test("doc:trash rechaza una edición del mismo documento que aún no terminó en el WS", async () => {
  let resume!: () => void;
  const wait = new Promise<void>(resolve => { resume = resolve; });
  const handle = createEditorMessageHandler({
    store: { active: "a" } as DocStore,
    rpc: { batch: async () => { await wait; } },
    hub: { isNativeEditor: () => true } as unknown as EditorHub,
    agents: {} as AgentRunner,
    launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"],
    documents: { trash: () => assert.fail("no debe llegar al almacén") } as unknown as DocumentRpc,
  });
  const { ws, sent } = socket();
  const editing = handle(ws, msg({ type: "ops", ref: "op", docId: "a", ops: [] }));
  try {
    await handle(ws, msg({ type: "doc:trash", ref: "t", id: "a", name: "A" }));
    assert.deepEqual(sent, [{ type: "doc:managed", ref: "t", action: "trash", ok: false, error: DOCUMENT_ERRORS.pending }]);
  } finally {
    resume();
    await editing;
  }
});

test("errores: el texto de DocumentActionError tal cual; cualquier otro, genérico (sin rutas)", async () => {
  const { handle } = make({
    rename: async () => {
      throw new DocumentActionError("Escribe un nombre.");
    },
    remove: async () => {
      throw new Error("EACCES: permission denied, unlink '/Users/x/documents/a.jav'");
    },
  });
  const { ws, sent } = socket();
  await handle(ws, msg({ type: "doc:rename", ref: "r1", id: "a", name: "" }));
  await handle(ws, msg({ type: "doc:delete", ref: "r2", id: "a", name: "A" }));
  assert.deepEqual(sent, [
    { type: "doc:managed", ref: "r1", action: "rename", ok: false, error: "Escribe un nombre." },
    { type: "doc:managed", ref: "r2", action: "delete", ok: false, error: "No se pudo borrar el documento." },
  ]);
});

test("sin gestión de documentos: responde no disponible sin lanzar", async () => {
  const { handle } = make();
  const { ws, sent } = socket();
  await handle(ws, msg({ type: "doc:delete", ref: "r1", id: "a", name: "A" }));
  assert.equal(sent[0]!.ok, false);
  assert.equal(sent[0]!.action, "delete");
});

test("ref largo o no texto se acota", async () => {
  const { handle } = make({ duplicate: async () => ({ id: "b", name: "x", active: "b" }) });
  const { ws, sent } = socket();
  await handle(ws, msg({ type: "doc:duplicate", ref: "r".repeat(200), id: "a" }));
  await handle(ws, msg({ type: "doc:duplicate", ref: { x: 1 }, id: "a" }));
  assert.equal((sent[0]!.ref as string).length, 64);
  assert.equal(sent[1]!.ref, null);
});

test("undo/redo del WS pasan por el RPC (mismo candado) con el documento visible fijado y firmados «Tú»", async () => {
  const calls: { method: string; params: unknown }[] = [];
  const rpc = {
    undo: async (params: unknown) => (calls.push({ method: "undo", params }), { undone: true }),
    redo: async (params: unknown) => (calls.push({ method: "redo", params }), { redone: false }),
  } as unknown as Rpc;
  const store = { active: "a", undo: () => assert.fail("no llama al almacén directamente"), redo: () => assert.fail("no llama al almacén directamente") } as unknown as DocStore;
  const handle = createEditorMessageHandler({
    hub: { visibleDocument: () => "a" } as unknown as EditorHub,
    rpc,
    store,
    agents: {} as AgentRunner,
    launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"],
  });
  const { ws } = socket();
  // Issue #23: un docId que no es el que ve el socket se rechaza en vez de redirigirse al activo.
  await assert.rejects(handle(ws, msg({ type: "undo", docId: "otro", agent: "Nova" })), /Cambió el documento/);
  await handle(ws, msg({ type: "undo", docId: "a", agent: "Nova" }));
  await handle(ws, msg({ type: "redo" }));
  assert.deepEqual(calls, [
    // La marca de origen (C12) solo la pone el WS del editor: un deshacer de la persona puede recuperar un frame web.
    { method: "undo", params: { docId: "a", agent: "Tú", [EDITOR_ORIGIN]: true } },
    { method: "redo", params: { docId: "a", agent: "Tú", [EDITOR_ORIGIN]: true } },
  ]);
});

test("la confirmación del sitio espera las ediciones del socket y comunica un lote rechazado", async () => {
  let resume!: () => void;
  const wait = new Promise<void>(resolve => { resume = resolve; });
  let rejectBatch = false;
  const handle = createEditorMessageHandler({
    store: { active: "a" } as DocStore,
    rpc: { batch: async () => { await wait; if (rejectBatch) throw new Error("Inválido"); } },
    hub: { confirmDocument: async () => ({ revision: "head-2", sequence: 3 }) } as unknown as EditorHub,
    agents: {} as AgentRunner,
    launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"],
  });
  const { ws, sent } = socket();
  const batch = () => handle(ws, msg({ type: "ops", ref: "op", docId: "a", ops: [] }));
  const confirm = () => handle(ws, msg({ type: "doc:confirm", ref: "export", docId: "a" }));
  const edit = batch();
  const receipt = confirm();
  assert.equal(sent.length, 0);
  resume();
  await Promise.all([edit, receipt]);
  assert.deepEqual(sent.at(-1), { type: "doc:confirmed", ok: true, ref: "export", revision: "head-2", sequence: 3 });
  rejectBatch = true;
  await batch();
  await confirm();
  assert.equal(sent.at(-1)!.ok, false);
  assert.match(String(sent.at(-1)!.error), /no se guardó/);
});

test("restaurar el historial espera el resultado y una lectura de historial en curso permite descargar", async () => {
  let resume!: () => void;
  const wait = new Promise<void>(resolve => { resume = resolve; });
  const handle = createEditorMessageHandler({
    store: { active: "a" } as DocStore, rpc: {},
    hub: { confirmDocument: async () => ({ revision: "r", sequence: 1 }) } as unknown as EditorHub,
    agents: {} as AgentRunner, launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"],
    versions: {
      view: async () => { await wait; return {}; },
      restore: async () => { await wait; throw new Error("rechazo"); },
    } as unknown as Parameters<typeof createEditorMessageHandler>[0]["versions"],
  });
  const { ws, sent } = socket();
  const confirm = () => handle(ws, msg({ type: "doc:confirm", ref: "c", docId: "a" }));
  const read = handle(ws, msg({ type: "history:request", action: "view", ref: "read" }));
  await confirm();
  assert.equal(sent.at(-1)?.ok, true);
  const restore = handle(ws, msg({ type: "history:request", action: "restore", ref: "write" }));
  const exporting = confirm();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(sent.length, 1);
  resume();
  await Promise.all([read, restore, exporting]);
  assert.equal(sent.at(-1)?.type, "doc:confirmed");
  assert.equal(sent.at(-1)?.ok, false);
});

test("el icono pendiente retiene la exportación incluso después de assets:started", async () => {
  let resume!: () => void;
  const wait = new Promise<void>(resolve => { resume = resolve; });
  const handle = createEditorMessageHandler({
    store: { active: "a" } as DocStore, rpc: {},
    hub: { confirmDocument: async () => ({ revision: "r", sequence: 1 }) } as unknown as EditorHub,
    agents: {} as AgentRunner, launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"],
    assets: {
      icon: async () => ({ jobId: "asset-1", threadId: "t" }),
      settled: async () => { await wait; return { ok: false, code: "canceled" }; },
    } as unknown as Parameters<typeof createEditorMessageHandler>[0]["assets"],
  });
  const { ws, sent } = socket();
  const job = handle(ws, msg({ type: "assets:icon", ref: "i", prompt: "icono" }));
  await new Promise<void>(resolve => setImmediate(resolve));
  const exporting = handle(ws, msg({ type: "doc:confirm", ref: "c", docId: "a" }));
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(sent.map(m => m.type), ["assets:started"]);
  resume();
  await Promise.all([job, exporting]);
  assert.deepEqual(sent.map(m => m.type), ["assets:started", "assets:done", "doc:confirmed"]);
  assert.equal(sent.at(-1)?.ok, false);
});
