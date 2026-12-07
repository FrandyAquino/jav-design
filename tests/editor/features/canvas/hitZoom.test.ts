import assert from "node:assert/strict";
import { test } from "node:test";
import { hitZoomStep } from "../../../../src/editor/features/canvas/hitZoom.ts";

test("hitZoomStep: escalón por debajo o igual, nunca por encima del zoom", () => {
  for (const steps of [1, 2, 4]) {
    const step = 2 ** (1 / steps);
    for (let i = 0; i <= 4000; i++) {
      // De 0,01 a 64 en escala logarítmica, con zooms irregulares entre medias.
      const zoom = 0.01 * 6400 ** (i / 4000) * (1 + ((i * 7919) % 13) * 1e-4);
      const q = hitZoomStep(zoom, steps);
      assert.ok(q <= zoom, `${steps}: ${q} > ${zoom}`);
      assert.ok(zoom < q * step * (1 + 1e-12), `${steps}: ${zoom} ≥ ${q} × ${step}`);
    }
  }
});

test("hitZoomStep: los escalones exactos se conservan y el trazo queda entre 8 px y 8 px × escalón", () => {
  for (const zoom of [0.0625, 0.125, 0.25, 0.5, 1, 2, 4, Math.SQRT2, Math.SQRT1_2, 2 ** -4.5]) {
    assert.equal(hitZoomStep(zoom, 2), zoom);
  }
  for (const zoom of [0.052, 0.07, 0.1, 0.32, 0.9, 1.3, 3.7]) {
    const screen = (8 / hitZoomStep(zoom, 2)) * zoom;
    assert.ok(screen >= 8 && screen < 8 * Math.SQRT2, `zoom ${zoom}: ${screen} px`);
  }
});

test("hitZoomStep: un gesto de zoom continuo solo cruza unos pocos escalones", () => {
  // Rueda del arnés: 30 pasos de exp(0,06) desde el encaje (≈ 0,052).
  let zoom = 0.052;
  const seen = new Set<number>();
  for (let i = 0; i < 30; i++) { zoom *= Math.exp(0.06); seen.add(hitZoomStep(zoom, 2)); }
  assert.ok(seen.size <= 7, `${seen.size} escalones`);
});
