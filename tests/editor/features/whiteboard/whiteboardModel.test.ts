import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import { stickyNoteOp } from "../../../../src/core/library/stickyNote.ts";
import { collectIds } from "../../../../src/core/model/tree.ts";
import { applyOps } from "../../../../src/core/operations/ops.ts";
import { allowedInInteract } from "../../../../src/editor/features/canvas/interactKeys.ts";
import {
  BOARD_TOOLS,
  enterBoard,
  exitBoard,
  isBoardTool,
  isNoteShortcut,
  noteToolBlocker,
  readyToEdit,
} from "../../../../src/editor/features/whiteboard/whiteboardModel.ts";

const k = (key: string, code: string, m: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; repeat: boolean }> = {}) => ({
  key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...m,
});

test("pizarra: herramientas pertinentes (Nota sí; Pluma, Escala e Interactuar no)", () => {
  for (const t of ["select", "note", "text", "frame", "rect", "arrow", "hand", "zoom"] as const) assert.ok(isBoardTool(t), t);
  for (const t of ["pen", "scale", "interact"] as const) assert.equal(isBoardTool(t), false, t);
  assert.equal(new Set(BOARD_TOOLS).size, BOARD_TOOLS.length);
});

test("entrar: guarda paneles y herramienta, oculta paneles y deja una herramienta de pizarra", () => {
  assert.deepEqual(enterBoard({ panels: true, tool: "rect" }), { saved: { panels: true, tool: "rect" }, next: { panels: false, tool: "rect" } });
  assert.deepEqual(enterBoard({ panels: true, tool: "pen" }).next, { panels: false, tool: "select" });
  assert.deepEqual(enterBoard({ panels: false, tool: "interact" }).next, { panels: false, tool: "select" });
});

test("salir: restaura los paneles guardados, respeta abrirlos dentro y conserva la herramienta", () => {
  const { saved } = enterBoard({ panels: true, tool: "pen" });
  assert.deepEqual(exitBoard(saved, { panels: false, tool: "note" }), { panels: true, tool: "note" });
  const closed = enterBoard({ panels: false, tool: "select" }).saved;
  assert.deepEqual(exitBoard(closed, { panels: false, tool: "select" }), { panels: false, tool: "select" });
  // La persona abrió el chat dentro de la pizarra: al salir no se le cierran los paneles.
  assert.deepEqual(exitBoard(closed, { panels: true, tool: "hand" }), { panels: true, tool: "hand" });
});

test("entrar y salir es reversible: mismo estado de partida si nada cambió dentro", () => {
  for (const panels of [true, false]) {
    for (const tool of BOARD_TOOLS) {
      const t = enterBoard({ panels, tool });
      assert.deepEqual(exitBoard(t.saved, t.next), { panels, tool });
    }
  }
});

test("N: solo sin modificadores ni repetición; vale en Interactuar", () => {
  assert.equal(isNoteShortcut(k("n", "KeyN")), true);
  assert.equal(isNoteShortcut(k("N", "KeyN", { shiftKey: true })), false);
  assert.equal(isNoteShortcut(k("n", "KeyN", { metaKey: true })), false, "⌘N es del navegador");
  assert.equal(isNoteShortcut(k("n", "KeyN", { ctrlKey: true })), false);
  assert.equal(isNoteShortcut(k("˜", "KeyN", { altKey: true })), false);
  assert.equal(isNoteShortcut(k("n", "KeyN", { repeat: true })), false);
  assert.equal(isNoteShortcut(k("n", "KeyB")), false, "por código: otra tecla física con «n» no cuenta");
  assert.equal(allowedInInteract(k("n", "KeyN")), true);
});

test("N no cambia de herramienta escribiendo, recortando, editando un trazado, presentando o sin documento", () => {
  const base = { presenting: null, crop: null, pathEdit: null, editingText: null, doc: {} };
  assert.equal(noteToolBlocker(base), null);
  assert.ok(noteToolBlocker({ ...base, editingText: "t1" }));
  assert.ok(noteToolBlocker({ ...base, crop: { id: "img" } }));
  assert.ok(noteToolBlocker({ ...base, pathEdit: { id: "p" } }));
  assert.ok(noteToolBlocker({ ...base, presenting: { pageId: "p", index: 0 } }));
  assert.ok(noteToolBlocker({ ...base, doc: null }));
});

test("editar la nota nueva: solo cuando ya llegó, sigue elegida y no hay otro texto en edición", () => {
  const doc = blankDocument("Pizarra");
  const { op, ids } = stickyNoteOp(collectIds(doc), { x: 0, y: 0, width: 200, height: 200 });
  const withNote = applyOps(doc, [op]).doc;
  assert.equal(readyToEdit({ doc, selection: [ids.frame], editingText: null }, ids.frame, ids.text), false, "aún no llegó del servidor");
  assert.equal(readyToEdit({ doc: withNote, selection: [ids.frame], editingText: null }, ids.frame, ids.text), true);
  assert.equal(readyToEdit({ doc: withNote, selection: ["otra"], editingText: null }, ids.frame, ids.text), false, "eligió otra cosa");
  assert.equal(readyToEdit({ doc: withNote, selection: [ids.frame], editingText: "x" }, ids.frame, ids.text), false);
  assert.equal(readyToEdit({ doc: null, selection: [ids.frame], editingText: null }, ids.frame, ids.text), false);
});
