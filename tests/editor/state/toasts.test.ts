import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { dismissToast, MAX_TOASTS, pushToast, toastInGroup, useToasts, type Toast } from "../../../src/editor/state/toasts.ts";

const base = (message: string, extra: Partial<Toast> = {}): Omit<Toast, "id"> => ({ message, tone: "info", actions: [], duration: 6000, ...extra });
const messages = () => useToasts.getState().toasts.map((t) => t.message);

beforeEach(() => {
  for (const t of useToasts.getState().toasts) dismissToast(t.id);
});

test("avisos: se apilan en orden de llegada y devuelven su id", () => {
  const a = pushToast(base("A"));
  const b = pushToast(base("B"));
  assert.notEqual(a, b);
  assert.deepEqual(messages(), ["A", "B"]);
});

test("avisos: el mismo grupo sustituye al anterior y llama a su onClose", () => {
  let closed = 0;
  pushToast(base("Otro"));
  pushToast(base("¿Borrar 3 pantallas?", { tone: "confirm", group: "delete", onClose: () => closed++ }));
  pushToast(base("Borraste 3 pantallas", { group: "delete" }));
  assert.deepEqual(messages(), ["Otro", "Borraste 3 pantallas"]);
  assert.equal(closed, 1);
  assert.equal(toastInGroup("delete")?.message, "Borraste 3 pantallas");
});

test("avisos: el mismo id sustituye", () => {
  pushToast(base("Uno", { id: "fijo" }));
  pushToast(base("Dos", { id: "fijo" }));
  assert.deepEqual(messages(), ["Dos"]);
});

test("avisos: máximo 3; sale el más antiguo con su onClose", () => {
  const closed: string[] = [];
  for (const m of ["1", "2", "3", "4"]) pushToast(base(m, { onClose: () => closed.push(m) }));
  assert.equal(MAX_TOASTS, 3);
  assert.deepEqual(messages(), ["2", "3", "4"]);
  assert.deepEqual(closed, ["1"]);
});

test("avisos: dismissToast cierra una sola vez y llama a onClose", () => {
  let closed = 0;
  const id = pushToast(base("A", { onClose: () => closed++ }));
  dismissToast(id);
  dismissToast(id);
  assert.deepEqual(messages(), []);
  assert.equal(closed, 1);
});

test("avisos: un onClose que falla no rompe la pila", () => {
  const original = console.error;
  console.error = () => {};
  try {
    const id = pushToast(base("A", { onClose: () => { throw new Error("x"); } }));
    dismissToast(id);
    pushToast(base("B"));
    assert.deepEqual(messages(), ["B"]);
  } finally {
    console.error = original;
  }
});
