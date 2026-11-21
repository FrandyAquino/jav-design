/** Deterministic operation/semantic/identity counts; no browser or user documents. */
import { blankDocument } from '../src/core/library/starter.ts';
import { constraintPatches } from '../src/core/model/constraints.ts';
import { walk } from '../src/core/model/tree.ts';
import type { JavDocument, JavNode } from '../src/core/model/types.ts';
import { createDocumentDelta, applyDocumentDelta } from '../src/core/operations/documentDelta.ts';
import { applyOps, type Op } from '../src/core/operations/ops.ts';
import { opsFromPatches } from '../src/core/operations/patchOps.ts';

function fixture(): JavDocument {
  const doc = blankDocument('Synthetic mutation fanout');
  const children: JavNode[] = Array.from({ length: 1000 }, (_, i) => ({
    id: `n${i}`, type: 'rect', x: i * 2, y: 0, width: 10, height: 10,
    ...(i < 50 ? { constraintX: 'right' as const } : {}),
  }));
  doc.pages[0].children = [
    { id: 'frame', type: 'frame', width: 4000, height: 300, children },
    { id: 'group', type: 'group', x: 0, y: 0, children: [
      { id: 'inner', type: 'group', x: 0, y: 0, children: [
        { id: 'g0', type: 'rect', x: 0, y: 0, width: 10, height: 10 },
        { id: 'g1', type: 'rect', x: 20, y: 0, width: 10, height: 10 },
      ] },
    ] },
    { id: 'component', type: 'frame', reusable: true, width: 20, height: 20, children: [
      { id: 'componentChild', type: 'rect', width: 10, height: 10 },
    ] },
    ...Array.from({ length: 100 }, (_, i): JavNode => ({ id: `instance${i}`, type: 'instance', ref: 'component' })),
  ];
  return doc;
}
function nodes(doc: JavDocument) {
  const map = new Map<string, JavNode>();
  for (const page of doc.pages) walk(page.children, n => { map.set(n.id, n); });
  return map;
}
function run(name: string, doc: JavDocument, ops: Op[], requestedIds: string[], measurementCalls = 0) {
  const before = nodes(doc);
  const result = applyOps(doc, ops);
  const delta = createDocumentDelta(doc, result.doc);
  const received = nodes(applyDocumentDelta(doc, delta));
  return {
    name, sourceNodes: before.size, requestedIds: requestedIds.length, operations: ops.length,
    operationKinds: [...new Set(ops.map(op => op.op))], reportedChanged: result.changed.length,
    semanticChanged: delta.nodes.length, removed: delta.removed.length,
    clonedNodeObjects: [...nodes(result.doc)].filter(([id, n]) => before.get(id) !== n).length,
    clientChangedObjects: [...received].filter(([id, n]) => before.get(id) !== n).length,
    measurementCalls,
  };
}
const doc = fixture();
const rows = [
  run('equal-value update', doc, [{ op: 'update', id: 'n0', props: { x: 0 } }], ['n0']),
  run('ordinary edit', doc, [{ op: 'update', id: 'n0', props: { fill: '#FF0000' } }], ['n0']),
  run('parent move', doc, [{ op: 'update', id: 'frame', props: { x: 20 } }], ['frame']),
  run('nested group move', doc, [{ op: 'update', id: 'group', props: { x: 20 } }], ['group']),
  run('group minimum edit', doc, [{ op: 'update', id: 'g0', props: { x: 5 } }], ['g0']),
  run('component edit', doc, [{ op: 'update', id: 'componentChild', props: { fill: '#FF0000' } }], ['componentChild']),
];
let calls = 0;
const patches = { frame: { width: 4100 }, ...constraintPatches(doc, 'frame', { w: 4000, h: 300 }, { w: 4100, h: 300 }, () => { calls++; return null; }) };
const batches = opsFromPatches(doc, patches);
if (batches.length !== 1) throw new Error('fixture must preserve one undo batch');
rows.push(run('resize with 50 constrained children', doc, batches[0], Object.keys(patches), calls));
const canonical = blankDocument('Canonical normalizers');
canonical.pages[0].children = [{ id: 'maskGroup', type: 'group', x: 0, y: 0, children: [
  { id: 'mask', type: 'rect', mask: true, x: 0, y: 0, width: 10, height: 10 },
  { id: 'path', type: 'path', width: 10, height: 10, viewBox: [0, 0, 10, 10], paths: [{ points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }] },
] }];
rows.push(run('canonical vector/mask/group equal update', canonical, [{ op: 'update', id: 'path', props: { width: 10 } }], ['path']));
console.log(JSON.stringify(rows, null, 2));
