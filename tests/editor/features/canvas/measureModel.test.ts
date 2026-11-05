import assert from "node:assert/strict";
import { test } from "node:test";
import { formatMeasure, measureBetween } from "../../../../src/editor/features/canvas/measureModel.ts";

const values = (segs: ReturnType<typeof measureBetween>) => segs.map((s) => s.value);

test("dentro de un contenedor: las cuatro distancias a sus bordes", () => {
  const segs = measureBetween({ x: 20, y: 30, w: 50, h: 40 }, { x: 0, y: 0, w: 100, h: 100 });
  assert.deepEqual(values(segs), [20, 30, 30, 30]);
  assert.deepEqual(segs[0], { x1: 0, y1: 50, x2: 20, y2: 50, value: 20 });
  // Al revés (la selección contiene al objetivo): las mismas distancias.
  assert.deepEqual(values(measureBetween({ x: 0, y: 0, w: 100, h: 100 }, { x: 20, y: 30, w: 50, h: 40 })), [20, 30, 30, 30]);
  // Pegado a un borde: sin segmentos de 0.
  assert.deepEqual(values(measureBetween({ x: 0, y: 0, w: 50, h: 100 }, { x: 0, y: 0, w: 100, h: 100 })), [50]);
});

test("separados: el hueco en el eje libre, a la altura del solape", () => {
  const segs = measureBetween({ x: 0, y: 0, w: 10, h: 40 }, { x: 30, y: 20, w: 10, h: 40 });
  assert.deepEqual(segs, [{ x1: 10, y1: 30, x2: 30, y2: 30, value: 20 }]);
  // En diagonal: los dos huecos.
  assert.deepEqual(values(measureBetween({ x: 0, y: 0, w: 10, h: 10 }, { x: 25, y: 40, w: 10, h: 10 })), [15, 30]);
  // Objetivo a la izquierda y arriba.
  assert.deepEqual(values(measureBetween({ x: 50, y: 50, w: 10, h: 10 }, { x: 0, y: 0, w: 20, h: 20 })), [30, 30]);
});

test("solapados sin contener: diferencias de bordes del mismo lado; distancias del mundo con decimales", () => {
  assert.deepEqual(values(measureBetween({ x: 0, y: 0, w: 50, h: 50 }, { x: 10.5, y: 0, w: 50, h: 60 })), [10.5, 10.5, 10]);
  assert.equal(formatMeasure(10.5), "10,5");
  assert.equal(formatMeasure(12), "12");
});
