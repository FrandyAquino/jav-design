import assert from "node:assert/strict";
import { test } from "node:test";
import { starterDocument } from "../../../../src/core/library/starter.ts";
import type { JavDocument } from "../../../../src/core/model/types.ts";
import { applyOps } from "../../../../src/core/operations/ops.ts";
import type { Op } from "../../../../src/core/operations/ops.ts";
import { buildMenu, type MenuItem } from "../../../../src/editor/features/canvas/contextMenuModel.ts";
import { slotItems } from "../../../../src/editor/features/canvas/slotMenu.ts";
import { locate } from "../../../../src/core/model/tree.ts";

const run = (doc: JavDocument, ops: Op[]) => applyOps(doc, ops).doc;
const noParent = () => null;
const item = (sections: MenuItem[][], action: MenuItem["action"]) => sections.flat().find((i) => i.action === action);

function fixture(): JavDocument {
  return run(starterDocument(), [
    {
      op: "insert",
      parent: null,
      node: {
        id: "card",
        type: "frame",
        name: "Tarjeta",
        reusable: true,
        layout: "vertical",
        children: [{ id: "card-body", type: "frame", name: "Cuerpo", width: "fill", height: 80 }],
      },
    },
    { op: "insert", parent: null, node: { id: "row", type: "frame", name: "Fila", reusable: true, width: 100, height: 20 } },
    { op: "insert", parent: null, node: { id: "c1", type: "instance", ref: "card" } },
    { op: "insert", parent: null, node: { id: "plain", type: "frame", name: "Suelto", width: 50, height: 50 } },
  ]);
}

const nodeOf = (doc: JavDocument, id: string) => locate(doc, id)?.node ?? null;

test("frame dentro de un componente: «Convertir en slot» activo", () => {
  const doc = fixture();
  const items = slotItems(doc, nodeOf(doc, "card-body"));
  assert.deepEqual(items, [{ action: "makeSlot", label: "Convertir en slot", disabled: undefined }]);
});

test("con hijos: desactivada con el motivo de slotProblem", () => {
  const doc = run(fixture(), [{ op: "insert", parent: "card-body", node: { id: "x", type: "rect", width: 5, height: 5 } }]);
  assert.equal(slotItems(doc, nodeOf(doc, "card-body"))[0].disabled, "Vacía el frame: el contenido del slot lo pone cada instancia");
});

test("frame slot: «Quitar slot»; bloqueado si una instancia lo rellena", () => {
  let doc = run(fixture(), [{ op: "update", id: "card-body", props: { slot: {} } }]);
  assert.deepEqual(slotItems(doc, nodeOf(doc, "card-body")), [{ action: "removeSlot", label: "Quitar slot", disabled: undefined }]);
  doc = run(doc, [{ op: "insert", parent: "c1/card-body", node: { id: "r1", type: "instance", ref: "row" } }]);
  assert.equal(slotItems(doc, nodeOf(doc, "card-body"))[0].disabled, "1 instancia tiene contenido en «Cuerpo»; vacíala antes");
});

test("fuera de componentes, raíz del componente, texto y nada: no aparece", () => {
  const doc = fixture();
  assert.deepEqual(slotItems(doc, nodeOf(doc, "plain")), []);
  assert.deepEqual(slotItems(doc, nodeOf(doc, "card")), []);
  assert.deepEqual(slotItems(doc, nodeOf(doc, "c1")), []);
  assert.deepEqual(slotItems(doc, null), []);
});

test("buildMenu: las entradas salen en la sección de componente, solo con una capa", () => {
  const doc = fixture();
  const menu = buildMenu(doc, ["card-body"], noParent, true);
  assert.equal(item(menu, "makeSlot")?.label, "Convertir en slot");
  assert.equal(item(menu, "removeSlot"), undefined);
  assert.ok(menu.find((s) => s.some((i) => i.action === "makeSlot"))!.some((i) => i.action === "makeComponent"));
  assert.equal(item(buildMenu(doc, ["plain"], noParent, true), "makeSlot"), undefined);
  assert.equal(item(buildMenu(doc, ["card-body", "card"], noParent, true), "makeSlot"), undefined);
  assert.equal(item(buildMenu(doc, ["c1/card-body"], () => "c1", true), "makeSlot"), undefined, "interno de instancia: sin acciones");
  const slotDoc = run(doc, [{ op: "update", id: "card-body", props: { slot: {} } }]);
  assert.equal(item(buildMenu(slotDoc, ["card-body"], noParent, true), "removeSlot")?.label, "Quitar slot");
  assert.equal(item(buildMenu(slotDoc, ["card-body"], noParent, true), "makeSlot"), undefined);
});
