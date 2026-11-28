import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseRecentDocuments } from '../../../src/editor/state/recentDocuments.ts';

test('recent history rejects malformed/unbounded storage and unsafe identifiers', () => {
  for (const value of [null, 'not json', '{}', ' '.repeat(32001)]) assert.deepEqual(parseRecentDocuments(value), []);
  assert.deepEqual(parseRecentDocuments(JSON.stringify([{id:'../outside',openedAt:100},{id:'ok',openedAt:-1},{id:'bad',openedAt:'100'},{id:'good',openedAt:200}])), [{id:'good',openedAt:200}]);
});
test('recent history keeps latest duplicate and sorts real timestamps', () => {
  assert.deepEqual(parseRecentDocuments(JSON.stringify([{id:'a',openedAt:100},{id:'b',openedAt:200},{id:'a',openedAt:300}])), [{id:'a',openedAt:300},{id:'b',openedAt:200}]);
});
test('recent history stays bounded at forty most recent entries', () => {
  const result=parseRecentDocuments(JSON.stringify(Array.from({length:100},(_,i)=>({id:`doc-${i}`,openedAt:i+1}))));
  assert.equal(result.length,40);assert.equal(result[0]?.id,'doc-99');assert.equal(result.at(-1)?.id,'doc-60');
});
