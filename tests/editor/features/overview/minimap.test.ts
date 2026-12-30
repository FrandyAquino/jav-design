import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contentBounds, mapBounds, mapPoint, mapTransform } from '../../../../src/editor/features/overview/minimap.ts';

test('la proyección de la textura invierte el clic incluso con raíces puntuales y cámara exterior', () => {
  for (const extent of [{ x: -75, y: -10, w: 0, h: 0 }, { x: -700, y: 120, w: 5180, h: 54980 }]) {
    for (const viewport of [{ x: 0, y: 0, w: 778, h: 832 }, { x: -75000, y: 80000, w: 15560, h: 16640 }]) {
      const bounds = mapBounds([extent], viewport);
      const [, x, y, sx, sy] = mapTransform(extent, bounds).match(/^translate\((.+)%, (.+)%\) scale\((.+), (.+)\)$/)!.map(Number);
      assert.ok(sx > 0 && sy > 0);
      for (const t of [0, 0.37, 1]) {
        const hit = mapPoint(bounds, x / 100 + t * sx, y / 100 + t * sy);
        assert.ok(Math.abs(hit.x - extent.x - t * (extent.w + 1)) < 1e-8);
        assert.ok(Math.abs(hit.y - extent.y - t * (extent.h + 1)) < 1e-8);
      }
    }
  }
});
test('minimapa contiene raíces negativas y viewport; el clic invierte coordenadas', () => {
  const bounds = mapBounds([{ x: -200, y: 100, w: 300, h: 200 }], { x: 0, y: 0, w: 500, h: 400 });
  assert.ok(bounds.x <= -200 && bounds.x + bounds.w >= 500);
  const point = mapPoint(bounds, 0.5, 0.5);
  assert.equal(point.x, bounds.x + bounds.w / 2);
  assert.equal(point.y, bounds.y + bounds.h / 2);
});

test('extensión precalculada conserva exactamente encuadre y clic con miles de frames', () => {
  const boxes = Array.from({ length: 10000 }, (_, i) => ({ x: i * 11 - 5000, y: i % 71 * 13 - 800, w: 100 + i % 17, h: 80 + i % 19 }));
  const extent = contentBounds(boxes)!;
  for (const viewport of [{ x: 0, y: 0, w: 1440, h: 900 }, { x: -100000, y: 4000, w: 400, h: 300 }, { x: 200000, y: -9000, w: 1000, h: 700 }]) {
    const before = mapBounds(boxes, viewport), after = mapBounds([extent], viewport);
    assert.deepEqual(after, before);
    assert.deepEqual(mapPoint(after, 0.3, 0.8), mapPoint(before, 0.3, 0.8));
  }
  assert.equal(contentBounds([]), null);
});

test('página vacía a 100 %: el marco de la vista ocupa ~156 × 82 px a (12, 8) en el mapa de 180 × 95 (Pen ha4WG)', () => {
  const view = { x: 0, y: 0, w: 1416, h: 832 };
  const b = mapBounds([], view);
  const px = (v: number, from: number, span: number, size: number) => Math.round(((v - from) / span) * size);
  // El Pen deja 8 px arriba y 5 abajo; el margen simétrico queda a ±1 px de esas cifras.
  const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) <= 1, `${actual} ≉ ${expected}`);
  near(px(view.x, b.x, b.w, 180), 12);
  near(px(view.y, b.y, b.h, 95), 8);
  near(px(view.w, 0, b.w, 180), 156);
  near(px(view.h, 0, b.h, 95), 82);
});
