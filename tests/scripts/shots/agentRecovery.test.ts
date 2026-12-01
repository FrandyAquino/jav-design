import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { RECOVERY_INTERCEPTOR } from "../../../scripts/shots/agentRecovery.ts";

test("el fixture intercepta toda recuperación y bloquea lanzamientos antes del transporte", () => {
  const forwarded: string[] = [];
  const socket = { readyState: 1, send(data: string) { forwarded.push(data); } };
  const original = socket.send;
  const window = { __javSockets: [socket], __javInject: () => true };
  const context = { window };
  assert.equal(runInNewContext(RECOVERY_INTERCEPTOR, context), true);
  for (const action of ["resume", "cancel"]) socket.send(JSON.stringify({ type: "agent:recoverGroup", action, groupId: "gfixture", ref: action }));
  assert.equal(runInNewContext("window.__recoveryRequests.length", context), 2);
  assert.equal(forwarded.length, 0);
  for (const type of ["agent:launch", "agent:send", "agent:judge"]) assert.throws(() => socket.send(JSON.stringify({ type })), /no permite lanzar/);
  assert.throws(() => socket.send('{"type":"team:request","action":"launch"}'), /no permite lanzar/);
  socket.send('{"type":"team:request","action":"status"}');
  assert.deepEqual(forwarded, ['{"type":"team:request","action":"status"}']);
  runInNewContext("window.__restoreRecovery()", context);
  assert.equal(socket.send, original);
});

test("sin gancho ni socket abierto el fixture falla antes de interactuar", () => {
  assert.throws(() => runInNewContext(RECOVERY_INTERCEPTOR, { window: {} }), /Falta el socket/);
  assert.throws(() => runInNewContext(RECOVERY_INTERCEPTOR, { window: { __javSockets: [{ readyState: 3 }], __javInject() {} } }), /Falta el socket/);
});
