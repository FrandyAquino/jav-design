import assert from "node:assert/strict";
import { test } from "node:test";
import { createLayerStack } from "../../../src/editor/ui/layerStack.ts";

test("solo la última capa abierta es la de arriba", () => {
  const stack = createLayerStack<string>();
  const popA = stack.push("selector");
  const popB = stack.push("peso");
  assert.equal(stack.isTop("peso"), true);
  assert.equal(stack.isTop("selector"), false);
  popB();
  assert.equal(stack.isTop("selector"), true);
  popA();
  assert.equal(stack.size, 0);
  assert.equal(stack.isTop("selector"), false);
});

test("cerrar una capa de en medio no cambia la de arriba y sacar dos veces no rompe la pila", () => {
  const stack = createLayerStack<object>();
  const a = {};
  const b = {};
  const c = {};
  const popA = stack.push(a);
  stack.push(b);
  const popC = stack.push(c);
  popA();
  popA();
  assert.equal(stack.isTop(c), true);
  assert.equal(stack.size, 2);
  popC();
  assert.equal(stack.isTop(b), true);
});
