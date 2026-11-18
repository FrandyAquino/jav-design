import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blankDocument } from '../../../src/core/library/starter.ts';
import { editorAgentContext } from '../../../src/server/collaboration/context.ts';

test('el encargo conserva página y selección de la persona, no las de otra ventana', async () => {
  const doc = blankDocument('Equipo');
  doc.pages.push({ id: 'second', name: 'Segunda', children: [{ id: 'b', type: 'rect', name: 'B' }] });
  const store = { active: 'other-doc', get: async (id?: string) => { assert.equal(id, 'doc'); return doc; }, activePage: () => doc.pages[0].id, selection: ['someone-else'] };
  const context = await editorAgentContext(store, { docId: 'doc', pageId: 'second', selection: ['b', 'missing'] });
  assert.equal(context.docId, 'doc');
  assert.deepEqual(context.page, { id: 'second', name: 'Segunda' });
  assert.deepEqual(context.selection, [{ id: 'b', name: 'B' }]);
  await assert.rejects(editorAgentContext(store, { docId: 'doc', pageId: 'gone', selection: [] }), /página/);
});
