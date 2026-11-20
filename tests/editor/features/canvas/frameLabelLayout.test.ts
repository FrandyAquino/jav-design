import assert from 'node:assert/strict';
import { test } from 'node:test';
import { frameLabelPosition, sameLabelCoordinate } from '../../../../src/editor/features/canvas/frameLabelLayout.ts';

test('etiquetas comparten traslación conservando la posición visible y límites de anchura', () => {
  for (const origin of [{ x: 40, y: 50 }, { x: -999900.125, y: 999999.25 }, { x: 1500, y: -500 }]) {
    for (const r of [{ x: 120, y: 140, w: 200, h: 100 }, { x: -200, y: -10, w: 100, h: 200 }, { x: 790, y: 30, w: 300, h: 40 }]) {
      for (const inset of [4, 34]) {
        const p = frameLabelPosition(r, origin, 800, inset);
        assert.equal(p.x + origin.x, r.x);
        assert.equal(p.y + origin.y, p.clamped ? inset : r.y - 20);
        assert.equal(p.maxWidth, Math.max(0, Math.min(Math.max(r.w, 60), 320, 800 - r.x)));
      }
    }
  }
});

test('pan puro mantiene coordenadas locales; clamp y borde derecho siguen el viewport', () => {
  const before = frameLabelPosition({ x: 120, y: 200, w: 200, h: 100 }, { x: 40, y: 50 }, 800, 4);
  const after = frameLabelPosition({ x: 108, y: 194, w: 200, h: 100 }, { x: 28, y: 44 }, 800, 4);
  assert.deepEqual(after, before);
  assert.equal(frameLabelPosition({ x: 795, y: -40, w: 200, h: 200 }, { x: 0, y: 0 }, 800, 4).maxWidth, 5);
  assert.equal(frameLabelPosition({ x: 0, y: -40, w: 200, h: 200 }, { x: 0, y: 60 }, 800, 34).y, -26);
  assert.ok(sameLabelCoordinate(10, 10.0005));
  assert.ok(!sameLabelCoordinate(10, 10.002));
});
