/** Seis agentes y conversaciones largas: transporte completo frente a deltas autoritativos, sin proveedores. */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { blankThread } from '../src/server/agents/history.ts';
import { snapshotThread, createThreadDelta, applyThreadDelta } from '../src/core/agents/threadDelta.ts';
import { defaultSettings } from '../src/core/agents/settings.ts';
import type { ChatThread } from '../src/core/agents/chat.ts';

const agents = 6, messages = 400, events = 120;
function fixtures(queued = false) {
  return Array.from({ length: agents }, (_, a) => {
    const t = blankThread(`agent-${a}`, 'codex', 'model', 'Long conversation', `Agent ${a}`);
    t.items = Array.from({ length: messages }, (_, i) => ({ id: i + 1, kind: 'assistant' as const, text: `Message ${i}: ` + 'Existing design explanation. '.repeat(80), at: '2026-01-01' }));
    if (queued) {
      const prompt = 'Long design context. '.repeat(5000);
      t.pendingPlan = { role: 'designer', task: prompt, ready: false, rounds: 1 };
      t.queue = Array.from({ length: 5 }, (_, n) => ({ id: `queue-${n}`, text: prompt, role: 'designer', review: 0,
        settings: defaultSettings('codex'), withSelection: false, at: 'now' }));
    }
    t.status = 'running'; return t;
  });
}
function run(mode: 'full' | 'delta', queued = false) {
  const threads = fixtures(queued), snapshots = threads.map(snapshotThread), clients: ChatThread[] = JSON.parse(JSON.stringify(threads));
  let bytes = 0, preserved = 0, serverMs = 0, clientMs = 0;
  for (let n = 0; n < events; n++) {
    const a = n % agents, thread = threads[a]!, before = clients[a]!;
    thread.items.at(-1)!.text += ` token-${n}`;
    thread.updatedAt = `2026-event-${n}`;
    let start = performance.now();
    const next = mode === 'delta' ? snapshotThread(thread) : thread;
    const wire = JSON.stringify(mode === 'full' ? { type: 'agent:thread', thread } : {
      type: 'agent:thread-delta', id: thread.id, baseRevision: n, revision: n + 1, delta: createThreadDelta(snapshots[a]!, next),
    });
    serverMs += performance.now() - start;
    bytes += Buffer.byteLength(wire);
    start = performance.now();
    const decoded = JSON.parse(wire);
    clients[a] = mode === 'full' ? decoded.thread : applyThreadDelta(before, decoded.delta);
    clientMs += performance.now() - start;
    for (let i = 0; i < messages - 1; i++) if (clients[a]!.items[i] === before.items[i]) preserved++;
    snapshots[a] = next;
  }
  assert.deepEqual(clients, threads);
  return { bytes, serverMs, clientMs, totalMs: serverMs + clientMs, unchangedItemIdentitiesPreserved: preserved };
}
const workloads = [];
for (const queued of [false, true]) {
  run('full', queued); run('delta', queued);
  const pairs = [];
  for (let i = 0; i < 7; i++) {
    if (i % 2) { const after = run('delta', queued); pairs.push({ before: run('full', queued), after }); }
    else { const before = run('full', queued); pairs.push({ before, after: run('delta', queued) }); }
  }
  workloads.push({ queuedPrompts: queued ? 5 : 0, planPrompt: queued, charactersPerPrompt: queued ? fixtures(true)[0]!.queue![0]!.text.length : 0, pairs });
}
const report = { node: process.version, agents, messages, charactersPerOldMessage: fixtures()[0]!.items[0]!.text.length, events, workloads,
  scope: 'Server snapshot/diff/stringify and browser-equivalent parse/apply. Not provider latency, disk persistence, React rendering or actual network transport.' };
const json = JSON.stringify(report, null, 2) + '\n';
if (process.argv[2]) await writeFile(process.argv[2], json);
console.log(json);
