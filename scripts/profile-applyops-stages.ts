/**
 * npx tsx scripts/profile-applyops-stages.ts [--doc ruta.jav]
 * Coste de cada etapa de fin de lote de `applyOps` sobre un documento grande (solo lectura; copia en memoria).
 * «chained» encadena lotes (cada uno parte del resultado del anterior), como el servidor: las raíces que el lote
 * no toca se comparten y su información por raíz se reutiliza (fase 4).
 */
import { readFileSync } from 'node:fs';
import { validateDocument } from '../src/core/model/schema.ts';
import { cloneDocumentData } from '../src/core/model/clone.ts';
import { collectIds, walk } from '../src/core/model/tree.ts';
import { applyOps } from '../src/core/operations/ops.ts';
import { componentCycles } from '../src/core/model/componentCycles.ts';
import { dataDocumentProblem } from '../src/core/model/dataNode.ts';
import { checkCodeConnect } from '../src/core/model/codeConnect.ts';
import { checkSlots } from '../src/core/model/slots.ts';
import { checkVariantSets } from '../src/core/model/componentVariants.ts';
import { checkComponentProps } from '../src/core/model/componentProps.ts';
import { libraryLockProblem } from '../src/core/library/shared.ts';
import { normalizeVectors } from '../src/core/model/vector.ts';
import { normalizeMasks } from '../src/core/model/mask.ts';
import { normalizeGroups } from '../src/core/model/group.ts';
import { detachLostComments } from '../src/core/model/comments.ts';
import { responsiveProblem } from '../src/core/model/responsive.ts';
import { motionProblem } from '../src/core/model/motion.ts';
import { codeLayerProblem } from '../src/core/model/codeLayer.ts';
import { prototypeBatchProblem } from '../src/core/model/prototype.ts';
import { mixedRenderEditFixture } from './benchmark/renderEditFixture.ts';
import type { JavDocument } from '../src/core/model/types.ts';

const at = process.argv.indexOf('--doc');
const source: JavDocument = at > 0 ? validateDocument(JSON.parse(readFileSync(process.argv[at + 1]!, 'utf8'))) : validateDocument(JSON.parse(JSON.stringify(mixedRenderEditFixture().doc)));
let nodes = 0; let target = '';
for (const p of source.pages) walk(p.children, (n) => { nodes++; if (!target && n.type === 'text') target = n.id; });
const doc = cloneDocumentData(source);
const N = 60;
const time = (name: string, fn: () => unknown) => {
  for (let i = 0; i < 5; i++) fn();
  const t = performance.now();
  for (let i = 0; i < N; i++) fn();
  return [name, Math.round(((performance.now() - t) / N) * 1000) / 1000] as const;
};
const changed = new Set([target]); const marked = new Map([[target, 0]]);
const texts: string[] = [];
for (const p of source.pages) walk(p.children, (n) => { if (n.type === 'text') texts.push(n.id); });
let chain = source;
let step = 0;
const chained = () => { chain = applyOps(chain, [{ op: 'update', id: texts[(step++ * 7919) % texts.length]!, props: { name: `x${step}` } }]).doc; };
const rows = [
  time('applyOps chained', chained),
  time('applyOps total', () => applyOps(source, [{ op: 'update', id: target, props: { name: 'x' } }])),
  time('cloneDocumentData', () => cloneDocumentData(source)),
  time('collectIds', () => collectIds(doc)),
  time('componentCycles', () => componentCycles(doc.pages)),
  time('dataDocumentProblem', () => dataDocumentProblem(doc)),
  time('checkCodeConnect', () => checkCodeConnect(doc)),
  time('checkSlots', () => checkSlots(doc, marked)),
  time('checkVariantSets', () => checkVariantSets(doc, marked)),
  time('checkComponentProps', () => checkComponentProps(doc, marked)),
  time('libraryLockProblem', () => libraryLockProblem(source, doc, marked, [])),
  time('normalizeVectors', () => normalizeVectors(doc, changed, [])),
  time('normalizeMasks', () => normalizeMasks(doc, changed, [])),
  time('normalizeGroups', () => normalizeGroups(doc, changed, [])),
  time('detachLostComments', () => detachLostComments(doc)),
  time('responsiveProblem', () => responsiveProblem(doc)),
  time('motionProblem', () => motionProblem(doc, source)),
  time('codeLayerProblem', () => codeLayerProblem(doc)),
  time('prototypeBatchProblem', () => prototypeBatchProblem(source, doc)),
];
console.log(JSON.stringify({ nodes, ms: Object.fromEntries(rows) }, null, 1));
