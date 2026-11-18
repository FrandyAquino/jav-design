import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HumanPresence } from '../../../src/server/collaboration/presence.ts';
import { blankDocument } from '../../../src/core/library/starter.ts';

test('la navegación y selección siguen funcionando tras saturar los cursores', () => {
  const doc = blankDocument('Equipo');
  doc.pages.push({ id: 'next', name: 'Segunda', children: [{ id: 'b', type: 'rect' }] });
  const owner = {}, presence = new HumanPresence(() => {});
  presence.join(owner, 'Ana');
  for (let i = 0; i < 40; i++) presence.update(owner, { docId: 'doc', pageId: doc.pages[0].id, cursor: { x: i, y: 0 }, selection: [] }, 'doc', doc);
  presence.setPage(owner, 'doc', 'next', doc);
  presence.setSelection(owner, ['b'], 'doc', doc);
  assert.equal(presence.get(owner)?.pageId, 'next');
  assert.deepEqual(presence.get(owner)?.selection, ['b']);
});
test('acota candidatos antes de resolverlos y permite selecciones de instancias', () => {
  const doc = blankDocument('Equipo');
  doc.pages[0].children = [{ id: 'component', type: 'frame', reusable: true, children: [{ id: 'text', type: 'text', text: 'Hola' }] }, { id: 'instance', type: 'instance', ref: 'component' }];
  const owner = {}, presence = new HumanPresence(() => {});
  presence.join(owner, 'Ana');
  presence.update(owner, { docId: 'doc', pageId: doc.pages[0].id, cursor: null, selection: [...Array(100).fill('missing'), 'component'] }, 'doc', doc);
  assert.deepEqual(presence.get(owner)?.selection, []);
  presence.setSelection(owner, ['instance/text'], 'doc', doc);
  assert.deepEqual(presence.get(owner)?.selection, ['instance/text']);
});
