import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { WebSocket } from "ws";
import { EditorHub } from "../../../src/server/editor/hub.ts";
import type { DocStore } from "../../../src/server/storage/documents.ts";
const setup = () => {
  const store = new EventEmitter() as unknown as DocStore;
  const hub = new EditorHub(store);
  const sent: { type: string; reqId: number }[] = [];
  const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, send: (s: string) => sent.push(JSON.parse(s)) } as unknown as WebSocket;
  hub.add(ws); return { hub, ws, sent };
};
test("PPTX: timeout y cancelación envían cancel y liberan el puente", async () => {
  const { hub, ws, sent } = setup();
  await assert.rejects(hub.bridge.request("pptx:scene", {}, 5), /a tiempo/);
  assert.deepEqual(sent.map((m) => m.type), ["pptx:scene", "screenshot:cancel"]);
  const controller = new AbortController(); const pending = hub.bridge.request("pptx:scene", {}, 10000, controller.signal);
  controller.abort(); await assert.rejects(pending, /cancelada/);
  assert.equal(sent.at(-1)!.type, "screenshot:cancel");
  const next = hub.bridge.request("pptx:scene", {}, 10000); hub.resolve(ws, { reqId: sent.at(-1)!.reqId, ok: true, data: "completo" }); assert.equal(await next, "completo");
  hub.remove(ws);
});
test("PPTX: cerrar editor rechaza trabajo y una respuesta de otro socket no lo completa", async () => {
  const { hub, ws, sent } = setup(); const pending = hub.bridge.request("pptx:scene", {}, 10000);
  hub.resolve({} as WebSocket, { reqId: sent[0]!.reqId, ok: true, data: "intruso" });
  hub.remove(ws); await assert.rejects(pending, /desconectó/);
});
