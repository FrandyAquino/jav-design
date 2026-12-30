import { test } from "node:test";
import assert from "node:assert/strict";
import { fitPrototypeFrame } from "../../../../src/editor/features/prototype/prototypeFit.ts";

const stage = { width: 1280, height: 757.4375 };

test("un frame grande cabe entero en el escenario", () => {
  const fit = fitPrototypeFrame({ width: 1440, height: 900 }, stage);
  assert.ok(fit.width <= stage.width + 1e-9 && fit.height <= stage.height + 1e-9);
  assert.equal(fit.scale, stage.height / 900);
});

test("igual o pequeño no se amplía", () => {
  assert.deepEqual(fitPrototypeFrame({ width: 1280, height: 757.4375 }, stage), { scale: 1, width: 1280, height: 757.4375 });
  assert.deepEqual(fitPrototypeFrame({ width: 320, height: 200 }, stage), { scale: 1, width: 320, height: 200 });
});

test("tamaños degenerados no producen NaN", () => {
  const fit = fitPrototypeFrame({ width: 0, height: 0 }, { width: 0, height: 0 });
  assert.ok(Number.isFinite(fit.scale) && fit.scale >= 0);
});
