import assert from "node:assert/strict";
import { lstat, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { ChatThread } from "../../../src/core/agents/chat.ts";
import { cloneDocumentData } from "../../../src/core/model/clone.ts";
import { createDocLocks } from "../../../src/server/api/docLocks.ts";
import {
  DOCUMENT_ERRORS,
  DocumentActionError,
  createDocumentRpc,
  documentBusyReason,
} from "../../../src/server/api/documentRpc.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import type { AgentRunner } from "../../../src/server/agents/runner.ts";
import type { EditorHub } from "../../../src/server/editor/hub.ts";
import { createEditorMessageHandler, type EditorMessage } from "../../../src/server/editor/messages.ts";
import type { WebSocket } from "ws";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

// Sprint 6 · renombrar, duplicar y borrar desde el editor: solo por el WS, coordinado con los lotes del RPC.

let dir = "";
let opened: DocStore[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-docrpc-"));
});
afterEach(async () => {
  for (const s of opened) await s.flush();
  opened = [];
  await rm(dir, { recursive: true, force: true });
});

async function setup(inUse: (id: string) => string | null = () => null) {
  const store = new DocStore(dir);
  opened.push(store);
  await store.init();
  const exclusive = createDocLocks();
  const documents = createDocumentRpc({ store, exclusive, inUse });
  return { store, exclusive, documents };
}

const exists = (id: string) => lstat(join(dir, `${id}.jav`)).then(() => true, () => false);

test("borrar revalida un agente que empieza al abrir el documento alternativo", async () => {
  let busy = false;
  const { store, documents } = await setup(() => busy ? DOCUMENT_ERRORS.agentBusy : null);
  const id = store.active;
  const name = (await store.get(id)).name;
  const original = store.activate.bind(store);
  store.activate = async (next) => { await original(next); busy = true; };
  await assert.rejects(documents.remove({ id, name }), { message: DOCUMENT_ERRORS.agentBusy });
  assert.equal(await exists(id), true);
});

test("la reserva de borrado impide nuevas lecturas y revalida el uso antes de unlink", async () => {
  const { store } = await setup();
  const id = await store.create("Reservado");
  await assert.rejects(store.remove(id, () => { throw new Error("trabajo nuevo"); }), /trabajo nuevo/);
  assert.equal(await exists(id), true);
  assert.equal((await store.get(id)).name, "Reservado");
});

test("rename: valida el nombre antes de tocar nada y devuelve el nombre limpio", async () => {
  const { store, documents } = await setup();
  const id = await store.create("Landing");
  await assert.rejects(documents.rename({ id, name: "  " }), (e: unknown) => e instanceof DocumentActionError && e.message === "Escribe un nombre.");
  assert.deepEqual(await documents.rename({ id, name: " Landing 2 " }), { id, name: "Landing 2", active: store.active });
  assert.equal((await store.get(id)).name, "Landing 2");
});

test("ids inválidos o inexistentes → mensajes saneados sin rutas", async () => {
  const { documents } = await setup();
  for (const id of ["../x", "", "A", 3, "x".repeat(200)]) {
    await assert.rejects(documents.rename({ id, name: "x" }), { message: DOCUMENT_ERRORS.missing });
    await assert.rejects(documents.duplicate({ id }), { message: DOCUMENT_ERRORS.missing });
    await assert.rejects(documents.remove({ id, name: "x" }), { message: DOCUMENT_ERRORS.missing });
  }
  await assert.rejects(documents.remove({ id: "no-existe", name: "x" }), { message: DOCUMENT_ERRORS.missing });
});

test("duplicate: crea la copia, la activa y no cambia el origen", async () => {
  const { store, documents } = await setup();
  const src = store.active;
  const before = cloneDocumentData(await store.get(src));
  const r = await documents.duplicate({ id: src });
  assert.equal(r.active, r.id);
  assert.equal(store.active, r.id);
  assert.notEqual(r.id, src);
  assert.deepEqual(await store.get(src), before);
});

test("remove: un documento que no es el activo; el activo no cambia", async () => {
  const { store, documents } = await setup();
  const active = store.active;
  const other = await store.create("Otro");
  const r = await documents.remove({ id: other, name: "Otro" });
  assert.deepEqual(r, { id: other, active, created: false });
  assert.equal(await exists(other), false);
});

test("remove del activo: abre el siguiente de la lista (o el anterior si era el último)", async () => {
  const { store, documents } = await setup();
  const a = await store.create("aaa");
  const z = await store.create("zzz");
  await store.activate(a);
  // Orden de la lista: aaa, jav-starter, zzz → el siguiente de aaa es jav-starter.
  let r = await documents.remove({ id: a, name: "aaa" });
  assert.equal(r.active, "jav-starter");
  assert.equal(store.active, "jav-starter");
  await store.activate(z);
  r = await documents.remove({ id: z, name: "zzz" });
  assert.equal(r.active, "jav-starter");
});

test("remove del último documento: crea uno en blanco y lo activa", async () => {
  const { store, documents } = await setup();
  const only = store.active;
  const r = await documents.remove({ id: only, name: (await store.get(only)).name });
  assert.equal(r.created, true);
  assert.notEqual(r.active, only);
  assert.equal(store.active, r.active);
  assert.equal((await store.get(r.active)).name, "Sin título");
  assert.deepEqual((await store.list()).map((d) => d.id), [r.active]);
});

test("remove: documento en uso por un agente → rechazo claro y nada cambia", async () => {
  const { store, documents } = await setup((id) => (id === "jav-starter" ? DOCUMENT_ERRORS.agentBusy : null));
  await assert.rejects(documents.remove({ id: "jav-starter", name: (await store.get("jav-starter")).name }), { message: DOCUMENT_ERRORS.agentBusy });
  assert.equal(await exists("jav-starter"), true);
  assert.equal(store.active, "jav-starter");
});

test("remove: si el nombre cambió desde que se confirmó, se rechaza (revalidación)", async () => {
  const { store, documents } = await setup();
  const id = await store.create("Viejo");
  await store.rename(id, "Nuevo", "Nova · Diseñador");
  await assert.rejects(documents.remove({ id, name: "Viejo" }), { message: DOCUMENT_ERRORS.renamed });
  assert.equal(await exists(id), true);
});

test("remove espera al lote en curso del mismo documento (mismo candado que el RPC)", async () => {
  const { store, exclusive, documents } = await setup();
  const id = await store.create("Ocupado");
  const order: string[] = [];
  let release!: () => void;
  const batch = exclusive(id, async () => {
    await new Promise<void>((r) => (release = r));
    order.push("batch");
  });
  const removing = documents.remove({ id, name: "Ocupado" }).then(() => order.push("remove"));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(await exists(id), true, "no borra con un lote a medias");
  release();
  await Promise.all([batch, removing]);
  assert.deepEqual(order, ["batch", "remove"]);
});

test("createRpc no expone renombrar, duplicar ni borrar (nunca por POST /api/rpc ni MCP)", async () => {
  const store = new DocStore(dir);
  opened.push(store);
  await store.init();
  const bridge: EditorBridge = { connected: () => false, request: async () => null };
  const rpc = createRpc(store, bridge, new AttachmentStore(dir), { exclusive: createDocLocks() });
  for (const m of ["rename", "duplicate", "remove", "renameDocument", "duplicateDocument", "deleteDocument", "removeDocument"]) {
    assert.equal(Object.hasOwn(rpc, m), false, m);
  }
});

const thread = (id: string, extra: Partial<ChatThread> = {}) => ({ id, ...extra }) as ChatThread;

test("documentBusyReason: agentes trabajando en el activo o en su documento de grupo, assets e importar web", () => {
  const base = { id: "a", active: "a", threads: [] as ChatThread[], isBusy: () => false, assetDocs: [] as string[], webBusy: false };
  assert.equal(documentBusyReason(base), null);
  // Un hilo del chat trabaja sobre el documento activo.
  assert.equal(documentBusyReason({ ...base, threads: [thread("t1")], isBusy: (t) => t === "t1" }), DOCUMENT_ERRORS.agentBusy);
  // Un hilo del chat no fija documento (pudo empezar con otro activo): bloquea borrar cualquiera mientras trabaja.
  assert.equal(documentBusyReason({ ...base, id: "b", threads: [thread("t1")], isBusy: () => true }), DOCUMENT_ERRORS.chatBusy);
  // Grupo: su documento, aunque no sea el activo.
  const grouped = thread("t2", { group: { id: "g1", docId: "b" } as ChatThread["group"] });
  assert.equal(documentBusyReason({ ...base, id: "b", threads: [grouped], isBusy: () => true }), DOCUMENT_ERRORS.agentBusy);
  assert.equal(documentBusyReason({ ...base, id: "a", threads: [grouped], isBusy: () => true }), null);
  // Juez de variantes: el documento de su grupo.
  const judge = thread("t3", { judge: { groupId: "g1", origin: "editor" } });
  assert.equal(documentBusyReason({ ...base, id: "b", threads: [{ ...grouped }, judge], isBusy: (t) => t === "t3" }), DOCUMENT_ERRORS.agentBusy);
  // Un hilo parado no cuenta.
  assert.equal(documentBusyReason({ ...base, threads: [thread("t1")], isBusy: () => false }), null);
  assert.equal(documentBusyReason({ ...base, assetDocs: ["a"] }), DOCUMENT_ERRORS.assetsBusy);
  assert.equal(documentBusyReason({ ...base, webBusy: true }), DOCUMENT_ERRORS.webBusy);
  assert.equal(documentBusyReason({ ...base, id: "b", webBusy: true }), null);
});

/** Barrera manual: la prueba decide cuándo sigue cada espera (sin relojes). */
function gate() {
  let release!: () => void;
  const promise = new Promise<void>((r) => (release = r));
  return { promise, release };
}

/** `store.list` se para (dentro del borrado, al buscar el documento alternativo) hasta que la prueba lo suelte. */
function pauseList(store: DocStore) {
  const listed = gate();
  const resume = gate();
  const list = store.list.bind(store);
  let paused = false;
  store.list = async () => {
    const result = await list();
    if (!paused) {
      paused = true;
      listed.release();
      await resume.promise;
    }
    return result;
  };
  return { listed: listed.promise, resume: resume.release };
}

test("remove + deshacer por el WS: el deshacer espera al candado; nunca se borra con otro nombre que el confirmado", async () => {
  const { store, exclusive, documents } = await setup();
  const id = await store.create("Original");
  await store.activate(id);
  await store.rename(id, "Confirmado", "Tú");
  const rpc = createRpc(store, { connected: () => false, request: async () => null }, new AttachmentStore(dir), { exclusive });
  const handle = createEditorMessageHandler({
    hub: {} as EditorHub,
    rpc,
    store,
    agents: {} as AgentRunner,
    launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"],
    documents,
  });
  const names: string[] = [];
  store.on("change", (docId: string, doc: { name: string }) => { if (docId === id) names.push(doc.name); });
  let removedAt = -1;
  store.on("removed", (docId: string) => { if (docId === id) removedAt = names.length; });
  const { listed, resume } = pauseList(store);
  const deleting = documents.remove({ id, name: "Confirmado" });
  await listed;
  const ws = { send: () => {} } as unknown as WebSocket;
  const undoing = handle(ws, { type: "undo" } as EditorMessage);
  resume();
  const [removed] = await Promise.all([deleting, undoing]);
  assert.equal(removed.id, id);
  assert.equal(removedAt, 0, "nada cambió el nombre antes de borrar");
  assert.deepEqual(names, [], "el deshacer posterior no encuentra el documento borrado");
  assert.equal(await exists(id), false);
});

test("remove: un cambio de nombre fuera del candado mientras se abre el alternativo → rechazo y no se borra", async () => {
  const { store, documents } = await setup();
  const id = await store.create("Original");
  await store.activate(id);
  const { listed, resume } = pauseList(store);
  const deleting = documents.remove({ id, name: "Original" });
  await listed;
  // Un cambio que no pasa por el candado (p. ej. deshacer por encargo): la revalidación lo ve antes de borrar.
  await store.commit(id, { ...(await store.get(id)), name: "Otro nombre" }, { agent: "Nova · Diseñador", summary: "x", nodeIds: [] });
  resume();
  await assert.rejects(deleting, { message: DOCUMENT_ERRORS.renamed });
  assert.equal(await exists(id), true);
  assert.equal((await store.get(id)).name, "Otro nombre");
});

test("remove: un hilo del chat trabajando bloquea borrar aunque se haya cambiado el documento activo", async () => {
  let busy = true;
  const { store, documents } = await setup((id) =>
    documentBusyReason({ id, active: store.active, threads: [thread("t1")], isBusy: () => busy, assetDocs: [], webBusy: false }),
  );
  const original = store.active;
  const name = (await store.get(original)).name;
  const other = await store.create("Otro");
  await store.activate(other);
  await assert.rejects(documents.remove({ id: original, name }), { message: DOCUMENT_ERRORS.chatBusy });
  assert.equal(await exists(original), true);
  busy = false;
  await documents.remove({ id: original, name });
  assert.equal(await exists(original), false);
});
