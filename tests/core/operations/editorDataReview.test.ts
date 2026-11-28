import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps } from '../../../src/core/operations/ops.ts';
import { starterDocument } from '../../../src/core/library/starter.ts';
import { findResolved } from '../../../src/core/render/resolve.ts';
import { validateDocument } from '../../../src/core/model/schema.ts';
const chart = { format: 'csv', source: 'Mes,Total\nEnero,1', label: 'Mes', values: ['Total'], kind: 'bar' };
const table = { columns: [1], rows: [['A']], header: true };
const pathText = { text: 'A', size: 20, font: 'Inter', color: '#112233', offset: 0 };
function fixture() {
  return applyOps(starterDocument(), [
    { op: 'insert', node: { id: 'component', type: 'frame', reusable: true, children: [
      { id: 't', type: 'table', table }, { id: 'c', type: 'frame', chart },
      { id: 'p', type: 'path', paths: 'M0 0 L100 100', pathText },
      { id: 'content', type: 'frame', children: [{ id: 'text', type: 'text', text: 'KEEP' }] },
    ] } }, { op: 'insert', node: { id: 'inst', type: 'instance', ref: 'component' } },
  ]).doc;
}
for (const [id, field, expectedKey, next] of [
  ['t', 'table', 'expectedTable', { ...table, rows: [['B']] }],
  ['c', 'chart', 'expectedChart', { ...chart, source: 'Mes,Total\nFebrero,2' }],
  ['p', 'pathText', 'expectedPathText', { ...pathText, text: 'B' }],
] as const) test(`guarda efectiva de instancia: ${field}`, () => {
  const doc = fixture(), expected = JSON.stringify(findResolved(doc, `inst/${id}`)![field]);
  const updated = applyOps(doc, [{ op: 'update', id: `inst/${id}`, props: { [field]: next }, [expectedKey]: expected }]).doc;
  assert.deepEqual(findResolved(updated, `inst/${id}`)![field], next);
  assert.throws(() => applyOps(updated, [{ op: 'update', id: `inst/${id}`, props: { [field]: next }, [expectedKey]: expected }]), /cambi/);
  assert.throws(() => applyOps(updated, [{ op: 'update', id: `inst/${id}`, props: { [field]: next }, [expectedKey]: 'null' }]), /cambi/);
});
test('override de gráfico no oculta hijos; importar también valida instancias', () => {
  const doc = fixture();
  assert.throws(() => applyOps(doc, [{ op: 'update', id: 'inst/content', props: { chart } }]), /children|hijos/);
  // Documento nuevo: el pasado a `applyOps` comparte raíces con su resultado y en pruebas queda congelado.
  const edited = fixture();
  edited.pages[0]!.children.find(n => n.id === 'inst')!.overrides = { content: { chart: chart as never } };
  assert.throws(() => validateDocument(edited), /children|hijos/);
});
test('gráfico y código ejecutable no pueden coexistir', () => {
  assert.throws(() => applyOps(starterDocument(), [{ op: 'insert', node: { type: 'frame', chart, code: { kind: 'react', source: 'export default()=>null' } } }]), /code|código/);
});
