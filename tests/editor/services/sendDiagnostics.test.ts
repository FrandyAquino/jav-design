import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSendDiagnostics } from '../../../src/editor/services/sendDiagnostics.ts';

test('etapas locales: captura, subida, WS y recibo pertenecen al ref exacto', () => {
  let now = 0;
  const d = createSendDiagnostics(() => now);
  d.begin('uno'); now = 2; d.stage('uno', 'capture'); now = 12; d.stage('uno', 'upload');
  now = 20; d.stage('uno', 'preparation'); now = 25; d.sent('uno');
  d.begin('dos'); d.sent('dos'); now = 30; d.ack('dos', 'queued', 'hilo');
  now = 40; d.ack('uno', 'accepted', 'hilo');
  const [one, two] = d.snapshot();
  assert.equal(one!.captureMs, 10); assert.equal(one!.uploadMs, 8);
  assert.equal(one!.preparationMs, 7); assert.equal(one!.ackMs, 40);
  assert.equal(two!.captureMs, null); assert.equal(two!.status, 'queued');
  d.reject('uno'); assert.equal(d.snapshot()[0]!.status, 'accepted');
});

test('cancelación, rechazo y desconexión no inventan etapas ni retienen contenido', () => {
  let now = 0; const d = createSendDiagnostics(() => now);
  d.begin('cancel'); now = 3; d.cancel('cancel');
  d.begin('reject'); d.sent('reject'); d.reject('reject');
  d.begin('lost'); d.sent('lost'); d.connectionLost();
  assert.deepEqual(d.snapshot().map(x => x.status), ['cancelled', 'rejected', 'unknown']);
  assert.ok(d.snapshot().every(x => x.captureMs === null && x.uploadMs === null));
  for (let i = 0; i < 60; i++) d.begin(String(i));
  assert.equal(d.snapshot().length, 50);
  const copy = d.snapshot(); copy[0]!.status = 'rejected';
  assert.equal(d.snapshot()[0]!.status, 'preparing');
});

test('recepción: los turnos viejos y otros refs no satisfacen la respuesta de la cola', () => {
  let now = 0; const d = createSendDiagnostics(() => now);
  d.begin('first'); d.sent('first'); d.ack('first', 'accepted', 'thread');
  d.begin('queued'); d.sent('queued'); d.ack('queued', 'queued', 'thread');
  const turn = { id: 'turn', sendRef: 'first', firstResponseMs: 2 } as NonNullable<import('../../../src/core/agents/chat.ts').ChatThread['turnDiagnostics']>[number];
  now = 10; d.observe({ id: 'thread', turnDiagnostics: [turn] });
  assert.equal(d.snapshot()[0]!.responseObservedMs, 10);
  assert.equal(d.snapshot()[1]!.responseObservedMs, null);
  now = 20; d.observe({ id: 'wrong-thread', turnDiagnostics: [{ ...turn, sendRef: 'queued' }] });
  assert.equal(d.snapshot()[1]!.server, undefined);
  now = 30; d.observe({ id: 'thread', turnDiagnostics: [{ ...turn, sendRef: 'queued', id: 'next' }] });
  assert.equal(d.snapshot()[1]!.server!.turnId, 'next');
  assert.equal(d.snapshot()[1]!.responseObservedMs, 30);
});

test('plazo desde el envío y ACK limitado al destino, sin inventar aceptación', () => {
  let now = 0; const d = createSendDiagnostics(() => now);
  d.begin('one', 'thread'); now = 4_000; d.sent('one');
  now = 23_000; assert.equal(d.snapshot()[0]!.status, 'pending');
  d.ack('one', 'accepted', 'wrong'); assert.equal(d.snapshot()[0]!.status, 'pending');
  now = 25_000; assert.equal(d.snapshot()[0]!.status, 'unknown');
  d.ack('one', 'accepted', 'thread'); assert.equal(d.snapshot()[0]!.status, 'accepted');
});
