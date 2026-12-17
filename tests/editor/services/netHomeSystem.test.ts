import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { MAX_IMPORT_MESSAGE_BYTES } from "../../../src/core/editorProtocol.ts";
import { connect, requestHomeSystem } from "../../../src/editor/services/net.ts";

class FakeSocket {
  static readonly OPEN = 1;
  static last: FakeSocket;
  readyState = FakeSocket.OPEN;
  sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() { FakeSocket.last = this; }
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close() {}
  receive(message: unknown) { this.onmessage?.({ data: JSON.stringify(message) }); }
}

const globals = globalThis as Record<string, unknown>;
const original = { WebSocket: globals.WebSocket, location: globals.location };
let dispose: () => void;
const socket = () => FakeSocket.last;

beforeEach(() => {
  globals.WebSocket = FakeSocket;
  globals.location = { protocol: "http:", host: "localhost:5173" };
  dispose = connect();
  socket().onopen?.();
  socket().sent.length = 0;
});
afterEach(() => {
  dispose();
  Object.assign(globals, original);
});

test("la solicitud usa su propio ref y la respuesta de otra familia no la resuelve", async () => {
  const input = { action: "prepare" as const, source: { kitId: "arc" } };
  const request = requestHomeSystem(input);
  const [msg] = socket().sent;
  assert.deepEqual(msg, { type: "home-system:request", request: input, ref: msg.ref });
  socket().receive({ type: "doc:managed", ref: msg.ref, ok: true, id: "otro", active: "otro" });
  const result = { kind: "preview", token: "t", name: "Arc", groups: [] };
  socket().receive({ type: "home-system:result", ref: msg.ref, ok: true, result });
  assert.deepEqual(await request, result);
});

test("limita el sobre UTF-8 y no reenvía una escritura de resultado desconocido", async () => {
  const oversized = "火".repeat(Math.floor(MAX_IMPORT_MESSAGE_BYTES / 3));
  await assert.rejects(requestHomeSystem({ action: "prepare", source: { json: oversized } }), /24 MB/);
  assert.equal(socket().sent.length, 0);
  const request = requestHomeSystem({ action: "use", docId: "arc", name: "Proyecto" });
  socket().onclose?.();
  await assert.rejects(request, /antes de confirmar/);
  assert.equal(socket().sent.length, 1);
});
