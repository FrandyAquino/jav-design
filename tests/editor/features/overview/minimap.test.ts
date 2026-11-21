import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contentBounds, mapBounds, mapPoint } from '../../../../src/editor/features/overview/minimap.ts';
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
