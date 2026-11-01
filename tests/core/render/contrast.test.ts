import assert from "node:assert/strict";
import { test } from "node:test";
import { contrastRatio, relativeLuminance } from "../../../src/core/render/contrast.ts";

test("negro sobre blanco es 21 y un color consigo mismo es 1", () => {
  assert.equal(contrastRatio("#000000", "#FFFFFF"), 21);
  assert.equal(contrastRatio("#FFFFFF", "#000000"), 21);
  assert.equal(contrastRatio("#5B3DF5", "#5b3df5"), 1);
});

test("#RGB equivale a #RRGGBB", () => {
  assert.equal(relativeLuminance("#FFF"), relativeLuminance("#FFFFFF"));
  assert.equal(contrastRatio("#FFF", "#000"), contrastRatio("#FFFFFF", "#000000"));
  assert.equal(relativeLuminance("#000"), 0);
  assert.equal(relativeLuminance("#fff"), 1);
});

test("valores conocidos de WCAG", () => {
  // #767676 sobre blanco es el gris más claro que pasa AA (4.54).
  assert.ok(Math.abs(contrastRatio("#767676", "#FFFFFF") - 4.54) < 0.01);
});

test("rechaza alfa y formatos que no son hex", () => {
  for (const bad of ["#FFFFFF80", "#FFFF", "rgb(0,0,0)", "white", "$style.bg", "FFFFFF", "#GGGGGG", ""]) {
    assert.throws(() => relativeLuminance(bad), /inválido para medir contraste/, bad);
  }
  assert.throws(() => contrastRatio("#000", "#00000080"));
});
