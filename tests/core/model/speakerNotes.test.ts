import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { JavValidationError, NOT_OVERRIDABLE, parseNodeInput, parseUpdateProps, repairDocument, validateDocument } from "../../../src/core/model/schema.ts";
import {
  disallowedSpeakerNotesKeys,
  MAX_SPEAKER_NOTES,
  SPEAKER_NOTES_CONTROL_MESSAGE,
  SPEAKER_NOTES_LENGTH_MESSAGE,
  SPEAKER_NOTES_TYPE_MESSAGE,
  speakerNotesOf,
  speakerNotesProblem,
  speakerNotesPropProblem,
} from "../../../src/core/model/speakerNotes.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";

function deck(): JavDocument {
  const doc = blankDocument("Deck");
  doc.pages[0]!.children.push(
    { id: "s1", type: "frame", width: 640, height: 360, children: [{ id: "t", type: "text", text: "Hola" }] },
    { id: "btn", type: "frame", reusable: true, x: 2000, width: 80, height: 32, children: [{ id: "btn-label", type: "text", text: "OK" }] },
    { id: "inst", type: "instance", ref: "btn", x: 0, y: 500 },
  );
  return doc;
}

test("speakerNotesProblem: largo y caracteres de control", () => {
  assert.equal(speakerNotesProblem(""), null);
  assert.equal(speakerNotesProblem("Línea 1\n\tLínea 2 · ñ · 😀 · <script>alert(1)</script> · {{x}}"), null);
  assert.equal(speakerNotesProblem("a".repeat(MAX_SPEAKER_NOTES)), null);
  assert.equal(speakerNotesProblem("a".repeat(MAX_SPEAKER_NOTES + 1)), SPEAKER_NOTES_LENGTH_MESSAGE);
  for (const c of ["\u0000", "\u0007", "\r", "\u000b", "\u000c", "\u001b", "\u007f", "\u0085", "\u009b"]) {
    assert.equal(speakerNotesProblem(`a${c}b`), SPEAKER_NOTES_CONTROL_MESSAGE, JSON.stringify(c));
  }
});

test("speakerNotesPropProblem: solo frame; null siempre vale", () => {
  assert.equal(speakerNotesPropProblem("frame", { speakerNotes: "x" }), null);
  for (const type of ["rect", "text", "group", "instance", "image", "path"]) {
    assert.equal(speakerNotesPropProblem(type, { speakerNotes: "x" }), SPEAKER_NOTES_TYPE_MESSAGE);
    assert.equal(speakerNotesPropProblem(type, { speakerNotes: null }), null);
    assert.deepEqual(disallowedSpeakerNotesKeys(type, { speakerNotes: "x" }), ["speakerNotes"]);
  }
  assert.deepEqual(disallowedSpeakerNotesKeys("frame", { speakerNotes: "x" }), []);
  assert.deepEqual(disallowedSpeakerNotesKeys("rect", {}), []);
});

test("speakerNotesOf: texto del frame o vacío", () => {
  assert.equal(speakerNotesOf(undefined), "");
  assert.equal(speakerNotesOf({ id: "a", type: "frame" }), "");
  assert.equal(speakerNotesOf({ id: "a", type: "frame", speakerNotes: "Hola" }), "Hola");
  assert.equal(speakerNotesOf({ id: "a", type: "rect", speakerNotes: "Hola" } as JavNode), "");
  assert.equal(speakerNotesOf({ id: "a", type: "frame", speakerNotes: 5 } as unknown as JavNode), "");
});

test("esquema: frame sí; otros tipos, largo, control y no texto, no", () => {
  assert.equal(parseNodeInput({ type: "frame", speakerNotes: "Saluda\n\tal público" }).speakerNotes, "Saluda\n\tal público");
  assert.throws(() => parseNodeInput({ type: "rect", speakerNotes: "x" }), /notas del presentador/);
  assert.throws(() => parseNodeInput({ type: "text", text: "a", speakerNotes: "x" }), JavValidationError);
  assert.throws(() => parseNodeInput({ type: "group", speakerNotes: "x", children: [] }), JavValidationError);
  assert.throws(() => parseNodeInput({ type: "frame", speakerNotes: "a".repeat(MAX_SPEAKER_NOTES + 1) }), /5000/);
  assert.throws(() => parseNodeInput({ type: "frame", speakerNotes: "a\u0000b" }), /control/);
  assert.throws(() => parseNodeInput({ type: "frame", speakerNotes: 12 }), /speakerNotes/);
  assert.throws(() => parseNodeInput({ type: "frame", children: [{ type: "ellipse", speakerNotes: "x" }] }), /children\[0\].*notas del presentador/);
  assert.deepEqual(parseUpdateProps({ speakerNotes: null }), { speakerNotes: null });
  assert.throws(() => parseUpdateProps({ speakerNotes: "a\u001bb" }), /control/);
});

test("overrides: speakerNotes está en NOT_OVERRIDABLE y el esquema la rechaza", () => {
  assert.ok((NOT_OVERRIDABLE as readonly string[]).includes("speakerNotes"));
  assert.throws(() => parseNodeInput({ type: "instance", ref: "btn", overrides: { "btn-label": { speakerNotes: "x" } } }), /speakerNotes/);
  assert.throws(() => parseUpdateProps({ overrides: { "btn-label": { speakerNotes: "x" } } }), /speakerNotes/);
});

test("ops: update en un frame escribe, null la quita; en una instancia/hijo se rechaza", () => {
  const doc = deck();
  const on = applyOps(doc, [{ op: "update", id: "s1", props: { speakerNotes: "Abre con la cifra" } }]).doc;
  assert.equal(locate(on, "s1")!.node.speakerNotes, "Abre con la cifra");
  const off = applyOps(on, [{ op: "update", id: "s1", props: { speakerNotes: null } }]).doc;
  assert.equal("speakerNotes" in locate(off, "s1")!.node, false);
  assert.throws(() => applyOps(doc, [{ op: "update", id: "inst/btn-label", props: { speakerNotes: "x" } }]), /speakerNotes/);
  assert.throws(() => applyOps(doc, [{ op: "update", id: "s1", props: { speakerNotes: "a".repeat(MAX_SPEAKER_NOTES + 1) } }]), /5000/);
  assert.throws(() => applyOps(doc, [{ op: "insert", parent: "s1", node: { type: "rect", speakerNotes: "x" } }]), /notas del presentador/);
});

test("ops: update de speakerNotes en un tipo que no es frame se rechaza", () => {
  const doc = deck();
  assert.throws(() => applyOps(doc, [{ op: "update", id: "t", props: { speakerNotes: "x" } }]), /notas del presentador/);
});

test("ida y vuelta por validateDocument; repairDocument la suelta donde no vale", () => {
  const doc = applyOps(deck(), [{ op: "update", id: "s1", props: { speakerNotes: "Uno\nDos" } }]).doc;
  assert.equal(locate(validateDocument(JSON.parse(JSON.stringify(doc))), "s1")!.node.speakerNotes, "Uno\nDos");

  const raw = blankDocument("R");
  raw.pages[0]!.children.push(
    { id: "r", type: "rect", width: 10, height: 10, speakerNotes: "x" } as JavNode,
    { id: "long", type: "frame", width: 10, height: 10, speakerNotes: "a".repeat(MAX_SPEAKER_NOTES + 1) },
    { id: "ctl", type: "frame", width: 10, height: 10, speakerNotes: "a\u0007b" },
    { id: "ok", type: "frame", width: 10, height: 10, speakerNotes: "bien" },
  );
  assert.throws(() => validateDocument(JSON.parse(JSON.stringify(raw))), JavValidationError);
  const dropped = repairDocument(raw);
  for (const key of ["r.speakerNotes", "long.speakerNotes", "ctl.speakerNotes"]) assert.ok(dropped.includes(key), key);
  assert.ok(!dropped.includes("ok.speakerNotes"));
  const repaired = validateDocument(raw);
  assert.equal(locate(repaired, "ok")!.node.speakerNotes, "bien");
  assert.equal(locate(repaired, "r")!.node.width, 10);
});

test("guardar sobre unas notas que otra persona cambió se rechaza en vez de pisarlas", () => {
  const doc = applyOps(deck(), [{ op: "update", id: "s1", props: { speakerNotes: "Original" } }]).doc;
  const mine = { op: "update" as const, id: "s1", props: { speakerNotes: "Mías" }, expectedSpeakerNotes: "Original" };
  const theirs = applyOps(doc, [{ op: "update", id: "s1", props: { speakerNotes: "Suyas" }, expectedSpeakerNotes: "Original" }]).doc;
  assert.throws(() => applyOps(theirs, [mine]), /Otra persona cambió estas notas/);
  assert.equal(locate(applyOps(doc, [mine]).doc, "s1")!.node.speakerNotes, "Mías");
  assert.throws(() => applyOps(doc, [{ op: "update", id: "s1", props: { speakerNotes: "x" }, expectedSpeakerNotes: "" }]), /Otra persona/);
});
