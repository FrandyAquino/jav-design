/** Synthetic clone/applyOps costs. Never reads live design documents. */
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { blankDocument } from '../src/core/library/starter.ts';
import { cloneDocumentData } from '../src/core/model/clone.ts';
import { applyOps, type BatchResult } from '../src/core/operations/ops.ts';
import type { JavDocument, JavNode } from '../src/core/model/types.ts';
import { mixedRenderEditFixture } from './benchmark/renderEditFixture.ts';
import { locate } from '../src/core/model/tree.ts';

function spreadClone<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(spreadClone) as T;
  const copy = { ...value } as Record<string, unknown>;
  for (const key of Object.keys(copy)) {
    const child = copy[key];
    if (child !== null && typeof child === 'object') {
      const cloned = spreadClone(child);
      if (key === '__proto__') Object.defineProperty(copy, key, { value: cloned, enumerable: true, configurable: true, writable: true });
      else copy[key] = cloned;
    }
  }
  return copy as T;
}
function measure(fn: () => unknown): number {
  for (let i = 0; i < 10; i++) fn();
  const values: number[] = [];
  for (let i = 0; i < 31; i++) { const start = performance.now(); fn(); values.push(performance.now() - start); }
  return values.sort((a, b) => a - b)[15]!;
}
function comparable(result: BatchResult) {
  return { ...result, doc: { ...result.doc, meta: { ...result.doc.meta, updatedAt: '<generated timestamp>' } } };
}
function paired(baseline: () => BatchResult, candidate: () => BatchResult) {
  assert.deepEqual(comparable(candidate()), comparable(baseline()));
  for (let i = 0; i < 10; i++) { baseline(); candidate(); }
  const samples: { first: 'baseline' | 'candidate'; baselineMs: number; candidateMs: number }[] = [];
  const timed = (fn: () => unknown) => { const start = performance.now(); fn(); return performance.now() - start; };
  for (let i = 0; i < 31; i++) {
    const first = i % 2 ? 'candidate' : 'baseline';
    let baselineMs: number, candidateMs: number;
    if (first === 'baseline') { baselineMs = timed(baseline); candidateMs = timed(candidate); }
    else { candidateMs = timed(candidate); baselineMs = timed(baseline); }
    samples.push({ first, baselineMs, candidateMs });
  }
  assert.deepEqual(comparable(candidate()), comparable(baseline()));
  const stats = (values: number[]) => {
    values.sort((a, b) => a - b);
    return { min: values[0]!, median: values[15]!, max: values.at(-1)! };
  };
  return { semanticParity: true, baseline: stats(samples.map(s => s.baselineMs)), candidate: stats(samples.map(s => s.candidateMs)), samples };
}
const ordinary = blankDocument('Synthetic ordinary');
ordinary.pages[0]!.children = Array.from({ length: 10000 }, (_, i): JavNode => ({ id: `n-${i}`, type: 'rect', x: i, y: 0, width: 10, height: 10, fill: '#eeeeee' }));
const fixtures: { name: string; doc: JavDocument; id: string }[] = [
  { name: 'ordinary-10000', doc: ordinary, id: 'n-0' },
  { name: 'mixed-14771', doc: mixedRenderEditFixture().doc, id: 'text-0' },
];
const interactive = cloneDocumentData(fixtures[1]!.doc);
for (let i = 0; i < 100; i++) locate(interactive, `text-${i}`)!.node.prototype = [{ trigger: 'click', action: 'navigate', targetId: 'root-1' }];
locate(interactive, 'root')!.node.motion = { durationMs: 1000, fps: 30, tracks: [{ nodeId: 'text-0', property: 'width', keyframes: [
  { timeMs: 0, value: 160, easing: 'linear' }, { timeMs: 1000, value: 200, easing: 'linear' },
] }] };
fixtures.push({ name: 'mixed-14771-with-prototype-motion', doc: interactive, id: 'text-0' });
const baselinePath = process.argv[process.argv.indexOf('--baseline') + 1];
const baselineOps: typeof applyOps | undefined = process.argv.includes('--baseline')
  ? (await import(pathToFileURL(resolve(baselinePath!, 'src/core/operations/ops.ts')).href)).applyOps : undefined;
console.log(JSON.stringify(fixtures.map(({name,doc,id}) => {
  assert.deepEqual(spreadClone(doc), cloneDocumentData(doc));
  const comparisons = baselineOps ? paired(
    () => baselineOps(doc, [{op:'update',id,props:{x:77}}]),
    () => applyOps(doc, [{op:'update',id,props:{x:77}}]),
  ) : undefined;
  return { name, currentCloneMs: measure(() => cloneDocumentData(doc)), spreadCloneMs: measure(() => spreadClone(doc)),
    structuredCloneMs: measure(() => structuredClone(doc)),
    ...(comparisons ? { baselineApplyOpsMs: comparisons.baseline.median, applyOpsMs: comparisons.candidate.median, paired: comparisons }
      : { applyOpsMs: measure(() => applyOps(doc, [{op:'update',id,props:{x:77}}])) }) };
}), null, 2));
