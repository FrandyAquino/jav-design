/**
 * npx tsx scripts/benchmark-batch-pipeline.ts [--out informe.json] [--runs 9]
 *
 * Coste por etapa de un lote de una sola propiedad, de punta a punta y sin red: lo que hace hoy el servidor
 * (`applyOps`, comparación de no-op, delta, guardado) y el cliente al aplicar el delta. Documentos sintéticos con
 * la forma de los reales (`pagesFixture`) a varias escalas y la carga mixta de 14.771 nodos. Línea base de las
 * fases 3–5 del plan `docs/optimize/2026-11-28-performance-plan.md`. Solo Node: las cifras del cliente son
 * orientativas (el editor corre en Chrome).
 */
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { pagesFixture } from './benchmark/pagesFixture.ts';
import { mixedRenderEditFixture } from './benchmark/renderEditFixture.ts';
import { median } from './benchmark/harness.ts';
import { cloneDocumentData } from '../src/core/model/clone.ts';
import { validateDocument } from '../src/core/model/schema.ts';
import { applyOps } from '../src/core/operations/ops.ts';
import { applyDocumentDelta, createDocumentDelta } from '../src/core/operations/documentDelta.ts';
import type { JavDocument } from '../src/core/model/types.ts';

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
const runs = Number(arg('runs') ?? 9);

/** Mediana en ms de `runs` ejecuciones tras dos de calentamiento; `setup` prepara cada una fuera del tiempo. */
function time<T>(fn: (input: T) => unknown, setup: () => T = () => undefined as T): number {
  for (let i = 0; i < 2; i++) fn(setup());
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const input = setup();
    const t0 = performance.now();
    fn(input);
    samples.push(performance.now() - t0);
  }
  return Math.round(median(samples) * 100) / 100;
}

/** Último texto del documento: el peor caso de una búsqueda lineal por id. */
function lastTextId(doc: JavDocument): string {
  let id = '';
  const visit = (nodes: JavDocument['pages'][number]['children']) => {
    for (const n of nodes) { if (n.type === 'text') id = n.id; if (n.children) visit(n.children); }
  };
  for (const page of doc.pages) visit(page.children);
  if (!id) throw new Error('el fixture no tiene textos');
  return id;
}

const cases: { name: string; doc: JavDocument; nodes: number }[] = [
  (() => { const f = pagesFixture({ roots: 1, sectionsPerRoot: 16 }); return { name: 'pages-1k', doc: f.doc, nodes: f.nodes }; })(),
  (() => { const f = pagesFixture(); return { name: 'pages-13k', doc: f.doc, nodes: f.nodes }; })(),
  (() => { const f = pagesFixture({ roots: 26 }); return { name: 'pages-50k', doc: f.doc, nodes: f.nodes }; })(),
  (() => { const f = mixedRenderEditFixture(); return { name: 'mixed-15k', doc: f.doc, nodes: f.sourceNodes }; })(),
];

const rows = [];
for (const c of cases) {
  const before = validateDocument(JSON.parse(JSON.stringify(c.doc)));
  const id = lastTextId(before);
  const ops = [{ op: 'update' as const, id, props: { color: '#123456' } }];
  const after = applyOps(before, ops).doc;
  const delta = createDocumentDelta(before, after);
  const indented = JSON.stringify(after, null, 2);
  const compact = JSON.stringify(after);
  const stages = {
    applyOps: time(() => applyOps(before, ops)),
    cloneDocumentData: time(() => cloneDocumentData(before)),
    noOpCompare: time(() => isDeepStrictEqual(before, { ...after, meta: { ...after.meta, updatedAt: before.meta.updatedAt } })),
    // Un `after` nuevo en cada medida: el servidor nunca repite la pareja (y la segunda llamada sale de la memo).
    createDocumentDelta: time((next: JavDocument) => createDocumentDelta(before, next), () => applyOps(before, ops).doc),
    createDocumentDeltaRepeat: time(() => createDocumentDelta(before, after)),
    // Cliente: primer delta sobre un documento recién abierto (indexa) y deltas siguientes (índice derivado).
    applyDocumentDelta: time((base: JavDocument) => applyDocumentDelta(base, delta), () => structuredClone(before)),
    applyDocumentDeltaChained: time(() => applyDocumentDelta(before, delta)),
    stringifyIndented: time(() => JSON.stringify(after, null, 2)),
    stringifyCompact: time(() => JSON.stringify(after)),
    sha256: time(() => createHash('sha256').update(indented).digest('hex')),
    parseCompact: time(() => JSON.parse(compact)),
    validateDocument: time(() => validateDocument(JSON.parse(compact))),
  };
  // Lo que bloquea el hilo del servidor en un lote: applyOps + comparación + delta para los editores.
  const serverPerBatch = Math.round((stages.applyOps + stages.noOpCompare + stages.createDocumentDelta) * 100) / 100;
  const row = {
    name: c.name, nodes: c.nodes, megabytesIndented: Math.round(indented.length / 1e4) / 100,
    deltaBytes: JSON.stringify(delta).length, stages, serverPerBatch,
    /** Con un encargo de agente abierto, `recordCommit` calcula un segundo delta (`revert.ts`). */
    serverPerBatchWithCheckpoint: Math.round((serverPerBatch + stages.createDocumentDeltaRepeat) * 100) / 100,
    saveBlocking: Math.round((stages.stringifyIndented + stages.sha256) * 100) / 100,
  };
  rows.push(row);
  process.stderr.write(`${c.name} (${c.nodes} nodos, ${row.megabytesIndented} MB): servidor ${serverPerBatch} ms/lote, guardado ${row.saveBlocking} ms ${JSON.stringify(stages)}\n`);
}
const report = { date: new Date().toISOString(), node: process.version, runs, rows };
if (arg('out')) await writeFile(resolve(arg('out')!), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
