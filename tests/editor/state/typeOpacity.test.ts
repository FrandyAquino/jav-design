import assert from "node:assert/strict";
import { test } from "node:test";
import { opacityFromDigit } from "../../../src/editor/state/transformActions.ts";

test("un dígito es decenas y 0 es opaco", () => {
  assert.equal(opacityFromDigit(5, null), 50);
  assert.equal(opacityFromDigit(1, null), 10);
  assert.equal(opacityFromDigit(0, null), 100);
});

test("dos dígitos seguidos forman el número", () => {
  assert.equal(opacityFromDigit(5, 4), 45);
  assert.equal(opacityFromDigit(7, 0), 7);
  assert.equal(opacityFromDigit(0, 0), 0);
  assert.equal(opacityFromDigit(0, 3), 30);
});
