import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CORNER_FIELDS,
  cornersOf,
  independent,
  joinCorners,
  opacityPatch,
  radiusPatch,
  setCorner,
  sharedRadius,
} from "../../../../src/editor/features/inspector/appearanceModel.ts";

test("cornersOf: ausente, número, $variable y tupla", () => {
  assert.deepEqual(cornersOf(undefined), [0, 0, 0, 0]);
  assert.deepEqual(cornersOf(12), [12, 12, 12, 12]);
  assert.deepEqual(cornersOf("$radius.md"), ["$radius.md", "$radius.md", "$radius.md", "$radius.md"]);
  const tuple: [number, number, number, number] = [1, 2, 3, 4];
  const c = cornersOf(tuple);
  assert.deepEqual(c, [1, 2, 3, 4]);
  assert.notEqual(c, tuple, "devuelve una copia");
});

test("independent: solo una tupla con esquinas distintas", () => {
  assert.equal(independent(undefined), false);
  assert.equal(independent(8), false);
  assert.equal(independent([8, 8, 8, 8]), false);
  assert.equal(independent([8, 8, 0, 8]), true);
  assert.equal(independent(["$r", "$r", "$r", 4]), true);
});

test("radiusPatch compacta cuatro iguales a un número (o variable)", () => {
  assert.equal(radiusPatch([8, 8, 8, 8]), 8);
  assert.equal(radiusPatch(["$r", "$r", "$r", "$r"]), "$r");
  assert.deepEqual(radiusPatch([24, 8, 8, 8]), [24, 8, 8, 8]);
});

test("setCorner: cambia una esquina, vacío = 0, y compacta al igualar", () => {
  assert.deepEqual(setCorner(8, 0, 24), [24, 8, 8, 8]);
  assert.deepEqual(setCorner(undefined, 2, 6), [0, 0, 6, 0]);
  assert.deepEqual(setCorner([4, 4, 4, 4], 1, null), [4, 0, 4, 4]);
  assert.equal(setCorner([24, 8, 8, 8], 0, 8), 8);
  assert.deepEqual(setCorner(8, 3, "$radius.lg"), [8, 8, 8, "$radius.lg"]);
});

test("CORNER_FIELDS: orden visual SI SD / II ID sobre la tupla [tl, tr, br, bl]", () => {
  assert.deepEqual(
    CORNER_FIELDS.map((f) => [f.label, f.index]),
    [
      ["SI", 0],
      ["SD", 1],
      ["II", 3],
      ["ID", 2],
    ],
  );
  assert.equal(CORNER_FIELDS[3]!.title, "Esquina inferior derecha");
});

test("joinCorners: apagar las esquinas deja el valor de SI", () => {
  assert.equal(joinCorners([24, 8, 8, 8]), 24);
  assert.equal(joinCorners(12), 12);
  assert.equal(joinCorners(undefined), null);
});

test("sharedRadius: el común o nada si son distintas", () => {
  assert.equal(sharedRadius(undefined), undefined);
  assert.equal(sharedRadius(6), 6);
  assert.equal(sharedRadius([6, 6, 6, 6]), 6);
  assert.equal(sharedRadius([6, 0, 6, 6]), undefined);
});

test("opacityPatch: 100 quita la clave, negativo a 0, sin número no cambia", () => {
  assert.equal(opacityPatch(100), null);
  assert.equal(opacityPatch(140), null);
  assert.equal(opacityPatch(40), 0.4);
  assert.equal(opacityPatch(-5), 0);
  assert.equal(opacityPatch(Number.NaN), undefined);
});
