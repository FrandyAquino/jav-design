/** Mediciones reproducibles de clonación y lotes; solo documentos sintéticos, sin disco del usuario. */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { blankDocument } from '../src/core/library/starter.ts';
import { cloneDocumentData } from '../src/core/model/clone.ts';
import { applyOps, type Op } from '../src/core/operations/ops.ts';
import type { JavDocument, JavNode } from '../src/core/model/types.ts';

function fixture(count: number): JavDocument {
  const doc = blankDocument(`Performance ${count}`);
  doc.pages[0]!.children = Array.from({ length: count }, (_, i): JavNode => ({
    id: `node-${i}`, type: 'rect', x: i, y: i % 100, width: 20, height: 20,
    fill: '#123456', stroke: { color: '#ffffff', width: 1 },
  }));
  return doc;
}
function summarize(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  return { medianMs: sorted[Math.floor(sorted.length / 2)], p95Ms: sorted[Math.floor(sorted.length * 0.95)], samples };
}
function timed(fn: () => unknown) {
  const start = performance.now();
  fn();
  return performance.now() - start;
}
function measure(fn: () => unknown) {
  for (let i = 0; i < 3; i++) fn();
  const samples: number[] = [];
  for (let i = 0; i < 15; i++) {
    samples.push(timed(fn));
  }
  return summarize(samples);
}
function paired(reference: () => unknown, candidate: () => unknown) {
  for (let i = 0; i < 3; i++) {
    if (i % 2 === 0) { reference(); candidate(); }
    else { candidate(); reference(); }
  }
  const before: number[] = [], after: number[] = [];
  const pairs: { first: 'reference' | 'candidate'; referenceMs: number; candidateMs: number }[] = [];
  for (let i = 0; i < 15; i++) {
    let referenceMs: number, candidateMs: number;
    if (i % 2 === 0) { referenceMs = timed(reference); candidateMs = timed(candidate); }
    else { candidateMs = timed(candidate); referenceMs = timed(reference); }
    before.push(referenceMs); after.push(candidateMs);
    pairs.push({ first: i % 2 === 0 ? 'reference' : 'candidate', referenceMs, candidateMs });
  }
  return { reference: summarize(before), candidate: summarize(after),
    pairedSavings: summarize(pairs.map(p => p.referenceMs - p.candidateMs)),
    candidateFasterPairs: pairs.filter(p => p.candidateMs < p.referenceMs).length, pairs };
}

const args = process.argv.slice(2);
let output: string | undefined, referenceRoot: string | undefined;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--reference') {
    const root = args[++i];
    if (!root || root.startsWith('--') || referenceRoot) throw new Error('--reference requiere una única carpeta fuente');
    referenceRoot = resolve(root);
  } else if (args[i].startsWith('--') || output) throw new Error('Uso: benchmark-core-perf.ts [output.json] [--reference <source-root>]');
  else output = args[i];
}
type Implementation = { cloneDocumentData: typeof cloneDocumentData; applyOps: typeof applyOps };
const candidate: Implementation = { cloneDocumentData, applyOps };
let reference: Implementation | undefined;
if (referenceRoot) {
  const cloneModule = await import(pathToFileURL(resolve(referenceRoot, 'src/core/model/clone.ts')).href) as Pick<Implementation, 'cloneDocumentData'>;
  const opsModule = await import(pathToFileURL(resolve(referenceRoot, 'src/core/operations/ops.ts')).href) as Pick<Implementation, 'applyOps'>;
  assert.equal(typeof cloneModule.cloneDocumentData, 'function');
  assert.equal(typeof opsModule.applyOps, 'function');
  reference = { cloneDocumentData: cloneModule.cloneDocumentData, applyOps: opsModule.applyOps };
}
// Solo se excluye el reloj de la comparación; nodos, avisos, entradas y bindings deben coincidir.
function withoutTimestamp(result: ReturnType<typeof applyOps>) {
  return { ...result, doc: { ...result.doc, meta: { ...result.doc.meta, updatedAt: '<clock>' } } };
}
const results = [];
for (const count of [1000, 10000]) {
  const doc = fixture(count);
  const updates: Op[] = Array.from({ length: 40 }, (_, i) => ({ op: 'update', id: `node-${count - i - 1}`, props: { x: 42 } }));
  const insert: Op[] = [{ op: 'insert', node: { id: 'inserted-root', type: 'frame', children: Array.from({ length: 1999 }, (_, i) => ({ id: `inserted-${i}`, type: 'rect', width: 10, height: 10 })) } }];
  const original = JSON.stringify(doc);
  for (const implementation of reference ? [reference, candidate] : [candidate]) {
    assert.deepEqual(implementation.cloneDocumentData(doc), doc);
    for (const ops of [updates.slice(0, 1), updates, insert]) {
      const changed = implementation.applyOps(doc, ops);
      if (ops === insert) assert.equal(changed.doc.pages[0]!.children.at(-1)!.children!.length, 1999);
      else assert.equal(changed.doc.pages[0]!.children.at(-1)!.x, 42);
      if (reference) assert.deepEqual(withoutTimestamp(changed), withoutTimestamp(candidate.applyOps(doc, ops)));
      assert.equal(JSON.stringify(doc), original);
    }
  }
  const workloads = (implementation: Implementation) => ({
    clone: () => implementation.cloneDocumentData(doc),
    singleUpdate: () => implementation.applyOps(doc, updates.slice(0, 1)),
    fortyUpdates: () => implementation.applyOps(doc, updates),
    insert2000: () => implementation.applyOps(doc, insert),
  });
  const current = workloads(candidate), previous = reference && workloads(reference);
  const measurements = Object.fromEntries((Object.keys(current) as (keyof typeof current)[]).map(name => [
    name, previous ? paired(previous[name], current[name]) : measure(current[name]),
  ]));
  assert.equal(JSON.stringify(doc), original);
  results.push({ nodes: count, ...measurements });
}
const report = { node: process.versions.node, arch: process.arch, warmups: 3, samples: 15,
  ...(referenceRoot ? { referenceRoot, protocol: 'alternating-same-process-pairs', correctness: 'full batch equivalence excluding updatedAt; input unchanged' } : {}), results };
const json = JSON.stringify(report, null, 2) + '\n';
if (output) await writeFile(output, json);
console.log(json);
