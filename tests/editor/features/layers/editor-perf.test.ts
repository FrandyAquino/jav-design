import assert from "node:assert/strict";
import { test } from "node:test";
import { neighborFocus, tabbableRowId } from "../../../../src/editor/features/layers/layerTreeModel.ts";

test("selección de otra página: Tab mantiene orden visible sin búsquedas cruzadas", () => {
  const visible = Array.from({ length: 20_000 }, (_, i) => `node-${i}`);
  const selected = Array.from({ length: 1000 }, (_, i) => `other-${i}`);
  assert.equal(tabbableRowId(visible, null, selected), "node-0");
  assert.equal(tabbableRowId(visible, null, ["node-19000", "node-20"]), "node-20");
  assert.equal(tabbableRowId(visible, "node-40", ["node-20"]), "node-40");
});

test("retirar muchas filas conserva siguiente, anterior y ausencia de foco", () => {
  const previous = Array.from({ length: 20_000 }, (_, i) => `node-${i}`);
  assert.equal(neighborFocus(previous, ["node-3", "node-19999"], "node-4"), "node-19999");
  assert.equal(neighborFocus(previous, ["node-3", "node-2"], "node-4"), "node-3");
  assert.equal(neighborFocus(previous, ["other"], "node-0"), null);
  assert.equal(neighborFocus(previous, ["node-0"], "gone"), null);
});
