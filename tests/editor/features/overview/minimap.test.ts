import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mapBounds, mapPoint } from '../../../../src/editor/features/overview/minimap.ts';
test('minimapa contiene raíces negativas y viewport; el clic invierte coordenadas', () => {
  const bounds = mapBounds([{ x: -200, y: 100, w: 300, h: 200 }], { x: 0, y: 0, w: 500, h: 400 });
  assert.ok(bounds.x <= -200 && bounds.x + bounds.w >= 500);
  const point = mapPoint(bounds, 0.5, 0.5);
  assert.equal(point.x, bounds.x + bounds.w / 2);
  assert.equal(point.y, bounds.y + bounds.h / 2);
});
