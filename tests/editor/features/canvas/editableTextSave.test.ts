import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import { validateDocument } from "../../../../src/core/model/schema.ts";
import { textRunsKey } from "../../../../src/core/model/textRuns.ts";
import { applyOps } from "../../../../src/core/operations/ops.ts";
import { pinCurrent, planTextSave } from "../../../../src/editor/features/canvas/editableTextSave.ts";
import type { JavDocument } from "../../../../src/core/model/types.ts";

const doc = (): JavDocument => {
  const d = blankDocument("Edición");
  d.pages[0]!.children = [
    { id: "t", type: "text", text: "Hola mundo", textRuns: [{ start: 5, end: 10, bold: true }] },
    { id: "card", type: "frame", reusable: true, componentProps: [{ id: "label", name: "Etiqueta", type: "text", default: "Precio" }], children: [{ id: "card-title", type: "text", text: "Precio", bind: { text: "label" } }] },
    { id: "inst", type: "instance", ref: "card" },
  ];
  return validateDocument(d);
};
const T = { text: "Hola mundo", runs: [{ start: 5, end: 10, bold: true }] };

test("sin cambios no se envía nada; con cambios, un único update con la guarda de lo confirmado", () => {
  const d = doc();
  assert.equal(planTextSave(d, "t", T, T), null);
  const plan = planTextSave(d, "t", { text: "Hola mundo", runs: [{ start: 0, end: 4, italic: true }, { start: 5, end: 10, bold: true }] }, T)!;
  assert.equal(plan.ops.length, 1);
  assert.deepEqual(plan.ops[0], { op: "update", id: "t", expectedTextRuns: textRunsKey(T.text, T.runs), props: { text: "Hola mundo", textRuns: [{ start: 0, end: 4, italic: true }, { start: 5, end: 10, bold: true }] } });
  // Se aplica y, si otro actor cambió el texto, el lote entero se rechaza.
  assert.doesNotThrow(() => applyOps(d, plan.ops));
  const other = applyOps(d, [{ op: "update", id: "t", props: { text: "Cambio" } }]).doc;
  assert.throws(() => applyOps(other, plan.ops), /cambió mientras lo editabas/);
});

test("texto vinculado: escribe la propiedad confirmada con guarda; nunca tramos", () => {
  const d = doc();
  const saved = { text: "Precio", runs: undefined };
  const plan = planTextSave(d, "inst/card-title", { text: "Precio final", runs: undefined }, saved)!;
  assert.equal(plan.intent, "Cambiar propiedad");
  assert.deepEqual(plan.ops[0], { op: "update", id: "inst/card-title", expectedTextRuns: textRunsKey("Precio", undefined), props: {} });
  assert.deepEqual(plan.ops.slice(1), [{ op: "setInstance", id: "inst", props: { label: "Precio final" } }]);
  const r = applyOps(d, plan.ops).doc;
  assert.deepEqual(r.pages[0]!.children[2]!.propValues, { label: "Precio final" });
  assert.equal(r.pages[0]!.children[2]!.overrides, undefined);
  // Con la propiedad cambiada por otro actor, la guarda rechaza el lote entero.
  const moved = applyOps(d, [{ op: "setInstance", id: "inst", props: { label: "Otro" } }]).doc;
  assert.throws(() => applyOps(moved, plan.ops), /cambió mientras lo editabas/);
});

test("el destino fijado deja de valer al cambiar documento, página, capa en edición o generación", () => {
  const pin = { docId: "a", pageId: "p", id: "t", generation: 7 };
  const state = { docId: "a", pageId: "p", editingText: "t" };
  assert.equal(pinCurrent(pin, 7, state), true);
  assert.equal(pinCurrent(pin, 0, state), false);
  assert.equal(pinCurrent(pin, 8, state), false);
  assert.equal(pinCurrent(pin, 7, { ...state, docId: "b" }), false);
  assert.equal(pinCurrent(pin, 7, { ...state, pageId: "q" }), false);
  assert.equal(pinCurrent(pin, 7, { ...state, editingText: "otra" }), false);
});
