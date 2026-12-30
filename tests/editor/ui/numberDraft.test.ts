import assert from "node:assert/strict";
import { test } from "node:test";
import { numberCommit, numberEachCommit, parseNumberDraft, parseNumValueDraft, stepDraft, stepNumber } from "../../../src/editor/ui/numberDraft.ts";

// #16: «1,5» se guardaba como 1 y «12abc» como 12 (parseFloat leía el prefijo).
test("parseNumberDraft: número completo con punto o coma decimal; el resto es null", () => {
  assert.equal(parseNumberDraft("1,5"), 1.5);
  assert.equal(parseNumberDraft(" -1.5 "), -1.5);
  for (const bad of ["12abc", "1e", "-", "", "1.000,5", "1,2,3"]) assert.equal(parseNumberDraft(bad), null, bad);
});

test("parseNumberDraft: formas válidas y texto que no es un número completo", () => {
  const valid: [string, number][] = [["1.5", 1.5], ["1,5", 1.5], [" 12 ", 12], ["-3", -3], ["+4", 4], ["-0,25", -0.25], [".5", 0.5], [",5", 0.5], ["5.", 5], ["0", 0]];
  for (const [raw, expected] of valid) assert.equal(parseNumberDraft(raw), expected, JSON.stringify(raw));
  for (const raw of ["  ", "+", ".", ",", "abc", "1e3", "1.234,5", "1 2", "12px", "--1", "NaN", "Infinity", "0x10", "9".repeat(400)]) {
    assert.equal(parseNumberDraft(raw), null, JSON.stringify(raw));
  }
});

test("parseNumValueDraft conserva una $variable", () => {
  assert.equal(parseNumValueDraft(" $gap "), "$gap");
  assert.equal(parseNumValueDraft("12abc"), null);
});

// #17: ↑/↓ ±1, Mayús ±10, Alt ±0,1 sin ruido de coma flotante y sin bajar del mínimo (W/H ≥ 0).
test("stepNumber: pasos por modificador, redondeo y límites", () => {
  assert.equal(stepNumber(10, "ArrowUp", {}), 11);
  assert.equal(stepNumber(10, "ArrowDown", { shift: true }), 0);
  assert.equal(stepNumber(0.2, "ArrowUp", { alt: true }), 0.3);
  assert.equal(stepNumber(4, "ArrowDown", { shift: true }, 0), 0);
  assert.equal(stepNumber(100, "ArrowUp", {}, 0, 100), 100);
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

// #17: ↑/↓ no sustituyen lo escrito que no es un número ($variable, vaciado, padding «12 24»); un gap sin fijar
// arranca desde su 0 efectivo.
test("stepDraft: solo ajusta un número escrito o un campo sin valor guardado", () => {
  assert.equal(stepDraft("16", "16", undefined, "ArrowUp", {}), "17");
  for (const typed of ["$heading", "", "12 24"]) assert.equal(stepDraft(typed, "8", undefined, "ArrowUp", {}), null, typed);
  assert.equal(stepDraft("", "", "0", "ArrowUp", {}), "1");
});

// Mixto: anchos 100 y 200 y «*2» no hacía nada (sin valor guardado, la relativa no valía).
test("numberEachCommit: una relativa se calcula con el valor de cada capa", () => {
  assert.deepEqual(numberEachCommit("*2", [100, 200]), [200, 400]);
  assert.deepEqual(numberEachCommit("+=8", [100, 200]), [108, 208]);
  assert.deepEqual(numberEachCommit("/2", [100, 5]), [50, 2.5]);
  assert.deepEqual(numberEachCommit("50%", [100, 200]), [50, 100]);
});

test("numberEachCommit: lo que vale igual para todas sigue el camino normal; lo inválido o parcial no envía nada", () => {
  for (const same of ["150", "120*2", "", "  ", "$espacio"]) assert.equal(numberEachCommit(same, [100, 200]), null, same);
  assert.equal(numberEachCommit("*2", [100, undefined]), false, "una capa sin valor: todo o nada");
  assert.equal(numberEachCommit("*abc", [100, 200]), false);
  assert.equal(numberEachCommit("/0", [100, 200]), false);
  // En un campo que ya es porcentaje, «50%» es 50 para todas (camino normal).
  assert.equal(numberEachCommit("50%", [80, 60], { percentField: true }), null);
});

test("«+10» en un campo mixto suma a cada capa; «-10» y «10» valen igual para todas", () => {
  assert.deepEqual(numberEachCommit("+10", [20, 140]), [30, 150]);
  assert.deepEqual(numberEachCommit("+1,5", [1, 2]), [2.5, 3.5]);
  assert.equal(numberEachCommit("-10", [20, 140]), null);
  assert.equal(numberEachCommit("10", [20, 140]), null);
});
