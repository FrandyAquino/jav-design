import assert from "node:assert/strict";
import { test } from "node:test";
import { focusAfterRemove } from "../../../../src/editor/features/inspector/removeFocus.ts";

test("quitar una fila del medio enfoca la siguiente, que pasa a ocupar su índice", () => {
  assert.deepEqual(focusAfterRemove(1, 3), { kind: "row", index: 1 });
  assert.deepEqual(focusAfterRemove(0, 2), { kind: "row", index: 0 });
});

test("quitar la última fila enfoca la anterior", () => {
  assert.deepEqual(focusAfterRemove(2, 3), { kind: "row", index: 1 });
  assert.deepEqual(focusAfterRemove(1, 2), { kind: "row", index: 0 });
});

test("sin filas restantes, el foco va a «Añadir»", () => {
  assert.deepEqual(focusAfterRemove(0, 1), { kind: "add" });
});

test("índices fuera de rango no inventan filas", () => {
  assert.deepEqual(focusAfterRemove(5, 3), { kind: "row", index: 1 });
  assert.deepEqual(focusAfterRemove(-1, 3), { kind: "row", index: 0 });
  assert.deepEqual(focusAfterRemove(0, 0), { kind: "add" });
});
