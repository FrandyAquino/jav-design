import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blankDocument } from '../../../../src/core/library/starter.ts';
import type { JavDocument, JavNode } from '../../../../src/core/model/types.ts';
import { applyOps, type Op } from '../../../../src/core/operations/ops.ts';
import { applyDocumentDelta, createDocumentDelta } from '../../../../src/core/operations/documentDelta.ts';
import { expandInstance } from '../../../../src/core/render/resolve.ts';
import { createInstanceExpansionSelector } from '../../../../src/editor/features/canvas/instanceExpansion.ts';

const update = (doc: JavDocument, ops: Op[]) => applyDocumentDelta(doc, createDocumentDelta(doc, applyOps(doc, ops).doc));
function fixture() {
  const doc = blankDocument('Instancias');
  const instance: JavNode = { id: 'instance', type: 'instance', ref: 'component' };
  doc.pages[0]!.children = [instance, { id: 'foreign', type: 'rect', width: 10, height: 10 },
    { id: 'component', type: 'frame', reusable: true, width: 100, height: 40, children: [{ id: 'child', type: 'text', text: 'Antes' }] },
    { id: 'nested-component', type: 'frame', reusable: true, children: [{ id: 'nested-text', type: 'text', text: 'Anidado' }] }];
  return { doc, instance };
}

test('ediciones ajenas conservan el árbol expandido; componente, undo y documentos nuevos invalidan', () => {
  const { doc, instance } = fixture(), select = createInstanceExpansionSelector(instance);
  const initial = select({ doc });
  const other = createInstanceExpansionSelector({ id: 'other-instance', type: 'instance', ref: 'nested-component' });
  const otherInitial = other({ doc });
  const foreign = update(doc, [{ op: 'update', id: 'foreign', props: { x: 12 } }]);
  assert.equal(select({ doc: foreign }), initial);
  const changed = update(foreign, [{ op: 'update', id: 'child', props: { text: 'Después' } }]);
  const expanded = select({ doc: changed });
  assert.notEqual(expanded, initial);
  assert.equal(other({ doc: changed }), otherInitial, 'no expande de nuevo instancias de otro componente');
  assert.deepEqual(expanded, expandInstance(changed, instance));
  assert.deepEqual(select({ doc }), initial);
  assert.equal(select({ doc: null }), null);
  assert.deepEqual(select({ doc: structuredClone(doc) }), initial);
});

test('componentes anidados y referencias que aparecen después invalidan la expansión', () => {
  const { doc, instance } = fixture();
  doc.pages[0]!.children[2]!.children!.push({ id: 'nested', type: 'instance', ref: 'nested-component' });
  const select = createInstanceExpansionSelector(instance), initial = select({ doc });
  const changed = update(doc, [{ op: 'update', id: 'nested-text', props: { text: 'Nuevo' } }]);
  assert.notEqual(select({ doc: changed }), initial);
  assert.deepEqual(select({ doc: changed }), expandInstance(changed, instance));
  const missing: JavNode = { id: 'missing-instance', type: 'instance', ref: 'later' };
  const resolveMissing = createInstanceExpansionSelector(missing);
  assert.equal(resolveMissing({ doc }), null);
  const later = { ...doc, pages: [{ ...doc.pages[0]!, children: [...doc.pages[0]!.children, { id: 'later', type: 'frame', reusable: true } as JavNode] }] };
  assert.deepEqual(resolveMissing({ doc: later }), expandInstance(later, missing));
});

test('defaults de intercambio y dueño del conjunto se conservan como dependencias', () => {
  const { doc, instance } = fixture();
  const component = doc.pages[0]!.children[2]!;
  component.componentProps = [{ id: 'icon', name: 'Icono', type: 'swap', default: 'nested-component' }];
  component.children = [{ id: 'bound', type: 'instance', ref: 'nested-component', bind: { ref: 'icon' } }];
  const select = createInstanceExpansionSelector(instance), initial = select({ doc });
  const target = update(doc, [{ op: 'update', id: 'nested-text', props: { text: 'Intercambio' } }]);
  assert.notEqual(select({ doc: target }), initial);
  assert.deepEqual(select({ doc: target }), expandInstance(target, instance));
  const owner: JavNode = { id: 'set', type: 'frame', variantSet: { axes: [{ id: 'State', name: 'State', values: ['base'] }] }, componentProps: component.componentProps, children: [{ ...component, componentProps: undefined, variant: { State: 'base' } }] };
  const grouped = { ...doc, pages: [{ ...doc.pages[0]!, children: [instance, owner, doc.pages[0]!.children[3]!] }] };
  const groupedResult = select({ doc: grouped });
  assert.notEqual(groupedResult, initial);
  assert.deepEqual(groupedResult, expandInstance(grouped, instance));
  const renamedOwner = { ...owner, componentProps: [{ id: 'icon', name: 'Icono', type: 'swap' as const, default: 'other-component' }] };
  const changedOwner = { ...grouped, pages: [{ ...grouped.pages[0]!, children: [instance, renamedOwner, doc.pages[0]!.children[3]!, { id: 'other-component', type: 'frame' as const, reusable: true, children: [{ id: 'other-label', type: 'text' as const, text: 'Otro' }] }] }] };
  assert.deepEqual(select({ doc: changedOwner }), expandInstance(changedOwner, instance));
  assert.notEqual(select({ doc: changedOwner }), groupedResult);
});

test('contenido de slots y overrides efectivos usan el nodo vigente', () => {
  const { doc, instance } = fixture();
  doc.pages[0]!.children[2]!.children = [{ id: 'slot', type: 'frame', slot: {} }];
  instance.children = [{ id: 'slot-text', type: 'text', text: 'Contenido', slotOf: 'slot' }];
  instance.overrides = { slot: { fill: '#123456' } };
  const select = createInstanceExpansionSelector(instance);
  assert.deepEqual(select({ doc }), expandInstance(doc, instance));
  const next = update(doc, [{ op: 'update', id: 'slot-text', props: { text: 'Actualizado' } }]);
  const liveInstance = next.pages[0]!.children[0]!;
  assert.deepEqual(createInstanceExpansionSelector(liveInstance)({ doc: next }), expandInstance(next, liveInstance));
});

test('editar una variante hermana no invalida otra si las definiciones compartidas no cambian', () => {
  const { doc, instance } = fixture();
  const first = { ...doc.pages[0]!.children[2]!, variant: { state: 'first' } };
  const second = { ...doc.pages[0]!.children[3]!, variant: { state: 'second' } };
  doc.pages[0]!.children = [instance, { id: 'variants', type: 'frame', variantSet: { axes: [{ id: 'state', name: 'Estado', values: ['first', 'second'] }] }, children: [first, second] }];
  const select = createInstanceExpansionSelector(instance), initial = select({ doc });
  const changed = update(doc, [{ op: 'update', id: 'nested-text', props: { text: 'Hermana editada' } }]);
  assert.equal(select({ doc: changed }), initial);
  assert.deepEqual(select({ doc: changed }), expandInstance(changed, instance));
});

test('un componente introducido por intercambio incluye sus propios intercambios anidados', () => {
  const doc = blankDocument('Intercambios anidados');
  const instance: JavNode = { id: 'i', type: 'instance', ref: 'a' };
  doc.pages[0]!.children = [instance,
    { id: 'a', type: 'frame', reusable: true, componentProps: [{ id: 'outer', name: 'Exterior', type: 'swap', default: 'b' }], children: [{ id: 'outer-slot', type: 'instance', ref: 'c', bind: { ref: 'outer' } }] },
    { id: 'b', type: 'frame', reusable: true, componentProps: [{ id: 'inner', name: 'Interior', type: 'swap', default: 'd' }], children: [{ id: 'inner-slot', type: 'instance', ref: 'e', bind: { ref: 'inner' } }] },
    { id: 'c', type: 'frame', reusable: true },
    { id: 'd', type: 'frame', reusable: true, children: [{ id: 'd-text', type: 'text', text: 'Antes' }] },
    { id: 'e', type: 'frame', reusable: true },
  ];
  const select = createInstanceExpansionSelector(instance), initial = select({ doc });
  assert.equal(initial?.children?.[0]?.children?.[0]?.children?.[0]?.text, 'Antes');
  const changed = update(doc, [{ op: 'update', id: 'd-text', props: { text: 'Después' } }]);
  const expanded = select({ doc: changed });
  assert.notEqual(expanded, initial);
  assert.deepEqual(expanded, expandInstance(changed, instance));
  assert.equal(expanded?.children?.[0]?.children?.[0]?.children?.[0]?.text, 'Después');
});

test('F3: la expansión del editor busca componentes por índice y da el mismo árbol que locate', () => {
  const { doc, instance } = fixture();
  doc.pages[0]!.children[2]!.children!.push({ id: 'nested', type: 'instance', ref: 'nested-component' });
  // Muchas raíces delante del componente: con locate cada instancia recorría todas.
  const filler: JavNode[] = Array.from({ length: 2000 }, (_, i) => ({ id: `r${i}`, type: 'frame', width: 10, height: 10, children: [{ id: `r${i}-t`, type: 'text', text: 'x' }] }));
  doc.pages.unshift({ id: 'before', name: 'Antes', children: filler });
  const ids: string[] = [];
  const lookup = (id: string) => {
    ids.push(id);
    return doc.pages.flatMap((p) => p.children).find((n) => n.id === id);
  };
  assert.deepEqual(expandInstance(doc, instance, 0, { component: lookup }), expandInstance(doc, instance));
  assert.deepEqual(ids, ['component', 'nested-component'], 'una búsqueda por componente, anidados incluidos');
  assert.deepEqual(createInstanceExpansionSelector(instance)({ doc }), expandInstance(doc, instance));
});
