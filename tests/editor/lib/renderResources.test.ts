import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blankDocument } from '../../../src/core/library/starter.ts';
import { nodeStyle } from '../../../src/core/render/style.ts';
import { vectorRender } from '../../../src/core/render/vector.ts';
import { tableStyle } from '../../../src/core/render/table.ts';
import type { JavNode } from '../../../src/core/model/types.ts';
import { validateDocument } from '../../../src/core/model/schema.ts';
import { createNodeResourcesSelector, renderResourcesOf } from '../../../src/editor/lib/renderResources.ts';

test('recursos proyectados conservan gradientes, texto en trayecto y tablas al cambiar tokens y modos', () => {
  const doc = blankDocument('Pinturas');
  doc.themes = [{ id: 'mode', name: 'Modo', modes: [{ id: 'light', name: 'Claro' }, { id: 'dark', name: 'Oscuro' }] }];
  doc.variables = {
    ink: { type: 'color', value: '#123456', axis: 'mode', values: { dark: '$dark' } },
    dark: { type: 'color', value: '#abcdef' },
    font: { type: 'string', value: 'Inter' },
    size: { type: 'number', value: 18 },
  };
  const gradient = validateDocument({ ...doc, pages: [{ ...doc.pages[0], children: [{ id: 'gradient', type: 'rect', width: 100, height: 100, fill: { type: 'linear', stops: [{ color: '$ink', position: 0 }, { color: '$dark', position: 1 }] } }] }] }).pages[0]!.children[0]!;
  const path: JavNode = { id: 'path', type: 'path', width: 100, height: 40, viewBox: [0, 0, 100, 40], paths: [{ points: [{ x: 0, y: 0 }, { x: 100, y: 40 }] }], pathText: { text: 'Texto', font: '$font', color: '$ink', size: 16, offset: 0 } };
  const table: JavNode = { id: 'table', type: 'table', fontFamily: '$font', fontSize: '$size', color: '$ink', table: { columns: [1], rows: [['Dato']], header: true } };
  const nodes = [gradient, path, table];
  const selectors = nodes.map(createNodeResourcesSelector);
  const changed = { ...doc, variables: { ...doc.variables, dark: { type: 'color' as const, value: '#654321' }, font: { type: 'string' as const, value: 'Roboto' }, size: { type: 'number' as const, value: 24 } } };
  for (const snapshot of [doc, changed]) for (const mode of ['light', 'dark']) {
    const modes = { mode };
    const projected = selectors.map(select => select(snapshot));
    assert.match(String(nodeStyle(projected[0]!, gradient, 'root', modes).background), /linear-gradient/);
    nodes.forEach((node, i) => assert.deepEqual(nodeStyle(projected[i]!, node, 'root', modes), nodeStyle(snapshot, node, 'root', modes)));
    assert.deepEqual(vectorRender(projected[1]!, path, modes), vectorRender(snapshot, path, modes));
    assert.deepEqual(tableStyle(projected[2]!, table, modes), tableStyle(snapshot, table, modes));
    assert.equal(vectorRender(projected[1]!, path, modes)?.text?.color, mode === 'dark' ? snapshot.variables.dark!.value : '#123456');
    assert.equal(tableStyle(projected[2]!, table, modes).fontSize, snapshot.variables.size!.value);
  }
});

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

test('10 000 nodos: variable sin uso no cambia recursos; color usado por diez solo cambia diez', async () => {
  const { createNodeResourcesSelector } = await import('../../../src/editor/lib/renderResources.ts');
  const doc = blankDocument('Selectores');
  doc.variables.ink = { type: 'color', value: '#123456' };
  const selectors = Array.from({ length: 10000 }, (_, i) => createNodeResourcesSelector({ id: `n${i}`, type: 'rect', fill: i < 10 ? '$ink' : '#ffffff' }));
  const initial = selectors.map(select => select(doc));
  const unused = { ...doc, variables: { ...doc.variables, unused: { type: 'color' as const, value: '#000000' } } };
  assert.equal(selectors.filter((select, i) => select(unused) !== initial[i]).length, 0);
  const changed = { ...unused, variables: { ...unused.variables, ink: { type: 'color' as const, value: '#abcdef' } } };
  assert.equal(selectors.filter((select, i) => select(changed) !== initial[i]).length, 10);
});

test('recursos por nodo siguen aliases, modos, claves ausentes, máscaras y cambios de tema', async () => {
  const { createNodeResourcesSelector } = await import('../../../src/editor/lib/renderResources.ts');
  const doc = blankDocument('Alias');
  doc.variables.a = { type: 'color', value: '$b', axis: 'mode', values: { dark: '$c' } };
  doc.variables.b = { type: 'color', value: '#123456' };
  const node: JavNode = { id: 'n', type: 'group', fill: '$a', children: [{ id: 'mask', type: 'rect', mask: true, radius: '$radius' }, { id: 'child', type: 'rect', fill: '$irrelevant' }] };
  const select = createNodeResourcesSelector(node);
  const first = select(doc);
  assert.deepEqual(Object.keys(first.variables).sort(), ['a', 'b']);
  const next = { ...doc, variables: { ...doc.variables, c: { type: 'color' as const, value: '#abcdef' }, radius: { type: 'number' as const, value: 8 } } };
  const resources = select(next);
  assert.notEqual(resources, first);
  assert.deepEqual(nodeStyle(resources, node, 'root', { mode: 'dark' }), nodeStyle(next, node, 'root', { mode: 'dark' }));
  assert.equal(resources.variables.c, next.variables.c);
  assert.equal(resources.variables.radius, next.variables.radius);
  const cycle = { ...next, variables: { ...next.variables, b: { type: 'color' as const, value: '$a' } } };
  assert.deepEqual(nodeStyle(select(cycle), node, 'root'), nodeStyle(cycle, node, 'root'));
  assert.notEqual(select({ ...cycle, themes: [] }), select(cycle));
});

test('proyección sin temas y token ausente se actualiza al definirlo o borrarlo', async () => {
  const { createNodeResourcesSelector } = await import('../../../src/editor/lib/renderResources.ts');
  const doc = blankDocument('Sin temas');
  delete doc.themes;
  const node: JavNode = { id: 'n', type: 'rect', fill: '$later' };
  const select = createNodeResourcesSelector(node);
  const missing = select(doc);
  assert.deepEqual(nodeStyle(missing, node, 'root'), nodeStyle(doc, node, 'root'));
  const present = { ...doc, variables: { later: { type: 'color' as const, value: '#123456' } } };
  assert.notEqual(select(present), missing);
  assert.deepEqual(nodeStyle(select(present), node, 'root'), nodeStyle(present, node, 'root'));
  assert.deepEqual(nodeStyle(select(doc), node, 'root'), nodeStyle(doc, node, 'root'));
});
