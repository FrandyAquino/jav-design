import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyThreadDelta, createThreadDelta, reconcileThreadSnapshot, snapshotThread } from '../../../src/core/agents/threadDelta.ts';
import { blankThread } from '../../../src/server/agents/history.ts';

function fixture() {
  const thread = blankThread('thread', 'codex', 'gpt-test', 'Test', 'Nova');
  thread.items = [{ id: 1, kind: 'assistant', text: 'history', at: 'now' }, { id: 2, kind: 'tool', text: 'tool', status: 'running', at: 'now', attachments: [{ id: 'attachment', name: 'image', type: 'png', source: 'upload', width: 1, height: 1, bytes: 5 }] }];
  thread.settings = { model: 'gpt-test', effort: 'medium', plan: false, permissions: { level: 'design', export: false, remoteImages: false }, budgetUsd: null };
  return thread;
}

test('deltas conservan cuerpos/metadata sin cambios, detectan mutaciones del runner y eliminaciones', () => {
  const thread = fixture(), before = snapshotThread(thread), client = JSON.parse(JSON.stringify(thread));
  thread.items[1]!.status = 'done';
  thread.updatedAt = 'later';
  const delta = createThreadDelta(before, snapshotThread(thread));
  assert.deepEqual(delta.items.map(i => i.id), [2]);
  assert.equal(delta.order, undefined);
  const next = applyThreadDelta(client, JSON.parse(JSON.stringify(delta)));
  assert.deepEqual(next, thread);
  assert.equal(next.items[0], client.items[0]);
  assert.equal(next.settings, client.settings);
  assert.notEqual(next.items[1], client.items[1]);
  assert.equal(before.items[1]!.status, 'running');
  const previous = snapshotThread(thread);
  thread.items.splice(0, 1);
  thread.items.push({ id: 3, kind: 'assistant', text: 'answer', at: 'later' });
  delete thread.settings;
  assert.deepEqual(applyThreadDelta(next, createThreadDelta(previous, snapshotThread(thread))), thread);
});

test('snapshot copia metadata anidada y adjuntos antes de mutaciones', () => {
  const thread = fixture(), before = snapshotThread(thread);
  thread.sessions.designer = 'new-session';
  thread.items[1]!.attachments![0]!.name = 'changed';
  assert.equal(before.sessions.designer, undefined);
  assert.equal(before.items[1]!.attachments![0]!.name, 'image');
  const delta = createThreadDelta(before, snapshotThread(thread));
  assert.deepEqual(applyThreadDelta(before, delta), thread);
});

test('delta inválido no muta la conversación; snapshot antiguo reutiliza referencias iguales', () => {
  const before = fixture(), original = JSON.stringify(before);
  const valid = createThreadDelta(before, before);
  for (const delta of [{ ...valid, order: [1, 1] }, { ...valid, order: [9] }, { ...valid, items: [{ id: 3, kind: 'assistant' as const, text: 'new', at: 'x' }] }, { ...valid, header: { ...valid.header, id: 'other' } }]) {
    assert.throws(() => applyThreadDelta(before, delta));
    assert.equal(JSON.stringify(before), original);
  }
  const next = reconcileThreadSnapshot(before, JSON.parse(original));
  assert.equal(next.items, before.items);
  assert.equal(next.settings, before.settings);
  assert.equal(next.sessions, before.sessions);
});

test('prompts largos en cola/plan no se repiten y sus borrados son explícitos', () => {
  const thread = fixture();
  thread.pendingPlan = { role: 'designer', task: 'Long prompt '.repeat(1000), rounds: 1, ready: true };
  thread.queue = [{ id: 'q1', text: 'Queued prompt '.repeat(1000), role: 'designer', review: 0, settings: thread.settings!, withSelection: false, at: 'now' }];
  const before = snapshotThread(thread);
  thread.updatedAt = 'later'; thread.items[1]!.status = 'done';
  const delta = createThreadDelta(before, snapshotThread(thread));
  assert.deepEqual(Object.keys(delta.header), ['updatedAt']);
  assert.ok(JSON.stringify(delta).length < 1000);
  const client = applyThreadDelta(before, delta);
  assert.equal(client.queue, before.queue); assert.equal(client.pendingPlan, before.pendingPlan);
  const prior = snapshotThread(thread); delete thread.queue; delete thread.pendingPlan;
  const removed = createThreadDelta(prior, snapshotThread(thread));
  assert.deepEqual(new Set(removed.removedHeader), new Set(['queue', 'pendingPlan']));
  assert.deepEqual(applyThreadDelta(client, removed), thread);
  assert.throws(() => applyThreadDelta(client, { header: {}, items: [], removedHeader: ['id'] }));
  assert.throws(() => applyThreadDelta(client, { header: JSON.parse('{"__proto__":{}}'), items: [] }));
});

test('recuperación: snapshot y delta publican pausa y limpian estados consumidos', () => {
  const thread = fixture();
  const before = snapshotThread(thread);
  thread.orchestraRecovery = { state: 'paused', reason: 'Reanuda explícitamente', canResume: true };
  thread.queueVersion = 1;
  thread.queueInFlight = { id: 'q1', text: 'Mensaje incierto', role: 'designer', review: 0, settings: thread.settings!, withSelection: false, at: 'now' };
  const snapshot = snapshotThread(thread);
  const next = applyThreadDelta(before, createThreadDelta(before, snapshot));
  assert.deepEqual(next, thread);
  thread.orchestraRecovery.reason = 'Otro estado';
  assert.equal(snapshot.orchestraRecovery?.reason, 'Reanuda explícitamente');
  delete thread.orchestraRecovery;
  delete thread.queueInFlight;
  assert.deepEqual(applyThreadDelta(next, createThreadDelta(snapshot, thread)), thread);
});

test('deltas: evidencia y diagnóstico nuevos viajan sin retransmitir mensajes antiguos', () => {
  const thread = fixture(), previous = snapshotThread(thread);
  thread.deliveryVerification = { status: 'unverified', reason: 'Falta captura', roots: [{ docId: 'd', rootId: 'r', revision: 'rev1', captured: false, audited: false }] };
  thread.turnDiagnostics = [{ id: 'turn', role: 'designer', provider: 'codex', promptHash: 'a'.repeat(64), criteriaVersion: 'contextual-1', requestedModel: 'gpt-test', requestedEffort: 'medium', startedAt: 'now', outcome: 'running', toolCalls: 0, toolErrors: 0, tokenStatus: 'unknown' }];
  const delta = createThreadDelta(previous, thread);
  assert.equal(delta.items.length, 0);
  const client = applyThreadDelta(previous, JSON.parse(JSON.stringify(delta)));
  assert.deepEqual(client.deliveryVerification, thread.deliveryVerification);
  assert.deepEqual(client.turnDiagnostics, thread.turnDiagnostics);
  assert.equal(client.items[0], previous.items[0]);
  const before = snapshotThread(thread);
  thread.deliveryVerification.roots[0]!.captured = true;
  assert.equal(before.deliveryVerification!.roots[0]!.captured, false);
});
