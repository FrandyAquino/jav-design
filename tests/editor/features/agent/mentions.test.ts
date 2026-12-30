import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import { moveTray, setDraft, useTray } from "../../../../src/editor/services/attachments.ts";
import { useEditor } from "../../../../src/editor/state/store.ts";
import { rememberMention, typeDraft, withMentionIds } from "../../../../src/editor/features/agent/mentions.ts";

test("menciones: dos capas con el mismo nombre, borrador movido y nombre escrito a mano", () => {
  const doc = blankDocument("Prueba");
  doc.pages[0]!.children.push({ id: "p1", type: "frame", name: "Portada", width: 10, height: 10, children: [] }, { id: "p2", type: "frame", name: "Portada", width: 10, height: 10, children: [] });
  useEditor.setState({ doc, docId: "d" });
  useTray.setState({ current: "h1", draft: "", items: [], drafts: {}, trays: {} });
  setDraft("@Portada ");
  rememberMention({ start: 0, name: "Portada", id: "p1", docId: "d" });
  setDraft("@Portada y @Portada ");
  rememberMention({ start: 11, name: "Portada", id: "p2", docId: "d" });
  assert.equal(withMentionIds("@Portada y @Portada "), "@Portada (p1) y @Portada (p2) ");
  assert.equal(moveTray("h1", "new"), true);
  assert.equal(withMentionIds("@Portada y @Portada ", "new"), "@Portada (p1) y @Portada (p2) ");
  // Enviado y rechazado: vuelve con las suyas.
  setDraft("", "new");
  setDraft("@Portada y @Portada ", "new");
  assert.equal(withMentionIds("@Portada y @Portada ", "new"), "@Portada (p1) y @Portada (p2) ");
  // Borrar la primera de dos iguales: la que queda conserva la suya.
  useTray.setState({ current: "new" });
  setDraft("@Portada @Portada ", "new");
  rememberMention({ start: 0, name: "Portada", id: "p1", docId: "d" });
  rememberMention({ start: 9, name: "Portada", id: "p2", docId: "d" });
  typeDraft("@Portada ", 0);
  assert.equal(withMentionIds("@Portada ", "new"), "@Portada (p2) ");
  // Pegar a mano un texto ya enviado no hereda sus capas.
  setDraft("", "new");
  typeDraft("@Portada ", 9);
  assert.equal(withMentionIds("@Portada ", "new"), "@Portada ");
  // El mismo texto en dos conversaciones: cada una recupera su capa.
  for (const [tray, id] of [["a", "p1"], ["b", "p2"]] as const) {
    useTray.setState({ current: tray });
    setDraft("@Portada ", tray);
    rememberMention({ start: 0, name: "Portada", id, docId: "d" });
  }
  setDraft("", "a");
  setDraft("", "b");
  setDraft("@Portada ", "a");
  assert.equal(withMentionIds("@Portada ", "a"), "@Portada (p1) ");
  setDraft("@Portada ", "c");
  assert.equal(withMentionIds("@Portada ", "c"), "@Portada ");
  // Movido desde una bandeja donde se escribió a mano: no hereda la capa de otra conversación.
  useTray.setState({ current: "a" });
  setDraft("", "a");
  setDraft("", "c");
  setDraft("@Portada x", "a");
  rememberMention({ start: 0, name: "Portada", id: "p1", docId: "d" });
  useTray.setState({ current: "b" });
  typeDraft("@Portada x", 10);
  setDraft("", "a");
  setDraft("", "new");
  assert.equal(moveTray("b", "new"), true);
  assert.equal(withMentionIds("@Portada x", "new"), "@Portada x");
  // Otro hilo, a mano: sin id.
  for (const text of ["@", "@Portad", "@Portada"]) setDraft(text, "h2");
  assert.equal(withMentionIds("@Portada", "h2"), "@Portada");
  useEditor.setState({ doc: null, docId: "" });
  useTray.setState({ current: "new", draft: "", items: [], drafts: {}, trays: {} });
});
