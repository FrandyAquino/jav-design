/** Emisiones de equipo ante seis streams: mismo estado, presupuesto y final; sin procesos ni proveedores. */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { TeamLaunchSchema, type TeamState } from '../src/core/agents/team.ts';
import { blankThread } from '../src/server/agents/history.ts';
import { createTeamThreadObserver } from '../src/server/agents/teamThreadUpdates.ts';

function run(coalesced: boolean) {
  const spec = TeamLaunchSchema.parse({ objective: 'Design workload', target: { docId: 'doc', pageId: 'page', frameId: 'frame' }, options: { providers: ['codex'] } });
  const state: TeamState = { ...spec, id: 'team', phase: 'working', generation: 1, round: 1, tasks: Array.from({ length: 12 }, (_, i) => ({
    id: `task-${i}`, title: `Task ${i}`, brief: 'Design details. '.repeat(80), criteria: ['Preserve design'], dependencies: [],
    scope: { roots: [`root-${i}`], components: [], variables: [], themes: false }, state: 'running', attempts: 1,
  })), participants: Array.from({ length: 6 }, (_, i) => ({ id: `member-${i}`, name: `Agent ${i}`, provider: 'codex', color: i, role: 'worker', activity: 'reading' })),
    decisions: Array.from({ length: 20 }, () => 'Existing decision. '.repeat(60)), messages: [], createdAt: 'fixture', updatedAt: 'fixture',
    usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, costKnown: false }, checkpoint: { changed: 0, reverted: false } };
  const threads = state.participants.map(p => ({ ...blankThread(`thread-${p.id}`, 'codex', 'model', 'Title', p.name), status: 'running' as const,
    team: { id: state.id, participantId: p.id, target: state.target } }));
  const ids: string[] = []; let now = 0, usage = 0, checks = 0, emits = 0, bytes = 0, last = '';
  const emit = () => { state.updatedAt = String(now); last = JSON.stringify({ type: 'team:state', state: structuredClone(state), presence: state.participants.map(p => ({ ...p, expiresAt: now + 15000 })) }); bytes += Buffer.byteLength(last); emits++; };
  const updateUsage = () => { const changed = state.usage.outputTokens !== usage; state.usage.outputTokens = usage; return changed; };
  const observers = state.participants.map(p => coalesced ? createTeamThreadObserver(state.id, p, ids, {
    now: () => now, updateUsage, emit, check: () => { checks++; }, stop: () => { throw new Error('Unexpected stop'); },
  }) : (thread: typeof threads[number]) => {
    if (thread.team?.id !== state.id || thread.team.participantId !== p.id) return;
    if (!ids.includes(thread.id)) ids.push(thread.id); p.threadId = thread.id; updateUsage(); emit(); checks++;
  });
  const start = performance.now();
  for (let i = 0; i < 1200; i++) { now = i * 10; if (i % 100 === 0) usage++; const a = i % 6; observers[a]!(threads[a]!); }
  state.phase = 'completed'; for (const p of state.participants) p.activity = 'idle'; emit();
  const ms = performance.now() - start;
  assert.equal(checks, 1200); assert.equal(state.usage.outputTokens, 12); assert.equal(ids.length, 6);
  return { ms, emits, checks, bytes, final: JSON.parse(last) };
}
run(false); run(true);
const pairs = [];
for (let i = 0; i < 7; i++) {
  const a = i % 2 ? run(true) : run(false), b = i % 2 ? run(false) : run(true);
  const before = i % 2 ? b : a, after = i % 2 ? a : b;
  assert.deepEqual(before.final, after.final);
  const { final: _, ...baseline } = before, { final: __, ...candidate } = after;
  pairs.push({ before: baseline, after: candidate });
}
const report = { agents: 6, events: 1200, simulatedDurationMs: 12000, heartbeatMs: 1000, pairs,
  scope: 'Actual observer plus structuredClone/serialization of representative team state. No real agent/network timings.' };
const json = JSON.stringify(report, null, 2) + '\n';
if (process.argv[2]) await writeFile(process.argv[2], json);
console.log(json);
