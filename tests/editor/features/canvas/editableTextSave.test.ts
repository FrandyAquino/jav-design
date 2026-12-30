import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import { validateDocument } from "../../../../src/core/model/schema.ts";
import { textRunsKey } from "../../../../src/core/model/textRuns.ts";
import { applyOps } from "../../../../src/core/operations/ops.ts";
import { editKind, pinCurrent, planTextSave, TextEditHistory, HISTORY_MAX } from "../../../../src/editor/features/canvas/editableTextSave.ts";
import { findResolved } from "../../../../src/core/render/resolve.ts";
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
  assert.deepEqual(plan.expected, { text: "Hola mundo", runs: [{ start: 0, end: 4, italic: true }, { start: 5, end: 10, bold: true }] });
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

const richComp = (): JavDocument => {
  const d = blankDocument("Override");
  d.pages[0]!.children = [
    { id: "c", type: "frame", reusable: true, children: [{ id: "c-t", type: "text", text: "ab", textRuns: [{ start: 0, end: 1, bold: true }] }] },
    { id: "i", type: "instance", ref: "c", overrides: { "c-t": { text: "xb" } } },
  ];
  return validateDocument(d);
};
const resolved = (d: JavDocument, id: string) => { const n = findResolved(d, id)!; return { text: n.text ?? "", runs: n.textRuns?.length ? n.textRuns : undefined }; };

test("override de solo texto: lo confirmado es lo que resuelve el servidor y la siguiente guarda no falla", () => {
  let d = richComp();
  // «xb» sin marcas (remapeado del componente); se vuelve a «ab» sin formato: debe quedar sin formato.
  const saved0 = resolved(d, "i/c-t");
  assert.deepEqual(saved0, { text: "xb", runs: undefined });
  const p1 = planTextSave(d, "i/c-t", { text: "ab", runs: undefined }, saved0)!;
  assert.deepEqual(p1.ops[0], { op: "update", id: "i/c-t", expectedTextRuns: textRunsKey("xb", undefined), props: { text: "ab", textRuns: [] } });
  d = applyOps(d, p1.ops).doc;
  assert.deepEqual(resolved(d, "i/c-t"), p1.expected);
  assert.deepEqual(p1.expected, { text: "ab", runs: undefined });
  // La siguiente edición parte de lo confirmado: la guarda coincide.
  const p2 = planTextSave(d, "i/c-t", { text: "abc", runs: undefined }, p1.expected)!;
  assert.doesNotThrow(() => applyOps(d, p2.ops));
});

test("propiedad vinculada con override con formato: lo confirmado es el texto del componente remapeado", () => {
  const d0 = blankDocument("Vinculado");
  d0.pages[0]!.children = [
    { id: "c", type: "frame", reusable: true, componentProps: [{ id: "label", name: "Etiqueta", type: "text", default: "Oferta" }], children: [{ id: "c-t", type: "text", text: "Oferta", bind: { text: "label" } }] },
    { id: "i", type: "instance", ref: "c" },
  ];
  let d = applyOps(validateDocument(d0), [{ op: "update", id: "i/c-t", props: { text: "Oferta", textRuns: [{ start: 0, end: 6, bold: true }] } }]).doc;
  const saved0 = resolved(d, "i/c-t");
  assert.deepEqual(saved0.runs, [{ start: 0, end: 6, bold: true }]);
  const plan = planTextSave(d, "i/c-t", { text: "Oferta!", runs: [{ start: 0, end: 7, bold: true }] }, saved0)!;
  d = applyOps(d, plan.ops).doc;
  // setInstance quita el override con formato: queda la propiedad, sin marcas (el componente no tiene).
  assert.deepEqual(resolved(d, "i/c-t"), plan.expected);
  assert.deepEqual(plan.expected, { text: "Oferta!", runs: undefined });
  const next = planTextSave(d, "i/c-t", { text: "Oferta!!", runs: undefined }, plan.expected)!;
  assert.doesNotThrow(() => applyOps(d, next.ops));
});

test("historial local: escribir seguido es un paso; formato, pegado e IME abren pasos; rehacer y tope", () => {
  const h = new TextEditHistory();
  const e = (text: string) => ({ text, runs: undefined, sel: [text.length, text.length] as [number, number] });
  h.record(e("abc"), "type", 0);
  h.record(e("abcX"), "type", 100);
  h.record(e("abcXY"), "format", 200);
  assert.deepEqual(h.undo(e("abcXY*"))?.text, "abcXY");
  assert.deepEqual(h.undo(e("abcXY"))?.text, "abc");
  assert.equal(h.undo(e("abc")), null);
  assert.deepEqual(h.redo(e("abc"))?.text, "abcXY");
  assert.deepEqual(h.redo(e("abcXY"))?.text, "abcXY*");
  // Un cambio nuevo borra lo rehacible; escribir tras más de 1 s abre otro paso.
  h.record(e("1"), "type", 5000);
  assert.equal(h.redo(e("2")), null);
  const big = new TextEditHistory();
  for (let i = 0; i < HISTORY_MAX + 50; i++) big.record(e(String(i)), "format", i);
  let n = 0;
  while (big.undo(e("x"))) n++;
  assert.equal(n, HISTORY_MAX);
  assert.equal(editKind("insertText"), "type");
  assert.equal(editKind("deleteContentBackward"), "delete");
  assert.equal(editKind("insertFromPaste"), "paste");
  assert.equal(editKind("insertCompositionText"), "ime");
});
