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

test("una captura que vence avisa al editor para liberar el montaje temporal", async () => {
  const { store } = fakeStore();
  const hub = new EditorHub(store);
  const { ws, sent } = fakeSocket();
  hub.add(ws);
  await assert.rejects(hub.bridge.request("screenshot", {}, 5), /a tiempo/);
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
