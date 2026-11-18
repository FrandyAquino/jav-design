import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps } from '../../../src/core/operations/ops.ts';
import { starterDocument } from '../../../src/core/library/starter.ts';
import { locate } from '../../../src/core/model/tree.ts';
import { exportHtml } from '../../../src/core/export/exportHtml.ts';

test('tabla nativa persiste celdas y exporta texto escapado', () => {
  const result = applyOps(starterDocument(), [{ op: 'insert', as: 'table', node: { type: 'table', table: { columns: [1, 2], rows: [['Nombre', 'Valor'], ['<Ana>', '20']], header: true } } }]);
  const node = locate(result.doc, result.bindings.table)!.node;
  assert.equal(node.type, 'table');
  assert.match(exportHtml(result.doc, node.id), /&lt;Ana&gt;/);
});

test('tabla irregular rechaza todo el lote', () => {
  assert.throws(() => applyOps(starterDocument(), [{ op: 'insert', node: { type: 'table', table: { columns: [1, 1], rows: [['incompleta']], header: false } } }]), /columnas|rectangular/);
});

test('texto en trayecto conserva texto hostil como datos y exporta textPath', () => {
  const result = applyOps(starterDocument(), [{ op: 'insert', as: 'p', node: { type: 'path', width: 300, height: 100, paths: 'M0 80 C80 0 220 0 300 80', pathText: { text: '<script>Hola</script>', size: 20, font: 'Inter', color: '#112233', offset: 10 } } }]);
  const html = exportHtml(result.doc, result.bindings.p);
  assert.match(html, /textPath/); assert.match(html, /&lt;script&gt;/); assert.doesNotMatch(html, /<script>Hola/);
});

test('datos y texto de trayecto rechazan guardados obsoletos sin escrituras parciales', () => {
  const table = { columns: [1], rows: [['A']], header: true };
  const { doc } = applyOps(starterDocument(), [{ op: 'insert', node: { id: 'table', type: 'table', table } }]);
  assert.throws(() => applyOps(doc, [{ op: 'update', id: 'table', props: { table: { ...table, rows: [['B']] } }, expectedTable: 'null' }]), /cambió/);
  assert.deepEqual(locate(doc, 'table')!.node.table, table);
  assert.throws(() => applyOps(doc, [{ op: 'update', id: 'table', props: { table: null } }]), /requiere/);
  assert.throws(() => applyOps(doc, [{ op: 'update', id: 'table', props: { chart: { format: 'csv', source: 'a,b\nx,1', label: 'a', values: ['b'], kind: 'bar' } } }]), /frames/);
});

test('importación no admite hijos ocultos bajo un gráfico o tabla', async () => {
  const { validateDocument } = await import('../../../src/core/model/schema.ts');
  const { doc } = applyOps(starterDocument(), [{ op: 'insert', node: { id: 'chart', type: 'frame', chart: { format: 'csv', source: 'a,b\nx,1', label: 'a', values: ['b'], kind: 'bar' } } }]);
  locate(doc, 'chart')!.node.children = [{ id: 'hidden-child', type: 'text', text: 'No debe desaparecer' }];
  assert.throws(() => validateDocument(doc), /children|hijos/);
});
