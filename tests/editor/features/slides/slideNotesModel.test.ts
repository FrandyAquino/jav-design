import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_SPEAKER_NOTES } from "../../../../src/core/model/speakerNotes.ts";
import { normalizeNotes, notesCounter, notesOps } from "../../../../src/editor/features/slides/slideNotesModel.ts";

test("normalizeNotes unifica saltos, quita controles y conserva tabuladores", () => {
  assert.deepEqual(normalizeNotes("a\r\nb\rc\u0007\td"), { text: "a\nb\nc\td", trimmed: false });
});

test("normalizeNotes recorta al tope sin partir un par sustituto", () => {
  const r = normalizeNotes("x".repeat(MAX_SPEAKER_NOTES - 1) + "😀");
  assert.equal(r.trimmed, true);
  assert.equal(r.text.length, MAX_SPEAKER_NOTES - 1);
});

test("notesOps no envía nada sin cambios y usa null al vaciar", () => {
  assert.deepEqual(notesOps("s", "hola", "hola").ops, []);
  assert.deepEqual(notesOps("s", "hola", "hola\u0007").ops, []);
  assert.deepEqual(notesOps("s", "hola", "").ops, [{ op: "update", id: "s", props: { speakerNotes: null }, expectedSpeakerNotes: "hola" }]);
  assert.deepEqual(notesOps("s", "", "nota").ops, [{ op: "update", id: "s", props: { speakerNotes: "nota" }, expectedSpeakerNotes: "" }]);
});

test("notesCounter aparece desde 4500 y avisa desde 4800", () => {
  assert.equal(notesCounter(4499), null);
  assert.deepEqual(notesCounter(4620), { label: "4.620 / 5.000", warn: false });
  assert.equal(notesCounter(4800)?.warn, true);
});

test("notesWords cuenta palabras para la cabecera «Notas del orador»", async () => {
  const { notesWords } = await import("../../../../src/editor/features/slides/slideNotesModel.ts");
  assert.equal(notesWords(""), "0 palabras");
  assert.equal(notesWords("   \n "), "0 palabras");
  assert.equal(notesWords("Hola"), "1 palabra");
  assert.equal(notesWords(" Hola,\n\tqué  tal "), "3 palabras");
});
