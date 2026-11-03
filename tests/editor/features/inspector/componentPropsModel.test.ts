import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import type { JavDocument } from "../../../../src/core/model/types.ts";
import { applyOps, type Op } from "../../../../src/core/operations/ops.ts";
import { ADD_PROP_ITEMS, NO_PROPS_NOTE, boundLabel, componentPropsModel, withPreferred, withoutPreferred } from "../../../../src/editor/features/inspector/componentPropsModel.ts";

const run = (doc: JavDocument, ops: Op[]) => applyOps(doc, ops).doc;

function fixture(): JavDocument {
  return run(blankDocument("P"), [
    { op: "insert", node: { id: "ico-a", type: "frame", name: "Flecha", reusable: true, width: 16, height: 16 } },
    { op: "insert", node: { id: "ico-b", type: "frame", name: "Corazón", reusable: true, x: 40, width: 16, height: 16 } },
    {
      op: "insert",
      node: {
        id: "card",
        type: "frame",
        name: "Tarjeta",
        reusable: true,
        x: 100,
        componentProps: [
          { id: "show", name: "Mostrar icono", type: "boolean", default: true },
          { id: "label", name: "Etiqueta", type: "text", default: "Hola" },
          { id: "icon", name: "Icono", type: "swap", default: "ico-a", preferred: ["ico-b"] },
        ],
        children: [
          { id: "c-icon", type: "instance", ref: "ico-a", bind: { visible: "show", ref: "icon" } },
          { id: "c-label", type: "text", text: "Hola", bind: { text: "label" } },
          { id: "c-label2", type: "text", text: "Hola", bind: { text: "label" } },
        ],
      },
    },
    { op: "insert", node: { id: "empty", type: "frame", name: "Vacío", reusable: true, x: 300 } },
  ]);
}

test("filas por propiedad con capas vinculadas", () => {
  const m = componentPropsModel(fixture(), "card");
  assert.ok(m);
  assert.equal(m.title, "Propiedades");
  assert.deepEqual(m.rows.map((r) => [r.id, r.type, r.name, r.bound]), [
    ["show", "boolean", "Mostrar icono", "1 capa vinculada"],
    ["label", "text", "Etiqueta", "2 capas vinculadas"],
    ["icon", "swap", "Icono", "1 capa vinculada"],
  ]);
  assert.equal(m.emptyNote, null);
  assert.deepEqual(m.addBlockers, { boolean: null, text: null, swap: null });
});

test("intercambio: actual, Preferidos/Todos sin el dueño y añadir preferido", () => {
  const swap = componentPropsModel(fixture(), "card")!.rows[2].swap!;
  assert.deepEqual(swap.current, { id: "ico-a", name: "Flecha", missing: false });
  assert.deepEqual(swap.preferred.map((c) => c.id), ["ico-b"]);
  assert.deepEqual(swap.others.map((c) => c.id), ["ico-a", "empty"]);
  assert.deepEqual(swap.preferredRows, [{ id: "ico-b", name: "Corazón", missing: false }]);
  assert.deepEqual(swap.addChoices.map((c) => c.id), ["ico-a", "empty"]);
  assert.equal(swap.addBlocker, null);
});

test("sin propiedades: nota; intercambio bloqueado sin otros componentes", () => {
  const m = componentPropsModel(fixture(), "empty");
  assert.equal(m?.emptyNote, NO_PROPS_NOTE);
  const lonely = run(blankDocument("S"), [{ op: "insert", node: { id: "only", type: "frame", name: "Único", reusable: true } }]);
  assert.equal(componentPropsModel(lonely, "only")?.addBlockers.swap, "No hay otros componentes en el documento");
});

test("tope de 24 propiedades", () => {
  const props = Array.from({ length: 24 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, type: "boolean", default: true }));
  const doc = run(fixture(), [{ op: "update", id: "empty", props: { componentProps: props } }]);
  assert.equal(componentPropsModel(doc, "empty")?.addBlocker, "Máximo 24 propiedades");
});

test("no aplica en una variante, un frame normal ni una capa", () => {
  const doc = run(fixture(), [
    { op: "insert", node: { id: "set", type: "frame", x: 600, variantSet: { axes: [{ id: "size", name: "Tamaño", values: ["sm"] }] }, children: [{ id: "v1", type: "frame", reusable: true, variant: { size: "sm" } }] } },
  ]);
  assert.equal(componentPropsModel(doc, "v1"), null);
  assert.equal(componentPropsModel(doc, "c-label"), null);
  assert.ok(componentPropsModel(doc, "set"));
});

test("copy y ayudantes", () => {
  assert.deepEqual(ADD_PROP_ITEMS.map((i) => i.label), ["Booleana (mostrar u ocultar)", "Texto", "Intercambio de instancia"]);
  assert.deepEqual([boundLabel(0), boundLabel(1), boundLabel(2)], ["Sin capas vinculadas", "1 capa vinculada", "2 capas vinculadas"]);
  assert.deepEqual(withPreferred(["a"], "b"), ["a", "b"]);
  assert.deepEqual(withPreferred(["a"], "a"), ["a"]);
  assert.deepEqual(withPreferred(Array.from({ length: 8 }, (_, i) => `x${i}`), "y").length, 8);
  assert.deepEqual(withoutPreferred(["a", "b"], "a"), ["b"]);
});
