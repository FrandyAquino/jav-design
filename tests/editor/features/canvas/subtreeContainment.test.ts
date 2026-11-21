import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { JavNode } from '../../../../src/core/model/types.ts';
import { canContainSubtree } from '../../../../src/editor/features/canvas/subtreeContainment.ts';
const frame = (): JavNode => ({ id: 'frame', type: 'frame', width: 1000, height: 500, clip: true, children: Array.from({ length: 64 }, (_, i) => ({ id: `n${i}`, type: 'rect', width: 10, height: 10 })) });
test('containment solo en cajas fijas recortadas fuera del flujo flex/grid', () => {
  const n = frame();
  assert.equal(canContainSubtree(n, 'none'), true);
  for (const layout of ['root', 'group', 'horizontal', 'vertical'] as const) assert.equal(canContainSubtree(n, layout), false);
  for (const patch of [{ width: 'hug' }, { height: 'fill' }, { clip: false }, { overflow: 'visible' }, { width: Infinity }, { children: n.children!.slice(1) }] as Partial<JavNode>[]) assert.equal(canContainSubtree({ ...n, ...patch }, 'none'), false);
  assert.equal(canContainSubtree({ ...n, layout: 'horizontal' }, 'none'), true, 'flujo interno conserva caja fija');
});
test('efectos, transformaciones y superficies con estado excluyen todo el subárbol', () => {
  for (const patch of [{ type: 'instance', ref: 'c' }, { type: 'group' }, { mask: true }, { rotation: 10 }, { flipX: true }, { blur: 3 }, { backdropBlur: 3 }, { blendMode: 'multiply' }, { overflow: 'scroll-y', type: 'frame' }] as Partial<JavNode>[]) {
    const n = frame();
    n.children![0] = { ...n.children![0]!, ...patch };
    assert.equal(canContainSubtree(n, 'none'), false, JSON.stringify(patch));
  }
});
