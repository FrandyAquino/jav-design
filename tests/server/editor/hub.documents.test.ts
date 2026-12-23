import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { WebSocket } from "ws";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { EditorHub } from "../../../src/server/editor/hub.ts";
import type { DocStore } from "../../../src/server/storage/documents.ts";

// Sprint 6 · renombrar, duplicar o borrar otro documento cambia la lista: llega a todos los editores.

function fakeStore() {
  const store = new EventEmitter() as EventEmitter & Record<string, unknown>;
  const doc = blankDocument("Activo");
  let documents = [{ id: "a", name: "Activo", updatedAt: "" }];
  Object.assign(store, {
    active: "a",
    saveStatus: () => "saved",
    get: async () => doc,
    list: async () => documents,
    activePage: () => doc.pages[0].id,
  });
  return { store: store as unknown as DocStore, setDocuments: (d: typeof documents) => (documents = d) };
}

function fakeSocket() {
  const sent: Record<string, unknown>[] = [];
  const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, send: (s: string) => sent.push(JSON.parse(s)) } as unknown as WebSocket;
  return { ws, sent };
}

const tick = () => new Promise((r) => setImmediate(r));

test("la conexión de otra pestaña no suplanta la del renderer nativo", () => {
  const hub = new EditorHub(fakeStore().store);
  const browser = fakeSocket().ws, native = fakeSocket().ws;
  hub.add(browser);
  assert.equal(hub.bridge.connected(), true);
  assert.equal(hub.bridge.nativeConnected?.(), false);
  hub.add(native, true);
  assert.equal(hub.bridge.nativeConnected?.(), true);
  hub.remove(native);
  assert.equal(hub.bridge.connected(), true);
  assert.equal(hub.bridge.nativeConnected?.(), false);
  hub.remove(browser);
});

test("una captura que vence avisa al editor para liberar el montaje temporal", async () => {
  const { store } = fakeStore();
  const hub = new EditorHub(store);
  const { ws, sent } = fakeSocket();
  hub.add(ws);
  await assert.rejects(hub.bridge.request("screenshot", {}, 5), /no respondió a "screenshot" a tiempo \(5 ms\).*Reintenta una vez; si vuelve a fallar, dilo en tu respuesta/);
  assert.deepEqual(sent.map((message) => message.type), ["screenshot", "screenshot:cancel"]);
  assert.equal(sent[0].reqId, sent[1].reqId);
  hub.remove(ws);
});

test("evento documents → los editores reciben la lista nueva (delta del activo sin cambios)", async () => {
  const { store, setDocuments } = fakeStore();
  const hub = new EditorHub(store);
  const { ws, sent } = fakeSocket();
  hub.add(ws);
  hub.subscribe(ws, 1);
  await hub.sendDoc(ws);
  assert.equal(sent.length, 1);
  setDocuments([
    { id: "a", name: "Activo", updatedAt: "" },
    { id: "b", name: "Activo (copia)", updatedAt: "" },
  ]);
  store.emit("documents");
  await tick();
  await tick();
  assert.equal(sent.length, 2);
  const last = sent[1]!;
  assert.ok(last.type === "doc:delta" || last.type === "doc");
  assert.deepEqual((last.documents as { id: string }[]).map((d) => d.id), ["a", "b"]);
});

test('snapshots compartidos mantienen la página de cada persona y reutilizan serialización', async t => {
  const { store } = fakeStore();
  const doc = await store.get('a');
  doc.pages.push({ id: 'second', name: 'Segunda', children: [] });
  doc.pages[0]!.children = Array.from({ length: 10000 }, (_, i) => ({ id: `n${i}`, type: 'rect' as const, width: 20, height: 20 }));
  const hub = new EditorHub(store);
  const sockets = Array.from({ length: 12 }, fakeSocket);
  for (const [i, { ws }] of sockets.entries()) {
    hub.add(ws);
    hub.joinHuman(ws, `Persona ${i}`);
    hub.humans.setPage(ws, 'a', i % 2 ? 'second' : doc.pages[0]!.id, doc);
  }
  const original = JSON.stringify;
  let serializations = 0, serializedBytes = 0;
  JSON.stringify = (value: unknown, replacer?: unknown, space?: string | number): string => {
    const result: string = Reflect.apply(original, JSON, [value, replacer, space]);
    if (value && typeof value === 'object' && 'type' in value && value.type === 'doc') { serializations++; serializedBytes += Buffer.byteLength(result); }
    return result;
  };
  try {
    await hub.sendDoc(undefined, true);
    t.diagnostic(JSON.stringify({ serializations, serializedBytes, peers: sockets.length, nodes: 10000 }));
    assert.equal(serializations, 2);
    for (const [i, { sent }] of sockets.entries()) {
      const message = sent.at(-1)!;
      assert.equal(message.type, 'doc');
      assert.equal(message.page, i % 2 ? 'second' : doc.pages[0]!.id);
      assert.deepEqual(message.doc, doc);
      assert.equal(message.revision, sockets[0]!.sent.at(-1)!.revision);
    }
    // Recovery after a page disappears falls back to the active page, including
    // clients that never joined human presence. Cache is scoped to one publication.
    doc.pages.splice(1, 1);
    hub.humans.remove(sockets[0]!.ws);
    serializations = 0;
    await hub.sendDoc(undefined, true);
    assert.equal(serializations, 1);
    for (const { sent } of sockets) assert.equal(sent.at(-1)!.page, doc.pages[0]!.id);
  } finally { JSON.stringify = original; sockets.forEach(({ ws }) => hub.remove(ws)); }
});

test("la confirmación de disco es ligera y un reintento obsoleto no toca el archivo", async () => {
  const {store} = fakeStore();
  const retries: string[] = [];
  store.retrySave = id => { retries.push(id); };
  store.saveStatus = () => "failed";
  const hub = new EditorHub(store);
  const {ws,sent} = fakeSocket();
  hub.add(ws);
  await hub.sendDoc(ws);
  const revision = sent[0]!.revision as number;
  assert.equal(sent[0]!.saveStatus,"failed");
  hub.retrySave(ws,"a",revision - 1);
  hub.retrySave(ws,"b",revision);
  store.emit("documents");
  hub.retrySave(ws,"a",revision);
  assert.deepEqual(retries, ["a"]);
  store.saveStatus = () => "saved";
  store.emit("saveStatus","b");
  store.emit("saveStatus","a");
  assert.deepEqual(sent.slice(1), [{type:"doc:save",id:"a",revision:revision+1,status:"saved"}]);
  hub.remove(ws);
});

test("la marca solo viaja al socket de origen con el delta exacto", async () => {
  const { store } = fakeStore();
  let current = await store.get("a");
  store.get = async () => current;
  store.headRevision = () => "deadbeef-1";
  const hub = new EditorHub(store);
  const origin = fakeSocket(), other = fakeSocket();
  for (const { ws } of [origin, other]) {
    hub.add(ws);
    hub.subscribe(ws, 1);
  }
  const windowId = hub.diagnosticOrigin(origin.ws)!;
  const ref = "02930ad8-304e-480b-841b-54312e24d416";
  const record = (revision: number, documentKey: string) => ({
    ref, revision, documentKey, threadId: "t", participantId: "t", turnId: ref,
    toolCallId: "a".repeat(64), phase: "commit", clock: "server", elapsedMs: 10,
  } as const);
  await hub.sendDoc();
  function insert(id: string) {
    const before = current;
    const after = structuredClone(before);
    after.pages[0]!.children.push({ id, type: "rect", fill: "#123456", width: 10, height: 10 });
    current = after;
    store.emit("change", "a", current);
    return { docId: "a", prev: before, next: after, agent: "Agente", summary: "", via: "commit" as const };
  }
  hub.diagnosticCommit(windowId, insert("primero"), record);
  await hub.sendDoc();
  const tagged = origin.sent.at(-1)!;
  assert.equal(tagged.type, "doc:delta");
  assert.ok(tagged.diagnostic);
  assert.equal(other.sent.at(-1)!.diagnostic, undefined);

  hub.diagnosticCommit(windowId, insert("segundo"), record);
  insert("ajeno");
  await hub.sendDoc();
  assert.equal(origin.sent.at(-2)!.status, "superseded");
  assert.equal(origin.sent.at(-1)!.diagnostic, undefined);
  hub.diagnosticCommit(windowId, insert("tercero"), record);
  await hub.resync(origin.ws);
  assert.equal(origin.sent.at(-2)!.status, "resync");
  assert.equal(origin.sent.at(-1)!.type, "doc");
  assert.equal(origin.sent.at(-1)!.diagnostic, undefined);
  const late = insert("tardío");
  await hub.sendDoc();
  hub.diagnosticCommit(windowId, late, record);
  await hub.sendDoc();
  assert.equal(origin.sent.at(-1)!.status, "resync");
  const count = origin.sent.length;
  await hub.sendDoc();
  assert.equal(origin.sent.length, count, "la marca tardía se descarta una sola vez");
  assert.ok(other.sent.every(msg => msg.type !== "agent:diagnostic-commit"));
  hub.remove(origin.ws);
  hub.remove(other.ws);
});
