import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavDocument } from "../../../../src/core/model/types.ts";
import { applyMention, expandMentions, mentionOptions, mentionToken, rebindMentions, shiftMentions, splitMentions } from "../../../../src/editor/features/agent/mentionModel.ts";

const doc = {
  pages: [
    { id: "p1", name: "Página 1", children: [
      { id: "a1", type: "frame", name: "Portada", children: [{ id: "a2", type: "text", text: "Hola", name: "Título portada" }, { id: "a3", type: "rect" }] },
      { id: "b1", type: "frame", name: "Portada (móvil)", children: [] },
    ] },
    { id: "p2", name: "Página 2", children: [{ id: "z1", type: "frame", name: "Portada 2", children: [] }] },
  ],
} as unknown as JavDocument;

test("mentionToken: al principio o tras un espacio; nunca dentro de un correo", () => {
  assert.deepEqual(mentionToken("@"), { query: "", start: 0, end: 1 });
  assert.deepEqual(mentionToken("cambia @por ahora", 11), { query: "por", start: 7, end: 11 });
  assert.deepEqual(mentionToken("cambia @portada ya", 9), { query: "portada", start: 7, end: 15 });
  assert.equal(mentionToken("hola@correo"), null);
  assert.equal(mentionToken("@Portada "), null);
});

test("mentionOptions: solo la página, sin tildes, primero las que empiezan igual y las de arriba", () => {
  assert.deepEqual(mentionOptions(doc, "p1", "").map((o) => o.id), ["a1", "b1", "a2"]);
  assert.deepEqual(mentionOptions(doc, "p1", "PORT").map((o) => o.id), ["a1", "b1", "a2"]);
  assert.deepEqual(mentionOptions(doc, "p1", "titulo").map((o) => o.id), ["a2"]);
  assert.equal(mentionOptions(doc, "p1", "movil")[0]!.name, "Portada móvil");
  assert.deepEqual(mentionOptions(doc, "no", ""), []);
  assert.deepEqual(mentionOptions(null, "p1", ""), []);
});

test("applyMention + expandMentions: el id viaja una vez, solo si la capa existe en ese documento", () => {
  const text = "cambia @por y lo demás";
  const next = applyMention(text, mentionToken(text, 11)!, "Portada");
  assert.equal(next.text, "cambia @Portada y lo demás");
  assert.equal(next.text.slice(next.caret), "y lo demás");
  const has = (id: string) => id !== "gone";
  const draft = "@Portada móvil como @Portada, y @Portadas @Otra @Portada";
  const list = [{ start: 20, name: "Portada", id: "a1", docId: "d" }, { start: 0, name: "Portada móvil", id: "b1", docId: "d" }, { start: 32, name: "Portada", id: "a1", docId: "d" }, { start: 42, name: "Otra", id: "x", docId: "e" }, { start: 48, name: "Portada", id: "c9", docId: "d" }];
  const sent = expandMentions(draft, list, "d", has);
  assert.equal(sent, "@Portada móvil (b1) como @Portada (a1), y @Portadas @Otra @Portada (c9)");
  assert.equal(expandMentions("@Portada (a1)", [{ start: 0, name: "Portada", id: "a1", docId: "d" }], "d", has), "@Portada (a1)");
  assert.equal(expandMentions("@Portada", [{ start: 0, name: "Portada", id: "gone", docId: "d" }], "d", has), "@Portada");
  assert.deepEqual(splitMentions(sent), [{ name: "Portada móvil", id: "b1" }, " como ", { name: "Portada", id: "a1" }, ", y @Portadas @Otra ", { name: "Portada", id: "c9" }]);
  assert.deepEqual(splitMentions("correo a@b.com (x)"), ["correo a@b.com (x)"]);
});

test("shiftMentions: siguen a su texto; tocarlas las suelta", () => {
  const list = [{ start: 3, name: "Uno", id: "a", docId: "d" }, { start: 10, name: "Uno", id: "b", docId: "d" }];
  const at = (before: string, now: string) => shiftMentions(before, now, list).map((m) => `${m.id}${m.start}`);
  assert.deepEqual(at("en @Uno y @Uno", "ahora en @Uno y @Uno"), ["a9", "b16"]);
  assert.deepEqual(at("en @Uno y @Uno", "en @Uno o y @Uno"), ["a3", "b12"]);
  assert.deepEqual(at("en @Uno y @Uno", "en @Uo y @Uno"), ["b9"]);
  assert.deepEqual(at("en @Uno y @Uno", ""), []);
});

test("rebindMentions: un borrador que vuelve entero recupera las suyas; escribirlo a mano no", () => {
  const sent = [{ text: "@Uno", mentions: [{ start: 0, name: "Uno", id: "a", docId: "d" }] }];
  assert.deepEqual(rebindMentions("", "@Uno", [], sent).map((m) => m.start), [0]);
  assert.deepEqual(rebindMentions("nuevo", "nuevo\n\n@Uno", [], sent).map((m) => m.start), [7]);
  assert.deepEqual(rebindMentions("@Un", "@Uno", [], sent), []);
});
