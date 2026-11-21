import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blankThread } from '../../../src/server/agents/history.ts';
import { createTeamThreadObserver } from '../../../src/server/agents/teamThreadUpdates.ts';

test('texto no clona el equipo por token, pero renueva presencia y comprueba cada evento', () => {
  let now = 0, emits = 0, checks = 0, stops = 0, changedUsage = false, failed = false;
  const participant: { id: string; threadId?: string } = { id: 'member' }, ids: string[] = [];
  const observe = createTeamThreadObserver('team', participant, ids, {
    now: () => now, emit: () => { emits++; }, check: () => { checks++; if (failed) throw new Error('budget'); },
    stop: () => { stops++; }, updateUsage: () => changedUsage,
  });
  const thread = blankThread('thread', 'codex', 'model', 'Title', 'Nova');
  thread.status = 'running'; thread.team = { id: 'team', participantId: 'member', target: { docId: 'doc', pageId: 'page', frameId: 'frame' } };
  for (let i = 0; i < 100; i++) { now = i; observe(thread); }
  assert.equal(emits, 1); assert.equal(checks, 100); assert.deepEqual(ids, ['thread']);
  now = 1000; observe(thread); assert.equal(emits, 2);
  now = 1001; changedUsage = true; observe(thread); assert.equal(emits, 3);
  changedUsage = false; thread.status = 'idle'; observe(thread); assert.equal(emits, 4);
  failed = true; observe(thread); assert.equal(stops, 1, 'el presupuesto no espera al heartbeat');
  const before = checks; observe({ ...thread, team: { ...thread.team, participantId: 'another' } }); assert.equal(checks, before);
});
