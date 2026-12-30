import assert from "node:assert/strict";
import { test } from "node:test";
import { propsShape } from "../../../../src/core/model/schema.ts";
import { PATH_TEXT_MAX, PATH_TEXT_START, afterEcho, editedMeanwhile, pathTextKey, pathTextPatch } from "../../../../src/editor/features/drawing/pathTextModel.ts";

test("un cambio devuelve el valor completo y uno igual no envía nada", () => {
  assert.deepEqual(pathTextPatch(PATH_TEXT_START, { size: 32 }), { ...PATH_TEXT_START, size: 32 });
  assert.equal(pathTextPatch(PATH_TEXT_START, { size: PATH_TEXT_START.size }), null);
});

test("el texto pegado se recorta al límite que admite el documento", () => {
  const next = pathTextPatch(PATH_TEXT_START, { text: "a".repeat(PATH_TEXT_MAX + 50) })!;
  assert.equal(next.text.length, PATH_TEXT_MAX);
  assert.ok(propsShape.pathText.safeParse(next).success);
  assert.ok(propsShape.pathText.safeParse(PATH_TEXT_START).success);
});

test("el eco de un envío retira ese y los anteriores; los de después siguen pendientes", () => {
  const a = { ...PATH_TEXT_START, text: "A" }, b = { ...a, size: 25 };
  assert.deepEqual(afterEcho([a, b], pathTextKey(a)), [b]);
  assert.deepEqual(afterEcho([a, b], pathTextKey(b)), []);
  assert.deepEqual(afterEcho([a, b], pathTextKey({ ...a, text: "de otra persona" })), []);
  const { text, ...rest } = a;
  assert.equal(pathTextKey({ ...rest, text }), pathTextKey(a));
});

test("solo hay conflicto si alguien cambió justo lo que se va a escribir", () => {
  const now = { ...PATH_TEXT_START, text: "de otra persona" };
  assert.equal(editedMeanwhile(PATH_TEXT_START, now, { text: "mío" }), true);
  assert.equal(editedMeanwhile(PATH_TEXT_START, now, { size: 30 }), false);
  assert.equal(editedMeanwhile(null, now, { text: "mío" }), false);
});
