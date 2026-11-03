import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import { locate } from "../../../../src/core/model/tree.ts";
import type { JavDocument } from "../../../../src/core/model/types.ts";
import { applyOps, type Op } from "../../../../src/core/operations/ops.ts";
import { buildMenu, type MenuItem } from "../../../../src/editor/features/canvas/contextMenuModel.ts";
import { componentVariantItems } from "../../../../src/editor/features/canvas/variantMenu.ts";

const run = (doc: JavDocument, ops: Op[]) => applyOps(doc, ops).doc;
const node = (doc: JavDocument, id: string) => locate(doc, id)?.node ?? null;
const item = (sections: MenuItem[][], action: MenuItem["action"]) => sections.flat().find((i) => i.action === action);

function fixture(): JavDocument {
  return run(blankDocument("M"), [
    { op: "insert", node: { id: "a", type: "frame", name: "A", reusable: true, width: 10, height: 10, children: [{ id: "a-t", type: "text", text: "Hola" }, { id: "a-i", type: "instance", ref: "c" }] } },
    { op: "insert", node: { id: "b", type: "frame", name: "B", reusable: true, x: 50, width: 10, height: 10 } },
    { op: "insert", node: { id: "c", type: "frame", name: "C", reusable: true, x: 100, width: 10, height: 10 } },
    { op: "insert", node: { id: "box", type: "frame", name: "Caja", x: 200, width: 100, height: 100, children: [{ id: "d", type: "frame", name: "D", reusable: true }] } },
    { op: "insert", node: { id: "plain", type: "frame", x: 400, width: 10, height: 10 } },
    { op: "insert", node: { id: "inst", type: "instance", ref: "b", x: 500, propValues: {} } },
  ]);
}

test("≥ 2 componentes: «Combinar como variantes» con motivos", () => {
  const doc = fixture();
  assert.deepEqual(componentVariantItems(doc, null, ["a", "b"]), [{ action: "combineVariants", label: "Combinar como variantes", disabled: undefined }]);
  assert.equal(componentVariantItems(doc, null, ["a", "d"])[0].disabled, "Elige componentes del mismo contenedor");
  const set = run(doc, [{ op: "insert", node: { id: "set", type: "frame", x: 800, variantSet: { axes: [{ id: "v", name: "V", values: ["c"] }] } } }, { op: "move", id: "c", parent: "set" }, { op: "update", id: "c", props: { variant: { v: "c" }, x: null } }]);
  assert.equal(componentVariantItems(set, null, ["a", "c"])[0].disabled, "Elige componentes que no estén ya en un conjunto");
  // Con algo que no es componente no aparece.
  assert.deepEqual(componentVariantItems(doc, null, ["a", "plain"]), []);
});

test("un componente suelto o una variante: «Añadir variante»", () => {
  const doc = fixture();
  assert.deepEqual(componentVariantItems(doc, node(doc, "b"), ["b"]), [{ action: "addVariant", label: "Añadir variante", disabled: undefined }]);
  assert.deepEqual(componentVariantItems(doc, node(doc, "plain"), ["plain"]), []);
});

test("capa dentro de un componente: crear propiedades según el tipo", () => {
  const doc = fixture();
  assert.deepEqual(componentVariantItems(doc, node(doc, "a-t"), ["a-t"]).map((i) => i.label), ["Crear propiedad de visibilidad", "Crear propiedad de texto"]);
  assert.deepEqual(componentVariantItems(doc, node(doc, "a-i"), ["a-i"]).map((i) => [i.label, i.disabled]), [
    ["Crear propiedad de visibilidad", undefined],
    ["Crear propiedad de intercambio", undefined],
  ]);
  const changed = run(doc, [{ op: "update", id: "a-i", props: { opacity: 0.5 } }]);
  assert.equal(componentVariantItems(changed, node(changed, "a-i"), ["a-i"])[1].disabled, "Quita sus cambios propios para hacerla intercambiable");
});

test("menú completo: entradas en la sección de componente y «Restablecer cambios» con valores", () => {
  let doc = fixture();
  const sections = buildMenu(doc, ["a", "b"], () => null, true);
  assert.ok(item(sections, "combineVariants"));
  assert.equal(item(buildMenu(doc, ["inst"], () => null, true), "resetInstance")?.disabled, "La instancia no tiene cambios");
  doc = run(doc, [{ op: "update", id: "b", props: { componentProps: [{ id: "show", name: "Mostrar", type: "boolean", default: true }] } }, { op: "update", id: "inst", props: { propValues: { show: false } } }]);
  assert.equal(item(buildMenu(doc, ["inst"], () => null, true), "resetInstance")?.disabled, undefined);
});
