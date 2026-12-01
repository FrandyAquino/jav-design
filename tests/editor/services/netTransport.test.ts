import assert from "node:assert/strict";
import { test } from "node:test";
import { connect } from "../../../src/editor/services/net.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { createDocumentDelta } from "../../../src/core/operations/documentDelta.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { beginCanvasGesture, endCanvasGesture, isCanvasGestureCurrent } from "../../../src/editor/state/canvasGesture.ts";

test("una revisión ajena no borra el arrastre activo; cerrar, borrar o cambiar destino sí lo invalida", () => {
  const globals = globalThis as Record<string, unknown>;
  const previous = { WebSocket: globals.WebSocket, location: globals.location };
  const saved = useEditor.getState();
  class Socket {
    static OPEN = 1; static last: Socket;
    readyState = 1;
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    constructor() { Socket.last = this; }
    send() {} close() {}
    receive(message: unknown) { this.onmessage?.({ data: JSON.stringify(message) }); }
  }
  globals.WebSocket = Socket; globals.location = { protocol: "http:", host: "localhost:1" };
  const dispose = connect();
  try {
    const socket = Socket.last; socket.onopen?.();
    const doc = blankDocument("Gesto");
    const page = doc.pages[0]!.id;
    doc.pages[0]!.children = [{ id: "a", type: "rect", x: 0 }, { id: "b", type: "rect", x: 100 }];
    socket.receive({ type: "doc", id: "d", page, revision: 1, doc, documents: [] });
    const token = beginCanvasGesture("d", page, ["a"]);
    const patches = { a: { x: 80, y: 40 } };
    useEditor.setState({ patches });
    const foreign = applyOps(doc, [{ op: "update", id: "b", props: { fill: "#112233" } }]).doc;
    socket.receive({ type: "doc:delta", id: "d", baseRevision: 1, revision: 2, delta: createDocumentDelta(doc, foreign), documents: [] });
    assert.equal(useEditor.getState().patches, patches);
    assert.deepEqual(useEditor.getState().doc, foreign);
    socket.receive({ type: "doc", id: "d", page, revision: 3, doc: foreign, documents: [] });
    assert.equal(useEditor.getState().patches, patches);
    endCanvasGesture(token);
    socket.receive({ type: "doc", id: "d", page, revision: 4, doc: foreign, documents: [] });
    assert.deepEqual(useEditor.getState().patches, {});
    const deletedToken = beginCanvasGesture("d", page, ["a"]);
    useEditor.setState({ patches });
    const deleted = applyOps(foreign, [{ op: "delete", id: "a" }]).doc;
    socket.receive({ type: "doc:delta", id: "d", baseRevision: 4, revision: 5, delta: createDocumentDelta(foreign, deleted), documents: [] });
    assert.deepEqual(useEditor.getState().patches, {});
    assert.equal(isCanvasGestureCurrent(deletedToken, "d", page), false);
    const switched = beginCanvasGesture("d", page, ["b"]);
    useEditor.setState({ patches: { b: { x: 200 } } });
    socket.receive({ type: "doc", id: "other", page, revision: 6, doc, documents: [] });
    assert.deepEqual(useEditor.getState().patches, {});
    assert.equal(isCanvasGestureCurrent(switched, "other", page), false);
    const movedPageToken = beginCanvasGesture("other", page, ["a"]);
    useEditor.setState({ patches });
    const movedPage = structuredClone(doc);
    movedPage.pages[0]!.children = movedPage.pages[0]!.children.filter(node => node.id !== "a");
    movedPage.pages.push({ id: "other-page", name: "Otra página", children: [{ id: "a", type: "rect", x: 0 }] });
    socket.receive({ type: "doc:delta", id: "other", baseRevision: 6, revision: 7, delta: createDocumentDelta(doc, movedPage), documents: [] });
    assert.deepEqual(useEditor.getState().patches, {});
    assert.equal(isCanvasGestureCurrent(movedPageToken, "other", page), false);
  } finally { endCanvasGesture(); dispose(); Object.assign(globals, previous); useEditor.setState(saved, true); }
});

test("connection replacement, retry cleanup, stale events and malformed messages", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sockets: FakeSocket[] = [];
  class FakeSocket {
    static OPEN = 1;
    readyState = 1;
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    messages: string[] = [];
    constructor() { sockets.push(this); }
    send(data: string) { this.messages.push(data); }
    close() { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.(); }
  }
  const originalWs = globalThis.WebSocket;
  const originalLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, writable: true, value: FakeSocket });
  Object.defineProperty(globalThis, "location", { configurable: true, value: { protocol: "http:", host: "localhost:1" } });
  t.after(() => {
    globalThis.WebSocket = originalWs;
    if (originalLocation) Object.defineProperty(globalThis, "location", originalLocation);
    else Reflect.deleteProperty(globalThis, "location");
  });
  const first = connect();
  const staleOpen = sockets[0]!.onopen!;
  const dispose = connect();
  t.after(dispose);
  assert.equal(sockets[0]!.readyState, 3);
  staleOpen();
  assert.equal(useEditor.getState().connected, false);
  sockets[1]!.onopen!();
  assert.equal(useEditor.getState().connected, true);
  assert.equal(JSON.parse(sockets[1]!.messages[0]!).type, "selection");
  assert.equal(JSON.parse(sockets[1]!.messages[1]!).type, "doc:subscribe");
  const receive = (value: unknown) => sockets[1]!.onmessage!({ data: JSON.stringify(value) });
  const doc = blankDocument("Sync");
  doc.pages[0]!.children = [{ id: "a", type: "rect", x: 0 }];
  const updated = applyOps(doc, [{ op: "update", id: "a", props: { x: 20 } }]).doc;
  const delta = createDocumentDelta(doc, updated);
  receive({ type: "doc", id: "sync", revision: 1, doc, documents: [] });
  useEditor.setState({ patches: { a: { x: 15 } }, selection: ["a"] });
  receive({ type: "doc:delta", id: "sync", baseRevision: 1, revision: 2, delta, documents: [] });
  assert.deepEqual(useEditor.getState().doc, updated);
  assert.deepEqual(useEditor.getState().patches, {});
  assert.deepEqual(useEditor.getState().selection, ["a"]);
  const resyncCount = () => sockets[1]!.messages.map((m) => JSON.parse(m)).filter((m) => m.type === "doc:resync").length;
  receive({ type: "doc:delta", id: "sync", baseRevision: 7, revision: 8, delta, documents: [] });
  receive({ type: "doc:delta", id: "sync", baseRevision: 2, revision: 3, delta, documents: [] });
  assert.equal(resyncCount(), 1, "one recovery request while awaiting a snapshot");
  assert.deepEqual(useEditor.getState().doc, updated);
  receive({ type: "doc", id: "sync", revision: 8, doc, documents: [] });
  receive({ type: "doc:delta", id: "sync", baseRevision: 8, revision: 12, delta, documents: [] });
  assert.deepEqual(useEditor.getState().doc, updated, "coalesced revisions apply after recovery when the base matches");
  receive({ type: "doc:delta", id: "sync", baseRevision: 12, revision: 13,
    delta: { root: [{ path: ["pages"], value: [{ id: doc.pages[0]!.id, name: doc.pages[0]!.name, children: ["missing"] }] }], nodes: [], removed: [] }, documents: [] });
  assert.equal(resyncCount(), 2);
  assert.deepEqual(useEditor.getState().doc, updated, "invalid patch cannot partially modify state");
  receive({ type: "doc", id: "other", revision: 11, doc, documents: [] });
  assert.deepEqual(useEditor.getState().selection, []);
  receive({ type: "doc:delta", id: "sync", baseRevision: 11, revision: 12, delta, documents: [] });
  assert.equal(resyncCount(), 3, "wrong-document updates request a snapshot");
  sockets[1]!.onmessage!({ data: "not JSON" });
  assert.match(useEditor.getState().error!, /inválida/);
  sockets[1]!.close();
  t.mock.timers.tick(1200);
  assert.equal(sockets.length, 3);
  sockets[2]!.onopen!();
  sockets[2]!.onmessage!({ data: JSON.stringify({ type: "doc:delta", id: "other", baseRevision: 11, revision: 12, delta, documents: [] }) });
  assert.ok(sockets[2]!.messages.some((m) => JSON.parse(m).type === "doc:resync"), "reconnect cannot reuse the old revision");
  t.mock.timers.tick(10_000);
  assert.equal(sockets[2]!.readyState, 3, "a recovery timeout closes the stale connection");
  sockets[2]!.close();
  dispose();
  first();
  t.mock.timers.tick(10_000);
  assert.equal(sockets.length, 3, "disposed connections cannot reconnect");
});
