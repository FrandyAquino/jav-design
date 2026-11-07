import assert from "node:assert/strict";
import { test } from "node:test";
import { bisectLayer, budgetOverride, LAYER_ELEMENT_BUDGET, planLayers, SINGLE_PASS_MAX, splitWindow, type LayerItem } from "../../../src/editor/services/captureLayers.ts";

const item = (weight: number, extra: Partial<LayerItem> = {}): LayerItem => ({ weight, readsBackdrop: false, paintsAbove: false, ...extra });

/** Los tramos cubren 0…n en orden, sin huecos ni solapes. */
function assertCovers(plan: [number, number][], n: number) {
  let next = 0;
  for (const [a, b] of plan) {
    assert.equal(a, next);
    assert.ok(b > a);
    next = b;
  }
  assert.equal(next, n);
}

test("planLayers: por debajo del tope, un solo tramo (lo de siempre)", () => {
  assert.deepEqual(planLayers([]), []);
  assert.deepEqual(planLayers([item(10), item(20)], 100), [[0, 2]]);
  assert.deepEqual(planLayers([item(LAYER_ELEMENT_BUDGET)]), [[0, 1]]);
  // Hasta SINGLE_PASS_MAX (una página de 10k nodos), una pasada como antes aunque pase del tope de tramo.
  const tenK = Array.from({ length: 1300 }, () => item(11));
  assert.ok(1300 * 11 <= SINGLE_PASS_MAX);
  assert.deepEqual(planLayers(tenK), [[0, 1300]]);
  assert.ok(planLayers([...tenK, ...tenK]).length > 1);
});

test("planLayers: tramos consecutivos con el tope; una raíz enorme va sola", () => {
  const plan = planLayers([item(40), item(40), item(40), item(500), item(10)], 100, 100);
  assert.deepEqual(plan, [[0, 2], [2, 3], [3, 4], [4, 5]]);
  const many = Array.from({ length: 5001 }, () => item(11));
  const big = planLayers(many);
  assertCovers(big, many.length);
  assert.ok(big.length >= 7 && big.length <= 8, `tramos: ${big.length}`);
  for (const [a, b] of big) assert.ok((b - a) * 11 <= LAYER_ELEMENT_BUDGET);
});

test("planLayers: una raíz que lee lo de debajo arrastra al primer tramo todo lo anterior", () => {
  const items = [item(50), item(50), item(50, { readsBackdrop: true }), item(50), item(50)];
  assert.deepEqual(splitWindow(items), { lo: 3, hi: 4 });
  assert.deepEqual(planLayers(items, 60, 60), [[0, 3], [3, 4], [4, 5]]);
  // La última lee lo de debajo: todo en un tramo, aunque pase del tope.
  assert.deepEqual(planLayers([item(50), item(50), item(50, { readsBackdrop: true })], 60, 60), [[0, 3]]);
});

test("planLayers: una raíz que pinta encima de las siguientes las mantiene en su tramo", () => {
  const items = [item(50), item(50), item(50, { paintsAbove: true }), item(50), item(50)];
  assert.deepEqual(splitWindow(items), { lo: 1, hi: 2 });
  assert.deepEqual(planLayers(items, 60, 60), [[0, 1], [1, 2], [2, 5]]);
  // Ventana vacía (lee debajo después de pintar encima): un solo tramo.
  assert.deepEqual(planLayers([item(50, { paintsAbove: true }), item(50), item(50, { readsBackdrop: true })], 60, 60), [[0, 3]]);
});

test("bisectLayer: parte por la mitad dentro de las fronteras permitidas", () => {
  assert.deepEqual(bisectLayer([0, 10], { lo: 1, hi: 9 }), [[0, 5], [5, 10]]);
  assert.deepEqual(bisectLayer([0, 10], { lo: 7, hi: 9 }), [[0, 7], [7, 10]]);
  assert.deepEqual(bisectLayer([4, 10], { lo: 1, hi: 5 }), [[4, 5], [5, 10]]);
  assert.equal(bisectLayer([3, 4], { lo: 1, hi: 9 }), null);
  assert.equal(bisectLayer([0, 10], { lo: 10, hi: 9 }), null);
  assert.equal(bisectLayer([0, 3], { lo: 3, hi: 2 }), null);
});

test("budgetOverride: solo baja el tope con un entero válido", () => {
  assert.equal(budgetOverride(null), LAYER_ELEMENT_BUDGET);
  assert.equal(budgetOverride("50"), 50);
  assert.equal(budgetOverride("0"), LAYER_ELEMENT_BUDGET);
  assert.equal(budgetOverride("1e9"), LAYER_ELEMENT_BUDGET);
  assert.equal(budgetOverride("12.5"), LAYER_ELEMENT_BUDGET);
  assert.equal(budgetOverride("abc"), LAYER_ELEMENT_BUDGET);
});
