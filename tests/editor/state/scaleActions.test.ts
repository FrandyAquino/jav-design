import assert from "node:assert/strict";
import { test } from "node:test";
import { scaleMessage } from "../../../src/editor/state/scaleActions.ts";

// Aviso tras escalar (spec 014 · D9).

test("scaleMessage sin variables desvinculadas", () => {
  assert.equal(scaleMessage(1.5, 0), "Escalado al 150 %");
  assert.equal(scaleMessage(0.5, 0), "Escalado al 50 %");
  assert.equal(scaleMessage(1.255, 0), "Escalado al 125.5 %");
});

test("scaleMessage con variables desvinculadas", () => {
  assert.equal(scaleMessage(1.5, 3), "Escalado al 150 % · 3 valores de variables pasan a fijos");
  assert.equal(scaleMessage(1.5, 1), "Escalado al 150 % · 1 valor de variable pasa a fijo");
});
