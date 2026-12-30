import assert from "node:assert/strict";
import { test } from "node:test";
import { evalNumberExpr } from "../../../src/editor/lib/numberExpr.ts";
import { numberCommit, parseNumValueDraft, stepDraft } from "../../../src/editor/ui/numberDraft.ts";

test("un número completo se lee como siempre, sin redondear: -8 sigue siendo -8", () => {
  assert.equal(evalNumberExpr("-8", 100), -8);
  assert.equal(evalNumberExpr("+8", 100), 8);
  assert.equal(evalNumberExpr(" 1,5 "), 1.5);
  assert.equal(evalNumberExpr("1.234"), 1.234);
  assert.equal(evalNumberExpr(".5"), 0.5);
});

test("operaciones con precedencia, paréntesis y signos", () => {
  assert.equal(evalNumberExpr("120*2"), 240);
  assert.equal(evalNumberExpr("2+3*4"), 14);
  assert.equal(evalNumberExpr("(2+3)*4"), 20);
  assert.equal(evalNumberExpr("-(2+3)"), -5);
  assert.equal(evalNumberExpr("10 - -2"), 12);
  assert.equal(evalNumberExpr("5-3"), 2);
  assert.equal(evalNumberExpr("1,5*2"), 3);
  assert.equal(evalNumberExpr("8×2−1"), 15);
});

test("los resultados calculados se redondean a 2 decimales", () => {
  assert.equal(evalNumberExpr("100/3"), 33.33);
  assert.equal(evalNumberExpr("0.1+0.2"), 0.3);
  assert.equal(evalNumberExpr("2/3*3"), 2);
});

test("relativas al valor actual: *2, /2, +=8, -=8", () => {
  assert.equal(evalNumberExpr("*2", 50), 100);
  assert.equal(evalNumberExpr("/4", 50), 12.5);
  assert.equal(evalNumberExpr("+=8", 50), 58);
  assert.equal(evalNumberExpr("-=8", 50), 42);
  assert.equal(evalNumberExpr("*=2", 50), 100);
  assert.equal(evalNumberExpr("*(1+1)", 50), 100);
  assert.equal(evalNumberExpr("-= 8", 50), 42);
  // Sin valor actual no hay de qué ser relativo.
  for (const raw of ["*2", "/2", "+=8", "-=8", "50%"]) assert.equal(evalNumberExpr(raw), null, raw);
  assert.equal(evalNumberExpr("*2", null), null);
});

test("porcentaje: sobre el valor actual, o literal en campos que ya son un %", () => {
  assert.equal(evalNumberExpr("50%", 80), 40);
  assert.equal(evalNumberExpr("150%", 80), 120);
  assert.equal(evalNumberExpr("50%", 80, { percentField: true }), 50);
  assert.equal(evalNumberExpr("50%", undefined, { percentField: true }), 50);
  assert.equal(evalNumberExpr("5%%", 80), null);
});

test("entradas inválidas son null (el campo vuelve al guardado)", () => {
  const bad = ["", "  ", "abc", "12abc", "1/0", "/0", "2**3", "(2+3", "2+3)", "()", "12 24", "1e3", "1.000,5", "2+", "*", "+=", "$x", "alert(1)", "1;2", "0x10", "-", "--", "1,2,3", "9".repeat(80)];
  for (const raw of bad) assert.equal(evalNumberExpr(raw, 10), null, JSON.stringify(raw));
  // Paréntesis anidados sin fin: tope de profundidad, no desbordar la pila.
  assert.equal(evalNumberExpr(`${"(".repeat(40)}1${")".repeat(40)}`), null);
  assert.equal(evalNumberExpr(`${"(".repeat(10)}1${")".repeat(10)}`), 1);
});

test("numberCommit: aritmética sobre el valor guardado y $variable conservada", () => {
  assert.equal(numberCommit("*2", "50", false), 100);
  assert.equal(numberCommit("120*2", "50", false), 240);
  assert.equal(numberCommit("+=8", "50", false), 58);
  assert.equal(numberCommit("$gap", "50", false), "$gap");
  assert.equal(numberCommit("50%", "80", false), 40);
  assert.equal(numberCommit("50%", "80", false, { percentField: true }), 50);
  // Sin cambio, texto inválido o vacío no clearable: se rechaza como hoy.
  assert.equal(numberCommit("*1", "50", false), undefined);
  assert.equal(numberCommit("abc", "50", false), undefined);
  assert.equal(numberCommit("", "50", false), undefined);
  assert.equal(numberCommit("", "50", true), null);
  // Guardado vacío o variable: no hay valor actual.
  assert.equal(numberCommit("*2", "", false), undefined);
  assert.equal(numberCommit("*2", "$x", false), undefined);
});

test("parseNumValueDraft usa el valor actual", () => {
  assert.equal(parseNumValueDraft("+=4", 8), 12);
  assert.equal(parseNumValueDraft("$a"), "$a");
});

test("stepDraft: ↑/↓ y Mayús siguen funcionando, también sobre una operación sin confirmar", () => {
  assert.equal(stepDraft("10", "10", undefined, "ArrowUp", {}), "11");
  assert.equal(stepDraft("10", "10", undefined, "ArrowUp", { shift: true }), "20");
  assert.equal(stepDraft("10", "10", undefined, "ArrowDown", { alt: true }), "9.9");
  assert.equal(stepDraft("120*2", "10", undefined, "ArrowUp", {}), "241");
  assert.equal(stepDraft("*2", "10", undefined, "ArrowUp", { shift: true }), "30");
  assert.equal(stepDraft("$v", "10", undefined, "ArrowUp", {}), null);
  assert.equal(stepDraft("abc", "10", undefined, "ArrowUp", {}), null);
});
