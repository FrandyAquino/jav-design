import assert from "node:assert/strict";
import { test } from "node:test";
import { formatScale, parseScale, stepScale } from "../../../../src/editor/features/canvas/scaleInput.ts";

// Campo «Escala» (spec 014 · D7).

test("parseScale acepta porcentajes y factores", () => {
  assert.equal(parseScale("150"), 1.5);
  assert.equal(parseScale("150 %"), 1.5);
  assert.equal(parseScale(" 50% "), 0.5);
  assert.equal(parseScale("1.5x"), 1.5);
  assert.equal(parseScale("1,5x"), 1.5);
  assert.equal(parseScale("12.5"), 0.125);
  assert.equal(parseScale("10000"), 100);
});

test("parseScale rechaza lo inválido", () => {
  for (const t of ["0", "0 %", "-20", "abc", "", "  ", "150 %%", "1e3", "10001"]) assert.equal(parseScale(t), null, t);
});

test("formatScale: entero o con 1 decimal", () => {
  assert.equal(formatScale(1), "100 %");
  assert.equal(formatScale(1.5), "150 %");
  assert.equal(formatScale(1.255), "125.5 %");
  assert.equal(formatScale(0.333333), "33.3 %");
});

test("stepScale: ±1, ±10 y mínimo 1 %", () => {
  assert.equal(stepScale(1, 1), 1.01);
  assert.equal(stepScale(1, -1), 0.99);
  assert.equal(stepScale(1.5, 10), 1.6);
  assert.equal(stepScale(0.05, -10), 0.01);
  assert.equal(stepScale(0.01, -1), 0.01);
});
