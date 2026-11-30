import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { groupThreads, GROUP_A, GROUP_B, GROUP_C, GROUP_ZONES, WS_HOOK } from "../../../scripts/shots/agentGroups.ts";

test("los grupos sembrados conservan identidad, origen, zonas y estados sin trabajos activos", () => {
  const threads = groupThreads("qa-doc");
  const members = [...GROUP_A, ...GROUP_B, ...GROUP_C];
  assert.equal(threads.length, 14);
  assert.deepEqual(threads.map(t => t.id), members.map(m => m.id));
  assert.equal(new Set(threads.map(t => t.id)).size, threads.length);
  for (const [index, thread] of threads.entries()) {
    const group = thread.group as { docId: string; id: string; size: number; index: number; origin: string; zoneId: string };
    assert.equal(group.docId, "qa-doc");
    assert.equal(thread.status, members[index]!.end === "error" ? "error" : "idle");
    assert.deepEqual(thread.sessions, {});
    if (group.id === "gshotsc") {
      assert.equal(group.origin, "mcp");
      assert.equal(group.zoneId, GROUP_ZONES[group.index]);
    } else {
      assert.equal(group.origin, "editor");
      assert.equal(group.zoneId, `shot-zone-${group.id}-${group.index}`);
    }
    assert.equal(threads.filter(t => (t.group as { id: string }).id === group.id).length, group.size);
  }
  assert.notEqual(threads[0], groupThreads("other-doc")[0]);
});

test("el gancho WS es idempotente y la inyección usa solo el último socket abierto", () => {
  class Socket {
    readyState = 1;
    onmessage: ((event: { data: string }) => void) | null = null;
    sent: string[] = [];
    listeners: Record<string, (event: { data: string }) => void> = {};
    addEventListener(type: string, listener: (event: { data: string }) => void) { this.listeners[type] = listener; }
    send(data: string) { this.sent.push(data); }
  }
  const window = { WebSocket: Socket };
  const context = { window, MessageEvent: class { constructor(readonly type: string, readonly init: { data: string }) {} get data() { return this.init.data; } } };
  runInNewContext(WS_HOOK, context);
  const hooked = window.WebSocket;
  runInNewContext(WS_HOOK, context);
  assert.equal(window.WebSocket, hooked);
  const first = new window.WebSocket();
  const last = new window.WebSocket();
  const received: string[] = [];
  first.onmessage = event => received.push("first:" + event.data);
  last.onmessage = event => received.push("last:" + event.data);
  last.send('{"type":"agent:status"}');
  assert.deepEqual(last.sent, ['{"type":"agent:status"}']);
  assert.equal(runInNewContext('window.__javInject({type:"agent:thread"})', context), true);
  last.readyState = 3;
  assert.equal(runInNewContext('window.__javInject({type:"agents"})', context), true);
  assert.deepEqual(received, ['last:{"type":"agent:thread"}', 'first:{"type":"agents"}']);
  first.readyState = 3;
  assert.equal(runInNewContext('window.__javInject({type:"agents"})', context), false);
});
