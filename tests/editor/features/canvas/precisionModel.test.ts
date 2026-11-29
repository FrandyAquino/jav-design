import assert from "node:assert/strict";
import { test } from "node:test";
import { distances, rulerStep, snapSpacing, zoomArea, zoomAt } from "../../../../src/editor/features/canvas/precisionModel.ts";
import { snapMove, snapTargetsFrom } from "../../../../src/editor/features/canvas/snap.ts";

test("zoom mantiene anclaje, encuadra y limita sin tocar documentos", () => {
  const camera = { x: 40, y: -20, zoom: 0.5 }, point = { x: 250, y: 180 };
  const next = zoomAt(camera, point, 2);
  assert.equal((point.x - next.x) / next.zoom, (point.x - camera.x) / camera.zoom);
  assert.equal((point.y - next.y) / next.zoom, (point.y - camera.y) / camera.zoom);
  assert.deepEqual(zoomAt(next, point, 0.5), camera);
  assert.equal(zoomAt(camera, point, 1000).zoom, 8);
  assert.equal(zoomAt(camera, point, 0.0001).zoom, 0.05);
  const fit = zoomArea({ x: 0, y: 0, zoom: 1 }, { x: 100, y: 100, w: 200, h: 100 }, { w: 800, h: 400 });
  assert.deepEqual(fit, { zoom: 4, x: -400, y: -400 });
});
test("reglas mantienen marcas legibles y medidas usan cajas visuales", () => {
  for (const zoom of [0.05, 0.25, 1, 3, 8]) assert.ok(rulerStep(zoom) * zoom >= 60);
  const d = distances({ x: 10, y: 20, w: 30, h: 40 }, { x: 100, y: 100, w: 80, h: 80 });
  assert.deepEqual(d.map((x) => x.value), [60, 40]);
  assert.equal(distances({ x: 10, y: 20, w: 30, h: 40 }, { x: 0, y: 0, w: 100, h: 100 }).length, 4);
});
test("espaciado: tolerancia de pantalla, prioridades y resultado estable", () => {
  const a = { x: 0, y: 0, w: 100, h: 100 }, b = { ...a, x: 120 }, moving = { ...a, x: 400 };
  for (const zoom of [0.25, 1, 4]) {
    const delta = -160 + 3 / zoom;
    const result = snapSpacing(moving, [a, b], delta, 0, 6 / zoom, { x: false, y: true });
    assert.equal(result.dx, -160);
    assert.deepEqual(result.gaps.map((g) => g.value), [20, 20]);
    assert.deepEqual(result, snapSpacing(moving, [a, b], delta, 0, 6 / zoom, { x: false, y: true }));
    assert.equal(snapSpacing(moving, [a, b], delta, 0, 6 / zoom, { x: true, y: true }).dx, delta);
    assert.equal(snapSpacing(moving, [a, b], -160 + 7 / zoom, 0, 6 / zoom, { x: false, y: true }).gaps.length, 0);
  }
  const between = snapSpacing(a, [{ ...a, x: -120 }, { ...a, x: 120 }], 2, 0, 6, { x: false, y: true });
  assert.equal(between.dx, 0);
});
test("mover sin ajuste de píxeles conserva fracciones", () => {
  const box = { x: 0, y: 0, w: 10, h: 10 };
  assert.equal(snapMove(box, 0.25, 0.75, snapTargetsFrom([]), 6, false).dx, 0.25);
});
