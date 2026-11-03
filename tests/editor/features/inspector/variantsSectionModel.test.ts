import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import type { JavDocument } from "../../../../src/core/model/types.ts";
import { applyOps, type Op } from "../../../../src/core/operations/ops.ts";
import { PROPS_IN_SET_NOTE, STANDALONE_NOTE, variantsSectionModel } from "../../../../src/editor/features/inspector/variantsSectionModel.ts";

const run = (doc: JavDocument, ops: Op[]) => applyOps(doc, ops).doc;
const comp = (id: string, name: string, variant?: Record<string, string>) => ({ id, type: "frame", name, reusable: true, width: 40, height: 20, ...(variant ? { variant } : {}) });

/** Conjunto «Botón» (size sm/md/lg, state normal/hover) con sm·normal, md·normal y sm·hover; un componente suelto. */
function fixture(): JavDocument {
  return run(blankDocument("V"), [
    {
      op: "insert",
      node: {
        id: "set",
        type: "frame",
        name: "Botón",
        layout: "horizontal",
        variantSet: { axes: [{ id: "size", name: "Tamaño", values: ["sm", "md", "lg"] }, { id: "state", name: "Estado", values: ["normal", "hover"] }] },
        children: [comp("v1", "sm", { size: "sm", state: "normal" }), comp("v2", "md", { size: "md", state: "normal" }), comp("v3", "smh", { size: "sm", state: "hover" })],
      },
    },
    { op: "insert", node: { ...comp("solo", "Tarjeta"), x: 300 } },
    { op: "insert", node: { id: "plain", type: "frame", name: "Frame", x: 600, width: 10, height: 10 } },
  ]);
}

test("componente suelto: nota y «Añadir variante»", () => {
  const m = variantsSectionModel(fixture(), "solo");
  assert.deepEqual(m, { kind: "standalone", title: "Variantes", id: "solo", note: STANDALONE_NOTE, addBlocker: null });
  assert.equal(STANDALONE_NOTE, "Agrupa este componente con sus variantes (Tamaño, Estado…).");
});

test("conjunto: ejes, valores con bloqueos y acciones", () => {
  const m = variantsSectionModel(fixture(), "set");
  assert.ok(m?.kind === "set");
  assert.deepEqual(m.axes.map((a) => [a.id, a.name, a.removeBlocker]), [
    ["size", "Tamaño", "Quitarla dejaría variantes repetidas: «sm» y «md»"],
    ["state", "Estado", "Quitarla dejaría variantes repetidas: «sm» y «smh»"],
  ]);
  assert.deepEqual(m.axes[0].values, [
    { value: "sm", removeBlocker: "2 variantes usan «sm»; cámbialas antes" },
    { value: "md", removeBlocker: "1 variante usa «md»; cámbiala antes" },
    { value: "lg", removeBlocker: null },
  ]);
  assert.equal(m.emptyNote, null);
  assert.equal(m.addAxisBlocker, null);
  assert.equal(m.addVariantBlocker, null);
});

test("conjunto con un eje: quitarlo bloqueado; vacío: nota", () => {
  let doc = run(fixture(), [
    { op: "delete", id: "v3" },
    { op: "update", id: "set", props: { variantSet: { axes: [{ id: "size", name: "Tamaño", values: ["sm", "md", "lg"] }] } } },
    { op: "update", id: "v1", props: { variant: { size: "sm" } } },
    { op: "update", id: "v2", props: { variant: { size: "md" } } },
  ]);
  let m = variantsSectionModel(doc, "set");
  assert.ok(m?.kind === "set");
  assert.equal(m.axes[0].removeBlocker, "Un conjunto necesita al menos una propiedad de variante");
  doc = run(doc, [{ op: "delete", id: "v1" }, { op: "delete", id: "v2" }]);
  m = variantsSectionModel(doc, "set");
  assert.ok(m?.kind === "set");
  assert.equal(m.emptyNote, "El conjunto no tiene variantes");
  assert.equal(m.addVariantBlocker, "El conjunto no tiene variantes");
});

test("variante: un selector por eje con «Ya existe …» y notas", () => {
  const m = variantsSectionModel(fixture(), "v1");
  assert.ok(m?.kind === "variant");
  assert.equal(m.note, "Variante de «Botón»");
  assert.equal(m.propsNote, PROPS_IN_SET_NOTE);
  assert.equal(m.setId, "set");
  assert.deepEqual(m.rows.map((r) => [r.name, r.value]), [["Tamaño", "sm"], ["Estado", "normal"]]);
  assert.deepEqual(m.rows[0].blockers, { sm: null, md: "Ya existe «md · normal»", lg: null });
  assert.deepEqual(m.rows[1].blockers, { normal: null, hover: "Ya existe «sm · hover»" });
});

test("no aplica: frame normal, hijo de instancia, inexistente", () => {
  const doc = fixture();
  assert.equal(variantsSectionModel(doc, "plain"), null);
  assert.equal(variantsSectionModel(doc, "x/y"), null);
  assert.equal(variantsSectionModel(doc, "nada"), null);
});
