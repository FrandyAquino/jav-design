import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_ZOOM, MIN_ZOOM, ZOOM_TOOL_FACTOR, clampZoom, isZoomDrag, pixelGridVisible, pixelRound, zoomAt, zoomToRect, zoomToolClick,
} from "../../../../src/editor/features/canvas/cameraModel.ts";

const worldAt = (c: { x: number; y: number; zoom: number }, p: { x: number; y: number }) => ({ x: (p.x - c.x) / c.zoom, y: (p.y - c.y) / c.zoom });
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`);

test("zoomAt deja fijo el punto bajo el cursor", () => {
  const c = { x: 80, y: 40, zoom: 0.6 };
  const at = { x: 300, y: 200 };
  const before = worldAt(c, at);
  const next = zoomAt(c, at, 2);
  close(next.zoom, 1.2);
  const after = worldAt(next, at);
  close(after.x, before.x);
  close(after.y, before.y);
});

test("clic de Zoom: ×2 y Alt ÷2, con límites y sin moverse en el tope", () => {
  const c = { x: 0, y: 0, zoom: 1 };
  assert.equal(zoomToolClick(c, { x: 0, y: 0 }, false).zoom, ZOOM_TOOL_FACTOR);
  assert.equal(zoomToolClick(c, { x: 0, y: 0 }, true).zoom, 1 / ZOOM_TOOL_FACTOR);
  const top = { x: 10, y: 20, zoom: MAX_ZOOM };
  assert.deepEqual(zoomToolClick(top, { x: 400, y: 300 }, false), top);
  assert.equal(zoomToolClick({ x: 0, y: 0, zoom: MIN_ZOOM }, { x: 0, y: 0 }, true).zoom, MIN_ZOOM);
  assert.equal(clampZoom(100), MAX_ZOOM);
});

test("zoomToRect encuadra y centra el recuadro, con límites", () => {
  const c = { x: 0, y: 0, zoom: 1 };
  const view = { w: 1000, h: 800 };
  // Recuadro de 100 × 100 en pantalla desde (100, 100): mundo (100..200).
  const next = zoomToRect(c, { x: 100, y: 100, w: 100, h: 100 }, view);
  close(next.zoom, 8);
  const center = worldAt(next, { x: 500, y: 400 });
  close(center.x, 150);
  close(center.y, 150);
  // Más ancho que alto: manda el eje que no cabe; recuadro arrastrado al revés (w, h negativos) también vale.
  const wide = zoomToRect({ x: 50, y: 50, zoom: 0.5 }, { x: 600, y: 300, w: -500, h: -100 }, view);
  close(wide.zoom, 1);
  const mid = worldAt(wide, { x: 500, y: 400 });
  close(mid.x, (350 - 50) / 0.5);
  close(mid.y, (250 - 50) / 0.5);
  // Un recuadro enorme no baja del mínimo.
  assert.equal(zoomToRect(c, { x: 0, y: 0, w: 1e7, h: 1e7 }, view).zoom, MIN_ZOOM);
});

test("isZoomDrag: hace falta mover en los dos ejes", () => {
  assert.equal(isZoomDrag({ x: 0, y: 0 }, { x: 3, y: 30 }), false);
  assert.equal(isZoomDrag({ x: 0, y: 0 }, { x: 10, y: 10 }), true);
  assert.equal(isZoomDrag({ x: 10, y: 10 }, { x: 0, y: 0 }), true);
});

test("pixelRound y rejilla de píxeles", () => {
  assert.equal(pixelRound(true)(10.6), 11);
  assert.equal(pixelRound(false)(10.567), 10.57);
  assert.equal(pixelGridVisible(true, 4), true);
  assert.equal(pixelGridVisible(true, 3.9), false);
  assert.equal(pixelGridVisible(false, 8), false);
});
