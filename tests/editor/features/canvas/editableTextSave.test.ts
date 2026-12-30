import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import { validateDocument } from "../../../../src/core/model/schema.ts";
import { textRunsKey } from "../../../../src/core/model/textRuns.ts";
import { applyOps } from "../../../../src/core/operations/ops.ts";
import { acceptedBase, confirmedState, reconcileConfirmed, editKind, pinCurrent, planTextSave, TextEditHistory, HISTORY_MAX, type TextState } from "../../../../src/editor/features/canvas/editableTextSave.ts";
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

/** Lo que hace la edición tras cada confirmación: aplicar y leer el estado resuelto del documento sincronizado. */
const commit = (d: JavDocument, id: string, draft: TextState, saved: TextState) => {
  const plan = planTextSave(d, id, draft, saved);
  if (!plan) return { doc: d, saved };
  const doc = applyOps(d, plan.ops).doc;
  return { doc, saved: confirmedState(doc, id)! };
};

test("override de solo texto sobre un componente con formato: varias ediciones seguidas sin conflicto falso", () => {
  const d0 = blankDocument("Override");
  d0.pages[0]!.children = [
    { id: "c", type: "frame", reusable: true, children: [{ id: "c-t", type: "text", text: "ab", textRuns: [{ start: 0, end: 1, bold: true }] }] },
    { id: "i", type: "instance", ref: "c", overrides: { "c-t": { text: "xb" } } },
  ];
  let d = validateDocument(d0);
  let saved = confirmedState(d, "i/c-t")!;
  assert.deepEqual(saved, { text: "xb", runs: undefined });
  // Volver a «ab» sin formato queda sin formato (tramos explícitos) y la siguiente edición parte de ahí.
  ({ doc: d, saved } = commit(d, "i/c-t", { text: "ab", runs: undefined }, saved));
  assert.deepEqual(saved, { text: "ab", runs: undefined });
  ({ doc: d, saved } = commit(d, "i/c-t", { text: "abc", runs: [{ start: 2, end: 3, italic: true }] }, saved));
  assert.deepEqual(saved, { text: "abc", runs: [{ start: 2, end: 3, italic: true }] });
  assert.doesNotThrow(() => commit(d, "i/c-t", { text: "abcd", runs: [{ start: 2, end: 4, italic: true }] }, saved));
});

test("propiedad vinculada: un cambio ajeno de formato del componente se refleja en lo confirmado, no en una predicción", () => {
  const d0 = blankDocument("Vinculado");
  d0.pages[0]!.children = [
    { id: "c", type: "frame", reusable: true, componentProps: [{ id: "label", name: "Etiqueta", type: "text", default: "Hola" }], children: [{ id: "c-t", type: "text", text: "Hola", bind: { text: "label" } }] },
    { id: "i", type: "instance", ref: "c", overrides: { "c-t": { text: "Hola", textRuns: [] } } },
  ];
  let d = validateDocument(d0);
  let saved = confirmedState(d, "i/c-t")!;
  // Otro actor pone en negrita el componente; el override `[]` lo ocultaba: la capa resuelta no cambia.
  d = applyOps(d, [{ op: "update", id: "c-t", props: { textRuns: [{ start: 0, end: 4, bold: true }] } }]).doc;
  assert.deepEqual(confirmedState(d, "i/c-t"), saved);
  // Editar escribe la propiedad (retira el override): lo confirmado trae la negrita del componente.
  ({ doc: d, saved } = commit(d, "i/c-t", { text: "Hola!", runs: undefined }, saved));
  assert.deepEqual(saved, { text: "Hola!", runs: [{ start: 0, end: 5, bold: true }] });
  // La siguiente guarda coincide con el servidor.
  assert.doesNotThrow(() => commit(d, "i/c-t", { text: "Hola!!", runs: [{ start: 0, end: 6, bold: true }] }, saved));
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

test("texto vinculado con marcas distintas de lo confirmado y mismo texto: no hay nada que enviar (cerrar progresa)", () => {
  const d = doc();
  const saved = { text: "Precio", runs: undefined };
  // El borrador conserva marcas que el texto vinculado no puede guardar: el planificador no envía nada, y como
  // `finish` repite solo si hay plan, la edición se cierra en vez de reintentar sin fin.
  assert.equal(planTextSave(d, "inst/card-title", { text: "Precio", runs: [{ start: 0, end: 6, bold: true }] }, saved), null);
  // Con texto nuevo sí hay plan, y nunca lleva tramos.
  const plan = planTextSave(d, "inst/card-title", { text: "Precio!", runs: [{ start: 0, end: 7, bold: true }] }, saved)!;
  assert.ok(plan.ops.every((op) => op.op !== "update" || JSON.stringify(op.props) === "{}"));
});

test("solo es confirmado lo leído de la revisión alcanzada con el texto enviado; lo enviado nunca se da por confirmado", () => {
  const sent = { text: "Hola!", runs: undefined };
  assert.deepEqual(reconcileConfirmed({ text: "Hola!", runs: [{ start: 0, end: 5, bold: true }] }, sent), { kind: "confirmed", state: { text: "Hola!", runs: [{ start: 0, end: 5, bold: true }] } });
  // Revisión no alcanzada o capa desaparecida.
  assert.deepEqual(reconcileConfirmed(null, sent), { kind: "uncertain" });
  // Otro actor cambió el texto entre el lote y la revisión leída.
  assert.deepEqual(reconcileConfirmed({ text: "Otro", runs: undefined }, sent), { kind: "uncertain" });
});

test("aceptado con la edición cerrada: la base es lo confirmado, lo enviado o ninguna fiable", () => {
  const sent = { text: "Hola ya", runs: undefined };
  const seen = { text: "Hola ya", runs: [{ start: 0, end: 4, bold: true }] };
  assert.deepEqual(acceptedBase(seen, sent, true), { saved: seen, reliable: true });
  assert.deepEqual(acceptedBase(null, sent, false), { saved: sent, reliable: true });
  assert.deepEqual(acceptedBase(null, sent, true), { saved: sent, reliable: false });
  // Otro actor cambió el texto entre medias: la guarda con lo enviado lo detecta; en uno vinculado no se arriesga.
  assert.deepEqual(acceptedBase({ text: "Ajeno", runs: undefined }, sent, false), { saved: sent, reliable: true });
  assert.equal(acceptedBase({ text: "Ajeno", runs: undefined }, sent, true).reliable, false);
});

const EMPTY = { text: "", runs: undefined };
const texts = (): JavDocument => {
  const text = (id: string, value = "Hola") => ({ id, type: "text", text: value });
  return applyOps(blankDocument("Vacíos"), [
    { op: "insert", parent: null, node: { id: "f", type: "frame", children: [text("a"), text("vacio", "")] } },
    { op: "insert", parent: null, node: { id: "n", type: "frame", note: true, children: [text("b")] } },
    { op: "insert", parent: null, node: { id: "c", type: "frame", reusable: true, children: [{ id: "d", type: "frame", children: [text("e")] }, { id: "hueco", type: "frame", slot: {} }] } },
    { op: "insert", parent: null, node: { id: "k", type: "instance", ref: "c" } },
    { op: "insert", parent: "k/hueco", node: text("s") },
  ] as Parameters<typeof applyOps>[1]).doc;
};

test("al cerrar, un texto que se queda vacío se borra, salvo en una nota, un componente, una instancia o un slot", () => {
  const d = texts();
  const saved = { text: "Hola", runs: undefined };
  const plan = planTextSave(d, "a", { text: "  ", runs: undefined }, saved, true)!;
  assert.equal(plan.deletes, true);
  assert.deepEqual(plan.ops, [{ op: "update", id: "a", expectedTextRuns: textRunsKey("Hola", undefined), props: {} }, { op: "delete", id: "a" }]);
  assert.equal(confirmedState(applyOps(d, plan.ops).doc, "a"), null);
  // Creado y nunca escrito: también se borra.
  assert.equal(planTextSave(d, "vacio", EMPTY, EMPTY, true)?.deletes, true);
  for (const id of ["b", "e", "k/e", "s"]) assert.deepEqual(planTextSave(d, id, EMPTY, saved, true)?.ops.map((op) => op.op), ["update"], id);
  // Mientras se sigue editando no se borra nada.
  assert.equal(planTextSave(d, "a", EMPTY, saved)?.deletes, undefined);
  assert.equal(planTextSave(d, "vacio", EMPTY, EMPTY), null);
});

test("un texto vacío que otra ventana rellenó no se borra: se ve antes de enviar o lo rechaza la guarda", () => {
  const d = texts();
  const plan = planTextSave(d, "vacio", EMPTY, EMPTY, true)!;
  const other = applyOps(d, [{ op: "update", id: "vacio", props: { text: "De otra ventana" } }]).doc;
  assert.throws(() => applyOps(other, plan.ops), /cambió mientras lo editabas/);
  assert.equal(planTextSave(other, "vacio", EMPTY, EMPTY, true), null);
});
