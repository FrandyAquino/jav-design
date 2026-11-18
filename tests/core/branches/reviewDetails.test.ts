import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blankDocument } from '../../../src/core/library/starter.ts';
import { cloneDocumentData } from '../../../src/core/model/clone.ts';
import { mergeBranch, branchChangeDetails } from '../../../src/core/branches/merge.ts';
test('la revisión muestra el valor del campo aunque el original no cambió', () => {
  const base = blankDocument('Original');
  base.pages[0].children = [{ id: 'title', type: 'text', text: 'Antes' }];
  const branch = cloneDocumentData(base);
  branch.pages[0].children[0].text = 'Después';
  const result = mergeBranch(base, base, branch);
  assert.ok(result.document);
  assert.deepEqual(branchChangeDetails(base, result.document, result.changes), [{ path: 'nodes.title.text', before: 'Antes', after: 'Después' }]);
});
