import assert from "node:assert/strict";
import { test } from "node:test";
import { SELECTION_MARGIN, selectionRegion, selectionScale } from "../../../src/editor/services/screenshot.ts";

test("selectionRegion: caja común de la selección con 16 px de margen", () => {
  assert.equal(SELECTION_MARGIN, 16);
  assert.deepEqual(selectionRegion([{ x: 100, y: 50, w: 200, h: 40 }]), { x: 84, y: 34, w: 232, h: 72 });
  assert.deepEqual(
    selectionRegion([
      { x: 0, y: 0, w: 10, h: 10 },
      { x: 90, y: 40, w: 10, h: 20 },
    ]),
    { x: -16, y: -16, w: 132, h: 92 },
  );
});

test("selectionRegion: ignora cajas vacías o no finitas; sin ninguna, null", () => {
  assert.equal(selectionRegion([]), null);
  assert.equal(selectionRegion([{ x: 0, y: 0, w: 0, h: 10 }]), null);
  assert.deepEqual(selectionRegion([{ x: Number.NaN, y: 0, w: 5, h: 5 }, { x: 0, y: 0, w: 4, h: 4 }], 0), { x: 0, y: 0, w: 4, h: 4 });
});

test("selectionScale: el lado mayor no pasa de 1 600 px", () => {
  assert.equal(selectionScale({ w: 400, h: 300 }, 2), 2);
  assert.equal(selectionScale({ w: 1200, h: 300 }, 2), 1600 / 1200);
  assert.equal(selectionScale({ w: 100, h: 3200 }, 1), 0.5);
});
