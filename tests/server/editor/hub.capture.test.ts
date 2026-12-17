import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import type { WebSocket } from "ws";
import { EditorHub } from "../../../src/server/editor/hub.ts";
import type { DocStore } from "../../../src/server/storage/documents.ts";

test("captura y selección pertenecen a la misma ventana, incluso si otra se conecta después", async () => {
  const store = Object.assign(new EventEmitter(), { active: "doc" }) as unknown as DocStore;
  const hub = new EditorHub(store);
  const sockets = [0, 1].map(() => {
    const messages: { reqId: number }[] = [];
    const ws = { readyState: 1, OPEN: 1, send: (s: string) => messages.push(JSON.parse(s)) } as unknown as WebSocket;
    hub.add(ws);
    return { ws, messages };
  });
  const [a, b] = sockets;
  hub.setView(a!.ws, { docId: "doc", page: "p", ids: ["f"], home: false });
  hub.setView(b!.ws, { docId: "doc", page: "p", ids: [], home: true });
  const view = hub.bridge.views!()[0]!;
  const pending = hub.bridge.request("screenshot", { docId: "doc", id: "f" }, 500, undefined, view.windowId);
  assert.equal(a!.messages.length, 1);
  assert.equal(b!.messages.length, 0);
  const reqId = a!.messages[0]!.reqId;
  hub.resolve(b!.ws, { reqId, ok: true, data: "falsa" });
  hub.resolve(a!.ws, { reqId, ok: true, data: "correcta" });
  assert.equal(await pending, "correcta");
  hub.setView(a!.ws, { docId: "doc", page: "p", ids: [], home: false });
  assert.notEqual(hub.bridge.views!()[0]!.generation, view.generation);
  hub.remove(a!.ws);
  await assert.rejects(hub.bridge.request("screenshot", {}, 100, undefined, view.windowId), /editor/);
  assert.equal(b!.messages.length, 0);
  hub.remove(b!.ws);
});
