import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blankDocument } from '../../../src/core/library/starter.ts';
import { nodeStyle } from '../../../src/core/render/style.ts';
import { vectorRender } from '../../../src/core/render/vector.ts';
import { tableStyle } from '../../../src/core/render/table.ts';
import type { JavNode } from '../../../src/core/model/types.ts';
import { renderResourcesOf } from '../../../src/editor/lib/renderResources.ts';

test('recursos del renderer conservan identidad al editar páginas y excluyen el árbol', () => {
  const doc = blankDocument('Recursos');
  const resources = renderResourcesOf(doc);
  assert.equal(renderResourcesOf({ ...doc, name: 'Otro nombre', pages: [] }), resources);
  assert.equal(renderResourcesOf({ ...doc, fonts: {} }), resources, 'las caras se actualizan por CSS, no por el árbol de estilos');
  assert.deepEqual(Object.keys(resources).sort(), ['themes', 'variables']);
  assert.equal(Object.isFrozen(resources), true);
  assert.notEqual(renderResourcesOf({ ...doc, variables: { ...doc.variables } }), resources);
  assert.notEqual(renderResourcesOf({ ...doc, themes: [...doc.themes ?? []] }), resources);
  assert.equal(renderResourcesOf(doc), resources, 'volver a un snapshot conserva recursos vigentes');
  assert.equal(renderResourcesOf(null), renderResourcesOf(null));
});

test('estilo, vectores, tablas y modos no necesitan páginas ni fuentes del documento', () => {
  const doc = blankDocument('Estilos');
  doc.themes = [{ id: 'mode', name: 'Modo', modes: [{ id: 'light', name: 'Claro' }, { id: 'dark', name: 'Oscuro' }] }];
  doc.variables.ink = { type: 'color', value: '#123456', axis: 'mode', values: { dark: '#abcdef' } };
  const resources = renderResourcesOf(doc);
  const nodes: JavNode[] = [
    { id: 'rect', type: 'rect', width: 40, height: 20, fill: '$ink', theme: { mode: 'dark' }, stroke: { color: '$ink', width: 2 } },
    { id: 'text', type: 'text', text: 'Texto', color: '$ink', fontFamily: 'Inter', fontSize: 16 },
    { id: 'star', type: 'star', width: 50, height: 50, fill: '$ink' },
    { id: 'mask', type: 'group', children: [{ id: 'mask-shape', type: 'rect', width: 30, height: 20, mask: true }, { id: 'masked', type: 'rect', fill: '$ink' }] },
  ];
  for (const node of nodes) assert.deepEqual(nodeStyle(resources, node, 'root'), nodeStyle(doc, node, 'root'));
  assert.deepEqual(vectorRender(resources, nodes[2]!), vectorRender(doc, nodes[2]!));
  assert.deepEqual(tableStyle(resources, nodes[1]!), tableStyle(doc, nodes[1]!));
});
