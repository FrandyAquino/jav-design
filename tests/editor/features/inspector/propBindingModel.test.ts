import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import type { JavDocument } from "../../../../src/core/model/types.ts";
import { applyOps, type Op } from "../../../../src/core/operations/ops.ts";
import { NEW, NONE, propBindingModel } from "../../../../src/editor/features/inspector/propBindingModel.ts";

const run = (doc: JavDocument, ops: Op[]) => applyOps(doc, ops).doc;

function fixture(): JavDocument {
  return run(blankDocument("B"), [
    { op: "insert", node: { id: "ico", type: "frame", name: "Flecha", reusable: true, width: 16, height: 16 } },
    {
      op: "insert",
      node: {
        id: "btn",
        type: "frame",
        name: "Botón",
        reusable: true,
        x: 100,
        componentProps: [
          { id: "show", name: "Icono", type: "boolean", default: true },
          { id: "label", name: "Etiqueta", type: "text", default: "Hola" },
        ],
        children: [
          { id: "b-icon", type: "instance", ref: "ico", bind: { visible: "show" } },
          { id: "b-icon2", type: "instance", ref: "ico", fill: "#ff0000" },
          { id: "b-label", type: "text", text: "Hola", bind: { text: "label" } },
          { id: "b-box", type: "frame", width: 10, height: 10 },
        ],
      },
    },
    { op: "insert", node: { id: "inst", type: "instance", ref: "btn", x: 400 } },
    { op: "insert", node: { id: "loose", type: "text", text: "x", x: 700 } },
  ]);
}

test("texto: «Mostrar» y «Texto» con sus propiedades, «Ninguna» y «Nueva propiedad…»", () => {
  const m = propBindingModel(fixture(), "b-label");
  assert.ok(m);
  assert.equal(m.title, "Propiedad del componente");
  assert.equal(m.ownerId, "btn");
  assert.deepEqual(m.rows.map((r) => [r.field, r.label, r.value]), [["visible", "Mostrar", NONE], ["text", "Texto", "label"]]);
  assert.deepEqual(m.rows[1].options, [
    { value: NONE, label: "Ninguna" },
    { value: "label", label: "Etiqueta" },
    { value: NEW, label: "Nueva propiedad…" },
  ]);
});

test("instancia anidada: «Componente»; bloqueada con cambios propios", () => {
  const doc = fixture();
  const a = propBindingModel(doc, "b-icon")!;
  assert.deepEqual(a.rows.map((r) => [r.label, r.value, r.disabled]), [["Mostrar", "show", null], ["Componente", NONE, null]]);
  const b = propBindingModel(doc, "b-icon2")!;
  assert.equal(b.rows[1].disabled, "Quita sus cambios propios para hacerla intercambiable");
});

test("frame: solo «Mostrar»; tope de 24 bloquea «Nueva propiedad…»", () => {
  const props = Array.from({ length: 24 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, type: "boolean", default: true }));
  const doc = run(fixture(), [
    { op: "update", id: "btn", props: { componentProps: props } },
    { op: "update", id: "b-icon", props: { bind: null } },
    { op: "update", id: "b-label", props: { bind: null } },
  ]);
  const m = propBindingModel(doc, "b-box")!;
  assert.deepEqual(m.rows.map((r) => r.label), ["Mostrar"]);
  assert.equal(m.rows[0].newBlocker, "Máximo 24 propiedades");
});

test("no aplica: raíz del componente, fuera de componentes, dentro de una instancia", () => {
  const doc = fixture();
  assert.equal(propBindingModel(doc, "btn"), null);
  assert.equal(propBindingModel(doc, "loose"), null);
  assert.equal(propBindingModel(doc, "inst/b-label"), null);
});
