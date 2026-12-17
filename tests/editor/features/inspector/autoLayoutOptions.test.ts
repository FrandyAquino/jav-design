import assert from "node:assert/strict";
import { test } from "node:test";
import { JUSTIFY_OPTIONS, alignOptions } from "../../../../src/editor/features/inspector/autoLayoutOptions.ts";

const BASELINE = { value: "baseline", label: "Alinear: línea base" };

test("alignOptions: línea base solo en horizontal", () => {
  assert.deepEqual(alignOptions("horizontal", undefined).at(-1), BASELINE);
  assert.equal(alignOptions("horizontal", undefined).length, 5);
  assert.ok(!alignOptions("vertical", "start").some((o) => o.value === "baseline"));
  assert.deepEqual(
    alignOptions("vertical", undefined).map((o) => o.label),
    ["Alinear: inicio", "Alinear: centro", "Alinear: final", "Alinear: estirar"],
  );
});

test("alignOptions: en vertical aparece si el valor actual ya es baseline", () => {
  assert.deepEqual(alignOptions("vertical", "baseline").at(-1), BASELINE);
});

test("JUSTIFY_OPTIONS: «alrededor» tras «separar»; corto en el disparador solo si no cabe (Pen ha4WG: «Justificar: inicio» entero)", () => {
  assert.deepEqual(
    JUSTIFY_OPTIONS.map((o) => [o.value, o.label, o.short]),
    [
      ["start", "Justificar: inicio", undefined],
      ["center", "Justificar: centro", "Justif.: centro"],
      ["end", "Justificar: final", undefined],
      ["between", "Justificar: separar", "Justif.: separar"],
      ["around", "Justificar: alrededor", "Justif.: alrededor"],
    ],
  );
});
