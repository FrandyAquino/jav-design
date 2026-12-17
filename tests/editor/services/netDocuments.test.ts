import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { DOCUMENT_OFFLINE, connect, managedOf, manageDocument } from "../../../src/editor/services/net.ts";
import { useEditor } from "../../../src/editor/state/store.ts";

// Sprint 6 · `manageDocument` ↔ `doc:managed`.

class FakeSocket {
  static readonly OPEN = 1;
  static last: FakeSocket | null = null;
  readyState = FakeSocket.OPEN;
  sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.last = this;
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {}
  receive(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

const g = globalThis as Record<string, unknown>;
const saved = { WebSocket: g.WebSocket, location: g.location };
let dispose: () => void;
const doc = { version: 2, name: "P", variables: {}, pages: [{ id: "p1", name: "Página 1", children: [] }] } as unknown as JavDocument;
const ws = () => FakeSocket.last!;

beforeEach(() => {
  g.WebSocket = FakeSocket;
  g.location = { protocol: "http:", host: "localhost:5173" };
  dispose = connect();
  ws().onopen?.();
  ws().receive({ type: "doc", id: "d1", page: "p1", doc, documents: [] });
  ws().sent.length = 0;
});

afterEach(() => {
  dispose();
  Object.assign(g, saved);
});

test("rename/delete mandan {id, name}; duplicate solo {id}; resuelven con su doc:managed", async () => {
  const r = manageDocument("rename", { id: "d1", name: "Nuevo" });
  const d = manageDocument("duplicate", { id: "d1", name: "ignorado" });
  const x = manageDocument("delete", { id: "d2", name: "Viejo" });
  const [m1, m2, m3] = ws().sent;
  assert.deepEqual({ ...m1, ref: undefined }, { type: "doc:rename", ref: undefined, id: "d1", name: "Nuevo" });
  assert.deepEqual({ ...m2, ref: undefined }, { type: "doc:duplicate", ref: undefined, id: "d1" });
  assert.deepEqual({ ...m3, ref: undefined }, { type: "doc:delete", ref: undefined, id: "d2", name: "Viejo" });
  ws().receive({ type: "doc:managed", ref: m1!.ref, action: "rename", ok: true, id: "d1", name: "Nuevo", active: "d1" });
  ws().receive({ type: "doc:managed", ref: m2!.ref, action: "duplicate", ok: true, id: "d1-2", name: "P (copia)", active: "d1-2" });
  ws().receive({ type: "doc:managed", ref: m3!.ref, action: "delete", ok: false, error: "Ese documento ya no existe." });
  assert.deepEqual(await r, { id: "d1", active: "d1", name: "Nuevo" });
  assert.deepEqual(await d, { id: "d1-2", active: "d1-2", name: "P (copia)" });
  await assert.rejects(x, { message: "Ese documento ya no existe." });
});

test("sin conexión rechaza sin enviar; al cerrarse el socket rechaza lo pendiente", async () => {
  const pending = manageDocument("delete", { id: "d1", name: "P" });
  ws().onclose?.();
  await assert.rejects(pending, /Se perdió la conexión/);
  ws().readyState = 3;
  await assert.rejects(manageDocument("rename", { id: "d1", name: "x" }), { message: DOCUMENT_OFFLINE });
});

test("trash, reveal y rename con nombre confirmado conservan el contrato doc:managed", async () => {
  const rename = manageDocument("rename", { id: "d1", name: "Nuevo", expectedName: "P" });
  const reveal = manageDocument("reveal", { id: "d2", name: "ignorado", expectedName: "ignorado" });
  const trash = manageDocument("trash", { id: "d3", name: "Proyecto" });
  const [r, v, t] = ws().sent;
  assert.deepEqual(ws().sent.map(({ ref: _ref, ...body }) => body), [
    { type: "doc:rename", id: "d1", name: "Nuevo", expectedName: "P" },
    { type: "doc:reveal", id: "d2" },
    { type: "doc:trash", id: "d3", name: "Proyecto" },
  ]);
  ws().receive({ type: "doc:managed", ref: r!.ref, action: "rename", ok: true, id: "d1", name: "Nuevo", active: "d1" });
  ws().receive({ type: "doc:managed", ref: v!.ref, action: "reveal", ok: true, id: "d2", active: "d1" });
  ws().receive({ type: "doc:managed", ref: t!.ref, action: "trash", ok: true, id: "d3", active: "d1" });
  assert.deepEqual(await rename, { id: "d1", active: "d1", name: "Nuevo" });
  assert.deepEqual(await reveal, { id: "d2", active: "d1" });
  assert.deepEqual(await trash, { id: "d3", active: "d1" });
});

test("trash con texto aún en edición no envía el mensaje", async () => {
  ws().receive({ type: "doc", id: "d-edit", page: "p1", doc, documents: [] });
  useEditor.setState({ editingText: "texto" });
  try {
    await assert.rejects(manageDocument("trash", { id: "d-edit", name: "P" }), /cambios sin guardar/);
    assert.equal(ws().sent.some(message => message.type === "doc:trash"), false);
  } finally {
    useEditor.setState({ editingText: null });
  }
});

test("managedOf: descarta respuestas sin forma", () => {
  assert.equal(managedOf({ id: 3, active: "a" }), null);
  assert.equal(managedOf({ id: "a" }), null);
  assert.deepEqual(managedOf({ id: "a", active: "b", created: true, name: "" }), { id: "a", active: "b", created: true });
});

test("el guardado se asocia al documento y la revisión del socket vigente", async () => {
  const { retryDocumentSave } = await import("../../../src/editor/services/net.ts");
  const snapshot = {type:"doc", id:"d1", page:"p1", revision:5, doc, documents:[], saveStatus:"pending"};
  ws().receive(snapshot);
  ws().receive({type:"doc:save",id:"d1",revision:4,status:"saved"});
  ws().receive({type:"doc:save",id:"otro",revision:5,status:"failed"});
  assert.equal(useEditor.getState().saveStatus, "pending");
  retryDocumentSave();
  assert.equal(ws().sent.length,0);
  ws().receive({type:"doc:save",id:"d1",revision:5,status:"failed"});
  retryDocumentSave();
  assert.deepEqual(ws().sent, [{type:"doc:retry-save",id:"d1",revision:5}]);
  ws().receive({...snapshot, id:"otro", revision:6, saveStatus:"saved"});
  ws().receive({type:"doc:save",id:"d1",revision:5,status:"failed"});
  assert.equal(useEditor.getState().saveStatus, "saved");
});
