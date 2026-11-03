import assert from "node:assert/strict";
import { test } from "node:test";
import type { VariableConflict } from "../../../src/core/library/variableMerge.ts";
import {
  askPasteConflict,
  cancelPasteConflict,
  choosePasteConflictMode,
  CONFLICT_OPTIONS,
  conflictDescription,
  conflictValue,
  confirmPasteConflict,
  getPasteConflict,
  renameNote,
  resetPasteConflictForTests,
  stepMode,
  visibleConflicts,
} from "../../../src/editor/state/pasteConflicts.ts";

const conflict = (name: string): VariableConflict => ({ name, here: { type: "color", value: "#111111" }, copied: { type: "color", value: "#2563eb" }, renameTo: `${name}-2` });

test("copy exacto del diálogo", () => {
  assert.deepEqual(CONFLICT_OPTIONS.map((o) => o.label), ["Usar las de este documento", "Reemplazar por las copiadas", "Mantener las dos"]);
  assert.equal(conflictDescription(1, "Kit Marca"), "1 variable de «Kit Marca» ya existe en este documento con otro valor.");
  assert.equal(conflictDescription(3, "Kit Marca"), "3 variables de «Kit Marca» ya existen en este documento con otro valor.");
  assert.equal(renameNote([conflict("color.primary")]), "Las copiadas se renombran: $color.primary-2");
  assert.equal(renameNote([{ name: "solo.nombre" }]), "Las copiadas se renombran: $solo.nombre-2");
  assert.equal(renameNote([]), null);
});

test("lista: máximo 6 filas y «y N más»", () => {
  const list = Array.from({ length: 9 }, (_, i) => conflict(`c${i}`));
  const { rows, more } = visibleConflicts(list);
  assert.equal(rows.length, 6);
  assert.equal(more, "y 3 más");
  assert.equal(visibleConflicts(list.slice(0, 6)).more, null);
});

test("valores: muestra solo para colores literales seguros", () => {
  assert.deepEqual(conflictValue({ type: "color", value: "#2563eb" }), { swatch: "#2563eb", text: "#2563eb" });
  assert.deepEqual(conflictValue({ type: "color", value: "$blue.600" }), { swatch: null, text: "$blue.600" });
  assert.deepEqual(conflictValue({ type: "number", value: 16 }), { swatch: null, text: "16" });
  assert.equal(conflictValue({ type: "color", value: "url(javascript:x)" }).swatch, null);
});

test("↑/↓ recorren las opciones en ciclo", () => {
  assert.equal(stepMode("keep", 1), "replace");
  assert.equal(stepMode("rename", 1), "keep");
  assert.equal(stepMode("keep", -1), "rename");
});

test("sin conflictos no abre y resuelve keep", async () => {
  resetPasteConflictForTests();
  assert.equal(await askPasteConflict({ source: "X", conflicts: [] }), "keep");
  assert.equal(getPasteConflict().open, false);
});

test("resuelve con el modo elegido; cancelar da null", async () => {
  resetPasteConflictForTests();
  const p = askPasteConflict({ source: "Kit Marca", conflicts: [conflict("color.primary")] });
  assert.equal(getPasteConflict().open, true);
  assert.equal(getPasteConflict().mode, "keep", "por defecto: usar las de este documento");
  choosePasteConflictMode("rename");
  confirmPasteConflict();
  assert.equal(await p, "rename");
  assert.equal(getPasteConflict().open, false);

  const q = askPasteConflict({ source: "Kit Marca", conflicts: [conflict("a")] });
  assert.equal(getPasteConflict().mode, "keep", "cada apertura vuelve al predeterminado");
  cancelPasteConflict();
  assert.equal(await q, null);
});

test("una segunda petición sustituye a la abierta (la primera resuelve null)", async () => {
  resetPasteConflictForTests();
  const first = askPasteConflict({ source: "A", conflicts: [conflict("a")] });
  const seq = getPasteConflict().seq;
  const second = askPasteConflict({ source: "B", conflicts: [conflict("b")] });
  assert.equal(await first, null);
  assert.equal(getPasteConflict().source, "B");
  assert.ok(getPasteConflict().seq > seq);
  choosePasteConflictMode("replace");
  confirmPasteConflict();
  assert.equal(await second, "replace");
});
