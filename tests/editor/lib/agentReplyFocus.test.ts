import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mayFocusAgentReply } from '../../../src/editor/lib/agentReplyFocus.ts';

test('un recibo tardío no mueve a la persona a otro documento o conversación', () => {
  const owner = { docId: 'a', threadId: null };
  assert.equal(mayFocusAgentReply(owner, { docId: 'a', threadId: null }), true);
  assert.equal(mayFocusAgentReply(owner, { docId: 'a', threadId: 'b' }), false);
  assert.equal(mayFocusAgentReply(owner, { docId: 'b', threadId: null }), false);
  assert.equal(mayFocusAgentReply(null, owner), false);
  assert.equal(mayFocusAgentReply({ ...owner, intent: 1 }, { ...owner, intent: 2 }), false);
});
