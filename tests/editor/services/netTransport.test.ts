import assert from "node:assert/strict";
import { test } from "node:test";
import { connect } from "../../../src/editor/services/net.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { createDocumentDelta } from "../../../src/core/operations/documentDelta.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";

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
