import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { JavDocument } from "../core/types.ts";
import { connect, sendOps, uploadAttachment } from "./lib/net.ts";
import { useEditor } from "./lib/store.ts";

/** WebSocket falso: guarda lo enviado y deja inyectar mensajes del servidor. */
class FakeSocket {
  static readonly OPEN = 1;
  static last: FakeSocket | null = null;
  readyState = FakeSocket.OPEN;
  sent: unknown[] = [];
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
const saved = { WebSocket: g.WebSocket, location: g.location, fetch: g.fetch };
let dispose: () => void;

const doc = {
  version: 2,
  name: "Prueba",
  variables: {},
  pages: [
    { id: "page-1", name: "Página 1", children: [{ id: "a", type: "rect", x: 0, y: 0, width: 10, height: 10 }] },
    { id: "page-2", name: "Página 2", children: [] },
  ],
} as unknown as JavDocument;

function socket(): FakeSocket {
  assert.ok(FakeSocket.last);
  return FakeSocket.last;
}

beforeEach(() => {
  g.WebSocket = FakeSocket;
  g.location = { protocol: "http:", host: "localhost:5173" };
  dispose = connect();
  socket().onopen?.();
  socket().receive({ type: "doc", id: "d1", page: "page-1", doc, documents: [] });
  socket().sent.length = 0;
});

afterEach(() => {
  dispose();
  Object.assign(g, saved);
});

test("un mensaje page cambia pageId y limpia selección, hover, edición y parches", () => {
  useEditor.setState({ selection: ["a"], hover: "a", editingText: "a", patches: { a: { x: 5 } } });
  socket().receive({ type: "page", id: "d1", page: "page-2" });
  const s = useEditor.getState();
  assert.equal(s.pageId, "page-2");
  assert.deepEqual(s.selection, []);
  assert.equal(s.hover, null);
  assert.equal(s.editingText, null);
  assert.deepEqual(s.patches, {});
});

test("un mensaje page de otro documento no cambia nada", () => {
  useEditor.setState({ selection: ["a"] });
  socket().receive({ type: "page", id: "otro", page: "page-2" });
  assert.equal(useEditor.getState().pageId, "page-1");
  assert.deepEqual(useEditor.getState().selection, ["a"]);
});

test("doc con otra página activa también cambia de página", () => {
  useEditor.setState({ selection: ["a"] });
  socket().receive({ type: "doc", id: "d1", page: "page-2", doc, documents: [] });
  assert.equal(useEditor.getState().pageId, "page-2");
  assert.deepEqual(useEditor.getState().selection, []);
});

test("sendOps incluye la página activa", () => {
  socket().receive({ type: "page", id: "d1", page: "page-2" });
  sendOps([{ op: "delete", id: "a" }], "borrar");
  assert.deepEqual(socket().sent.at(-1), { type: "ops", ops: [{ op: "delete", id: "a" }], intent: "borrar", page: "page-2" });
});

test("setPage cambia la vista al momento y avisa al servidor", () => {
  useEditor.getState().setPage("page-2");
  assert.equal(useEditor.getState().pageId, "page-2");
  assert.deepEqual(socket().sent.at(-1), { type: "page", id: "page-2" });
});

test("uploadAttachment da el error del servidor en español", async () => {
  g.fetch = async () => new Response(JSON.stringify({ ok: false, error: "la imagen no es compatible; usa PNG, JPG, WebP o GIF" }), { status: 415 });
  await assert.rejects(uploadAttachment(new Blob(["x"], { type: "image/png" }), "foto.png", "upload"), {
    message: "No se pudo adjuntar «foto.png»: la imagen no es compatible; usa PNG, JPG, WebP o GIF",
  });
});
