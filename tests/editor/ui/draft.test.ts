import assert from "node:assert/strict";
import { test } from "node:test";
import { commitNumber, draftAfterBlur, parseDecimal } from "../../../src/editor/ui/fieldDraft.ts";

// Un commit rechazado (onCommit → false) devuelve el borrador al valor guardado; si aplica o no dice nada, se queda.

test("draftAfterBlur: rechazado vuelve al guardado; aplicado o sin cambios se queda", () => {
  const calls: string[] = [];
  const reject = (v: string) => (calls.push(v), false);
  assert.equal(draftAfterBlur("", "md", reject), "md");
  assert.equal(draftAfterBlur("sm", "md", reject), "md");
  assert.equal(draftAfterBlur("xl", "md", () => true), "xl");
  assert.equal(draftAfterBlur("xl", "md", () => undefined), "xl");
  assert.equal(draftAfterBlur("md", "md", reject), "md");
  assert.deepEqual(calls, ["", "sm"]);
});

test("parseDecimal: solo números completos, con punto o coma decimal (#16)", () => {
  const valid: [string, number][] = [["1.5", 1.5], ["1,5", 1.5], [" 12 ", 12], ["-3", -3], ["+4", 4], ["-0,25", -0.25], [".5", 0.5], [",5", 0.5], ["5.", 5], ["0", 0]];
  for (const [raw, expected] of valid) assert.equal(parseDecimal(raw), expected, JSON.stringify(raw));
  for (const raw of ["", "  ", "-", "+", ".", ",", "12abc", "abc", "1e", "1e3", "1,5,2", "1.234,5", "1 2", "12px", "--1", "NaN", "Infinity", "0x10", "9".repeat(400)]) {
    assert.equal(parseDecimal(raw), null, JSON.stringify(raw));
  }
});

test("commitNumber: lo que no es un número no toca el documento y el campo vuelve al guardado (#16)", () => {
  const sent: unknown[] = [];
  const blur = (raw: string, value: number | string | undefined) => draftAfterBlur(raw, value === undefined ? "" : String(value), (v) => commitNumber(v, value, (n) => sent.push(n)));
  for (const raw of ["12abc", "1e", "-", "", "   "]) assert.equal(blur(raw, 7), "7", JSON.stringify(raw));
  assert.equal(blur("12abc", undefined), "", "sin valor guardado queda vacío");
  assert.deepEqual(sent, []);

  assert.equal(blur("1,5", 1), "1,5");
  assert.equal(blur("1.5", 1), "1.5");
  assert.equal(blur(" $space.md ", 1), " $space.md ");
  assert.deepEqual(sent, [1.5, 1.5, "$space.md"]);

  // El mismo número escrito de otra forma no crea un paso de deshacer ni deja el borrador a la vista.
  assert.equal(blur("7,0", 7), "7");
  assert.equal(sent.length, 3);
});
