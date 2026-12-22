import assert from "node:assert/strict";
import { test } from "node:test";
import { numberCommit, parseNumberDraft, parseNumValueDraft, stepDraft, stepNumber } from "../../../src/editor/ui/numberDraft.ts";

// #16: «1,5» se guardaba como 1 y «12abc» como 12 (parseFloat leía el prefijo).
test("parseNumberDraft: número completo con punto o coma decimal; el resto es null", () => {
  assert.equal(parseNumberDraft("1,5"), 1.5);
  assert.equal(parseNumberDraft(" -1.5 "), -1.5);
  for (const bad of ["12abc", "1e", "-", "", "1.000,5", "1,2,3"]) assert.equal(parseNumberDraft(bad), null, bad);
});

test("parseNumValueDraft conserva una $variable", () => {
  assert.equal(parseNumValueDraft(" $gap "), "$gap");
  assert.equal(parseNumValueDraft("12abc"), null);
});

// #17: ↑/↓ ±1, Mayús ±10, Alt ±0,1 sin ruido de coma flotante y sin bajar del mínimo (W/H ≥ 0).
test("stepNumber: pasos por modificador, redondeo y mínimo", () => {
  assert.equal(stepNumber(10, "ArrowUp", {}), 11);
  assert.equal(stepNumber(10, "ArrowDown", { shift: true }), 0);
  assert.equal(stepNumber(0.2, "ArrowUp", { alt: true }), 0.3);
  assert.equal(stepNumber(4, "ArrowDown", { shift: true }, 0), 0);
});

// #16: el vacío o un texto inválido no cambian el documento; solo un campo `clearable` (gap) quita la propiedad.
test("numberCommit: rechaza vacío e inválido salvo vacío en clearable; sin cambios no envía", () => {
  assert.equal(numberCommit("", "8", false), undefined);
  assert.equal(numberCommit("", "8", true), null);
  assert.equal(numberCommit("12abc", "8", true), undefined);
  assert.equal(numberCommit("8,0", "8", false), undefined);
  assert.equal(numberCommit("1,5", "8", false), 1.5);
  assert.equal(numberCommit("$gap", "8", false), "$gap");
});

// #17: ↑/↓ no sustituyen una $variable escrita ni un campo vaciado; un gap sin fijar arranca desde su 0 efectivo.
test("stepDraft: respeta $variable y vacío escritos; arranca del valor efectivo si no hay guardado", () => {
  assert.equal(stepDraft("$heading", "16", undefined, "ArrowUp", {}), null);
  assert.equal(stepDraft("", "16", undefined, "ArrowUp", {}), null);
  assert.equal(stepDraft("", "", "0", "ArrowUp", {}), "1");
  assert.equal(stepDraft("abc", "16", undefined, "ArrowDown", {}), "15");
  assert.equal(stepDraft("16 8", "16 8", "0", "ArrowUp", {}), null);
});
