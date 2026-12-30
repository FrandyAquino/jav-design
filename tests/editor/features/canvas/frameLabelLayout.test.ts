import assert from 'node:assert/strict';
import { test } from 'node:test';
import { frameLabelPosition, sameLabelCoordinate, frameLabelPositions } from '../../../../src/editor/features/canvas/frameLabelLayout.ts';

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

test("acciones de la etiqueta: alineadas al borde derecho de un frame ancho; fuera, a su derecha, en uno estrecho", async () => {
  const { FRAME_ACTIONS_W, frameActionsPosition } = await import("../../../../src/editor/features/canvas/frameLabelLayout.ts");
  const wide = frameActionsPosition({ x: 100, y: 200, w: 600, h: 400 }, { x: 0, y: 0 }, 1400, 4);
  assert.equal(wide.x, 700 - FRAME_ACTIONS_W);
  assert.equal(wide.y, 200 - 20 - 3);
  const narrow = frameActionsPosition({ x: 100, y: 200, w: 120, h: 400 }, { x: 0, y: 0 }, 1400, 4);
  assert.equal(narrow.x, 226);
  // Pegado al borde derecho del lienzo no se sale.
  const edge = frameActionsPosition({ x: 900, y: 200, w: 900, h: 400 }, { x: 0, y: 0 }, 1400, 4);
  assert.equal(edge.x, 1400 - 4 - FRAME_ACTIONS_W);
});

test('frameLabelPositions: la etiqueta de un frame estrecho acaba donde empieza la vecina de su fila', () => {
  const at = (x: number, y: number, w: number) => ({ x, y, w, h: 200 });
  const widths = (...rects: ReturnType<typeof at>[]) => frameLabelPositions(rects, { x: 0, y: 0 }, 1000, 0).map((p) => p.maxWidth);
  assert.deepEqual(widths(at(100, 100, 27), at(133, 100, 27), at(400, 100, 27)), [27, 60, 60]);
  assert.deepEqual(widths(at(133, 100, 27), at(100, 100, 27)), [60, 27]);
  assert.deepEqual(widths(at(100, 100, 27), at(133, 300, 27)), [60, 60]);
  // En el mismo sitio, la del frame de encima; en columna, la de arriba o la elegida.
  assert.deepEqual(widths(at(100, 100, 27), at(100, 100, 27)), [0, 60]);
  assert.deepEqual(widths(at(20, 100, 27), at(20, 110, 27), at(20, 120, 27)), [60, 0, 60]);
  const chosen = frameLabelPositions([at(20, 100, 27), at(20, 110, 27)], { x: 0, y: 0 }, 1000, 0, (i) => i === 1);
  assert.deepEqual(chosen.map((p) => p.maxWidth), [0, 60]);
});
