import assert from "node:assert/strict";
import { test } from "node:test";
import { compareFramePixels, DESIGN_THRESHOLDS, type RgbaImage } from "../../../src/core/handoff/pixelDiff.ts";

function frame() {
  const image: RgbaImage = { width: 240, height: 100, data: new Uint8Array(240 * 100 * 4).fill(255) };
  // Un patrón pequeño para que incluso la inversión completa conserve una puntuación global alta.
  for (let y = 10; y < 14; y++) for (let x = 20; x < 24; x++) {
    if ((x + y) % 2) image.data.set([0, 0, 0, 255], (y * image.width + x) * 4);
  }
  return { image, regions: [{ name: "botón", box: { x: 10, y: 5, width: 2, height: 2 }, text: "Añadir" }] };
}

test("el control idéntico es estable y la tolerancia inclusiva es de 16 por canal", () => {
  for (const delta of [0, 0, 16, 17]) {
    const actual = frame();
    actual.image.data[0] -= delta;
    const result = compareFramePixels(frame(), actual, 2);
    assert.equal(result.failed, delta > 16);
    assert.equal(result.different, delta > 16 ? 1 : 0);
    assert.equal(result.regions[0].score, 100);
  }
});

test("un icono ausente y el patrón invertido fallan por región aunque se supere el mínimo global", () => {
  for (const defect of ["ausente", "invertido"]) {
    const actual = frame();
    for (let y = 10; y < 14; y++) for (let x = 20; x < 24; x++) {
      const index = (y * actual.image.width + x) * 4;
      const channel = defect === "ausente" ? 255 : 255 - actual.image.data[index];
      actual.image.data.fill(channel, index, index + 3);
    }
    const result = compareFramePixels(frame(), actual, 2, { ...DESIGN_THRESHOLDS, minScore: 99 });
    assert.ok(result.score > 99);
    assert.equal(result.failed, true);
    assert.equal(result.regions[0].score, defect === "ausente" ? 50 : 0);
    assert.deepEqual(result.regions[0].box, { x: 20, y: 10, width: 4, height: 4 });
    assert.deepEqual(result.regions[0].referenceBox, actual.regions[0].box);
    assert.equal(result.hotspots[0].different, result.different);
  }
});

test("texto truncado o movimiento de 4 px fallan incluso si no cambió el color de ningún píxel", () => {
  for (const defect of ["texto", "movimiento"]) {
    const actual = frame();
    if (defect === "texto") actual.regions[0].text = "Aña…";
    else actual.regions[0].box.x += 4;
    const result = compareFramePixels(frame(), actual, 2);
    assert.equal(result.score, 100);
    assert.equal(result.failed, true);
    assert.equal(result.regions[0].textMismatch, defect === "texto");
    assert.equal(result.regions[0].geometryMismatch, defect === "movimiento");
    assert.deepEqual(result.regions[0].actualBox, actual.regions[0].box);
  }
});
