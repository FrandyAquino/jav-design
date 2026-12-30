import assert from "node:assert/strict";
import { test } from "node:test";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { exportReact } from "../../../src/core/export/exportReact.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { stickyNoteOp } from "../../../src/core/library/stickyNote.ts";
import { cutAtNote, isNoteNode, NOTE_TYPE_MESSAGE, notePropProblem, notesText, noteTextOf } from "../../../src/core/model/note.ts";
import { JavValidationError, parseNodeInput, parseUpdateProps, repairDocument, validateDocument } from "../../../src/core/model/schema.ts";
import { collectIds, locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";

function withNote(): { doc: JavDocument; frame: string; text: string } {
  const doc = blankDocument("Pizarra");
  const { op, ids } = stickyNoteOp(collectIds(doc), { x: 0, y: 0, width: 200, height: 200 });
  return { doc: applyOps(doc, [op]).doc, frame: ids.frame, text: ids.text };
}

test("note: solo frames, solo true, fuera de overrides; null la quita", () => {
  assert.equal(notePropProblem("frame", { note: true }), null);
  assert.equal(notePropProblem("text", { note: true }), NOTE_TYPE_MESSAGE);
  assert.equal(notePropProblem("rect", { note: null }), null);
  assert.equal(parseNodeInput({ type: "frame", note: true }).note, true);
  assert.throws(() => parseNodeInput({ type: "frame", note: false }), /note/);
  assert.throws(() => parseNodeInput({ type: "frame", note: "sí" }), /note/);
  assert.throws(() => parseNodeInput({ type: "text", text: "a", note: true }), /nota adhesiva/);
  assert.throws(() => parseNodeInput({ type: "group", note: true, children: [] }), JavValidationError);
  assert.throws(() => parseNodeInput({ type: "instance", ref: "c", overrides: { a: { note: true } } }), /note/);
  assert.deepEqual(parseUpdateProps({ note: null }), { note: null });
});

test("note por ops: update en un frame vale, en otro tipo se rechaza el lote entero", () => {
  const { doc, frame, text } = withNote();
  assert.equal(isNoteNode(locate(doc, frame)!.node), true);
  const off = applyOps(doc, [{ op: "update", id: frame, props: { note: null } }]).doc;
  assert.equal("note" in locate(off, frame)!.node, false);
  assert.throws(() => applyOps(doc, [{ op: "update", id: frame, props: { name: "X" } }, { op: "update", id: text, props: { note: true } }]), /nota adhesiva/);
});

test("note: ida y vuelta por validateDocument; repairDocument la quita de lo que no es frame", () => {
  const { doc, frame } = withNote();
  const round = validateDocument(JSON.parse(JSON.stringify(doc)));
  assert.equal(locate(round, frame)!.node.note, true);
  const raw = blankDocument("R");
  raw.pages[0]!.children.push({ id: "r", type: "rect", width: 10, height: 10, note: true } as JavNode);
  const dropped = repairDocument(raw);
  assert.ok(dropped.includes("r.note"));
  assert.equal(raw.pages[0]!.children[0]!.width, 10);
  validateDocument(raw);
});

test("la marca no cambia la exportación: con y sin note sale el mismo HTML y React", () => {
  const { doc, frame } = withNote();
  const plain = applyOps(doc, [{ op: "update", id: frame, props: { note: null } }]).doc;
  assert.equal(exportHtml(doc, frame), exportHtml(plain, frame));
  assert.equal(exportReact(doc, frame).tsx, exportReact(plain, frame).tsx);
});

test("cutAtNote: un clic dentro de una nota elige la nota; fuera de notas el camino no cambia", () => {
  const { doc, frame, text } = withNote();
  assert.deepEqual(cutAtNote(doc, [frame, text]), [frame]);
  assert.deepEqual(cutAtNote(doc, [frame]), [frame]);
  assert.deepEqual(cutAtNote(doc, []), []);
  assert.deepEqual(cutAtNote(doc, ["nope", "x"]), ["nope", "x"]);
  // Un frame normal con un texto sigue siendo contenedor.
  const plain = applyOps(doc, [{ op: "update", id: frame, props: { note: null } }]).doc;
  assert.deepEqual(cutAtNote(plain, [frame, text]), [frame, text]);
  // Nota anidada (la puede crear un agente): se corta en ella.
  const nested = applyOps(doc, [{ op: "insert", parent: null, node: { id: "screen", type: "frame", width: 400, height: 400, children: [] } }, { op: "move", id: frame, parent: "screen" }]).doc;
  assert.deepEqual(cutAtNote(nested, ["screen", frame, text]), ["screen", frame]);
});

test("noteTextOf: primer hijo de texto directo", () => {
  const { doc, frame, text } = withNote();
  assert.equal(noteTextOf(locate(doc, frame)!.node)?.id, text);
  assert.equal(noteTextOf({ id: "f", type: "frame", children: [] }), undefined);
  assert.equal(isNoteNode({ type: "text", note: true }), false);
  assert.equal(isNoteNode(null), false);
});

test("notesText: solo si todo lo elegido son notas con texto", () => {
  const note = (id: string, text: string) => ({ id, type: "frame", note: true, children: [{ id: `${id}-t`, type: "text", text }] });
  const doc = { pages: [{ id: "p", name: "P", children: [note("n1", " Hero más alto "), note("n2", "Sin sombras"), note("n3", ""), { id: "f", type: "frame", children: [] }] }] } as unknown as JavDocument;
  assert.equal(notesText(doc, ["n1", "n2"]), "Hero más alto\n\nSin sombras");
  assert.equal(notesText(doc, ["n1", "f"]), null);
  assert.equal(notesText(doc, ["n3"]), null);
  assert.equal(notesText(doc, []), null);
});
