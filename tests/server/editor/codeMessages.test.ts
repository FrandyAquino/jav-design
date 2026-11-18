import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { WebSocket } from "ws";
import { createCodeMessageHandler } from "../../../src/server/editor/codeMessages.ts";
import { CODE_ABORT } from "../../../src/server/api/codeRpc.ts";
import { EDITOR_SIGNATURE } from "../../../src/core/agents/signature.ts";

class Socket extends EventEmitter {
  readyState = 1;
  sent: Record<string, unknown>[] = [];
  send(data: string) { this.sent.push(JSON.parse(data)); }
}
test("code WS signs and projects requests; only the owning socket cancels its run", async () => {
  let params: Record<string | symbol, unknown> = {};
  let finish!: (value: unknown) => void;
  const handler = createCodeMessageHandler({
    batch: async p => { params = p; return {}; },
    runCode: async p => { params = p; return new Promise(resolve => { finish = resolve; }); },
  });
  const socket = new Socket(), other = new Socket();
  await handler(socket as unknown as WebSocket, { type: "code:request", ref: "save", operation: "configure", docId: "doc", id: "frame", code: null, expected: "{}", agent: "forged", ops: ["evil"] });
  assert.equal(params.agent, EDITOR_SIGNATURE);
  assert.deepEqual(params.ops, [{ op: "update", id: "frame", expectedCodeLayer: "{}", props: { code: null } }]);
  const running = handler(socket as unknown as WebSocket, { type: "code:request", ref: "run", operation: "run", docId: "doc", id: "frame", keepAlive: true });
  const signal = params[CODE_ABORT] as AbortSignal;
  await handler(other as unknown as WebSocket, { type: "code:cancel", docId: "doc", id: "frame" });
  assert.equal(signal.aborted, false);
  await handler(socket as unknown as WebSocket, { type: "code:cancel", docId: "doc", id: "different" });
  assert.equal(signal.aborted, false);
  socket.emit("close");
  assert.equal(signal.aborted, true);
  finish({}); await running;
});
