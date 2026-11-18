import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HumanPresence } from '../../../src/server/collaboration/presence.ts';
import { blankDocument } from '../../../src/core/library/starter.ts';

test('identidad del servidor, presencia acotada y salida al desconectar', () => {
  const doc = blankDocument('Equipo');
  const updates: unknown[] = [];
  const presence = new HumanPresence(() => updates.push(presence.list()));
  const a = {}, b = {};
  const first = presence.join(a, 'Ana'), second = presence.join(b, 'Luis');
  assert.notEqual(first.id, second.id);
  presence.update(a, { docId: 'a', pageId: doc.pages[0].id, cursor: { x: 20, y: 30 }, selection: [], id: second.id }, 'a', doc);
  assert.deepEqual(presence.list()[0].cursor, { x: 20, y: 30 });
  assert.equal(presence.list()[0].id, first.id);
  presence.update(a, { docId: 'otro', pageId: doc.pages[0].id, cursor: { x: 99, y: 30 } }, 'a', doc);
  assert.deepEqual(presence.list()[0].cursor, { x: 20, y: 30 });
  presence.remove(a);
  assert.deepEqual(presence.list().map(p => p.id), [second.id]);
  assert.ok(updates.length >= 3);
});

test('rechaza coordenadas inválidas y filtra selección fuera de página', () => {
  const doc = blankDocument('Equipo');
  const presence = new HumanPresence(() => {}), a = {};
  presence.join(a, '<Ana>');
  presence.update(a, { docId: 'a', pageId: doc.pages[0].id, cursor: { x: Infinity, y: 0 }, selection: ['missing'] }, 'a', doc);
  assert.equal(presence.list()[0].cursor, null);
  assert.deepEqual(presence.list()[0].selection, []);
  presence.clearDocument();
  assert.equal(presence.list()[0].docId, null);
});
