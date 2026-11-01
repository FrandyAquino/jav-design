import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import type { JavDocument } from "../../../../src/core/model/types.ts";
import { applyOps } from "../../../../src/core/operations/ops.ts";
import {
  collapseSlotPath,
  containerChildren,
  doubleClickNext,
  reorderParent,
  slotAwareParent,
  slotZonePick,
} from "../../../../src/editor/features/canvas/slotPick.ts";

/**
 * «Tarjeta» (card) con «Cuerpo» (slot vertical) y «Acciones» (slot libre) dentro de un envoltorio; «Pantalla» con
 * c1 (dos capas en el cuerpo y un texto libre en acciones) y c2 vacía; «Plano» sin slots, en auto layout.
 */
function slotDoc(): JavDocument {
  return applyOps(blankDocument("Slots"), [
    { op: "insert", node: { type: "frame", id: "row", name: "Fila", reusable: true, x: 0, y: 2000, width: 200, height: 32, children: [{ type: "text", id: "row-label", text: "Fila" }] } },
    {
      op: "insert",
      node: {
        type: "frame",
        id: "card",
        name: "Tarjeta",
        reusable: true,
        x: 0,
        y: 0,
        width: 240,
        height: 300,
        layout: "vertical",
        children: [
          { type: "text", id: "card-title", text: "Título" },
          {
            type: "frame",
            id: "card-wrap",
            width: 240,
            height: 200,
            layout: "vertical",
            children: [
              { type: "frame", id: "card-body", name: "Cuerpo", width: 240, height: 120, layout: "horizontal", slot: {} },
              { type: "frame", id: "card-actions", name: "Acciones", width: 240, height: 40, slot: {} },
            ],
          },
        ],
      },
    },
    {
      op: "insert",
      node: {
        type: "frame",
        id: "screen",
        name: "Pantalla",
        x: 1000,
        y: 0,
        width: 400,
        height: 800,
        children: [
          { type: "instance", id: "c1", ref: "card", x: 0, y: 0 },
          { type: "instance", id: "c2", ref: "card", x: 0, y: 400 },
          { type: "frame", id: "plain", name: "Plano", x: 0, y: 700, width: 100, height: 60, layout: "vertical", children: [{ type: "rect", id: "plain-a", width: 10, height: 10 }] },
        ],
      },
    },
    { op: "insert", parent: "c1/card-body", node: { type: "instance", id: "r1", ref: "row" } },
    { op: "insert", parent: "c1/card-actions", node: { type: "text", id: "a1", text: "OK", x: 4, y: 4 } },
    { op: "insert", parent: "c1/card-body", node: { type: "frame", id: "r2", width: 100, height: 20, children: [{ type: "rect", id: "r2-dot", width: 4, height: 4 }] } },
  ]).doc;
}

// Rutas como las da `idPath` en el DOM.
const toR2Dot = ["screen", "c1", "c1/card-wrap", "c1/card-body", "r2", "r2-dot"];
const toEmptyBody = ["screen", "c2", "c2/card-wrap", "c2/card-body"];

test("collapseSlotPath salta los internos entre la instancia y el contenido", () => {
  const doc = slotDoc();
  assert.deepEqual(collapseSlotPath(doc, toR2Dot), ["screen", "c1", "r2", "r2-dot"]);
  assert.deepEqual(collapseSlotPath(doc, ["screen", "c1", "c1/card-wrap", "c1/card-actions", "a1"]), ["screen", "c1", "a1"]);
  // Sin contenido debajo, la ruta queda igual (también en documentos sin slots).
  assert.deepEqual(collapseSlotPath(doc, toEmptyBody), toEmptyBody);
  assert.deepEqual(collapseSlotPath(doc, ["screen", "plain", "plain-a"]), ["screen", "plain", "plain-a"]);
  assert.deepEqual(collapseSlotPath(doc, ["screen", "c1", "c1/card-title"]), ["screen", "c1", "c1/card-title"]);
});

test("collapseSlotPath con una instancia dentro del contenido de otra", () => {
  const doc = applyOps(slotDoc(), [
    { op: "insert", parent: "c2/card-body", node: { type: "instance", id: "inner", ref: "card" } },
    { op: "insert", parent: "inner/card-actions", node: { type: "rect", id: "deep", width: 8, height: 8 } },
  ]).doc;
  const path = ["screen", "c2", "c2/card-wrap", "c2/card-body", "inner", "inner/card-wrap", "inner/card-actions", "deep"];
  assert.deepEqual(collapseSlotPath(doc, path), ["screen", "c2", "inner", "deep"]);
});

test("slotZonePick: clic en la zona vacía de un slot con su instancia elegida", () => {
  const doc = slotDoc();
  assert.equal(slotZonePick(doc, toEmptyBody, ["c2"]), "c2/card-body");
  // Desde un interno o desde otro slot de la misma instancia, también.
  assert.equal(slotZonePick(doc, toEmptyBody, ["c2/card-actions"]), "c2/card-body");
  assert.equal(slotZonePick(doc, toEmptyBody, ["c2/card-title"]), "c2/card-body");
  // Sin la instancia elegida, o con otra, sigue `pick`.
  assert.equal(slotZonePick(doc, toEmptyBody, []), null);
  assert.equal(slotZonePick(doc, toEmptyBody, ["c1"]), null);
  // Lo más profundo no es el slot (contenido, interno o un frame cualquiera).
  assert.equal(slotZonePick(doc, toR2Dot, ["c1"]), null);
  assert.equal(slotZonePick(doc, ["screen", "c1", "c1/card-title"], ["c1"]), null);
  assert.equal(slotZonePick(doc, ["screen", "c1", "c1/card-wrap"], ["c1"]), null);
  assert.equal(slotZonePick(doc, ["screen", "plain"], ["plain"]), null);
});

test("doubleClickNext: de la instancia al contenido de primer nivel, y luego hacia dentro", () => {
  const doc = slotDoc();
  assert.equal(doubleClickNext(doc, toR2Dot, "c1"), "r2");
  assert.equal(doubleClickNext(doc, toR2Dot, "r2"), "r2-dot");
  // Del frame slot interno elegido, a su contenido.
  assert.equal(doubleClickNext(doc, toR2Dot, "c1/card-body"), "r2");
  // En el slot vacío ya elegido se queda.
  assert.equal(doubleClickNext(doc, toEmptyBody, "c2/card-body"), "c2/card-body");
  // Sin nada elegido, o con algo fuera de la ruta, la primera capa (como siempre).
  assert.equal(doubleClickNext(doc, toR2Dot, undefined), "screen");
  assert.equal(doubleClickNext(doc, toR2Dot, "plain"), "screen");
  // Sin slots, lo de siempre: el siguiente de la ruta o, en lo más profundo, la primera.
  assert.equal(doubleClickNext(doc, ["screen", "plain", "plain-a"], "plain"), "plain-a");
  assert.equal(doubleClickNext(doc, ["screen", "plain", "plain-a"], "plain-a"), "screen");
  assert.equal(doubleClickNext(doc, ["screen", "c1", "c1/card-title"], "c1"), "c1/card-title");
});

test("reorderParent: el slot con auto layout es el contenedor; el libre no reordena", () => {
  const doc = slotDoc();
  assert.deepEqual(reorderParent(doc, "r1"), { ref: "c1/card-body", horizontal: true });
  assert.equal(reorderParent(doc, "a1"), null);
  assert.deepEqual(reorderParent(doc, "plain-a"), { ref: "plain", horizontal: false });
  assert.equal(reorderParent(doc, "r2-dot"), null);
  assert.equal(reorderParent(doc, "screen"), null);
});

test("containerChildren: el contenido del slot en orden; si no, los hijos", () => {
  const doc = slotDoc();
  assert.deepEqual(containerChildren(doc, "c1/card-body").map((n) => n.id), ["r1", "r2"]);
  assert.deepEqual(containerChildren(doc, "c1/card-actions").map((n) => n.id), ["a1"]);
  assert.deepEqual(containerChildren(doc, "c2/card-body"), []);
  assert.deepEqual(containerChildren(doc, "plain").map((n) => n.id), ["plain-a"]);
  assert.deepEqual(containerChildren(doc, "nada"), []);
});

test("slotAwareParent: Esc desde el contenido sube a la instancia", () => {
  const doc = slotDoc();
  assert.equal(slotAwareParent(doc, "r1", "c1/card-body"), "c1");
  assert.equal(slotAwareParent(doc, "r2-dot", "r2"), "r2");
  assert.equal(slotAwareParent(doc, "plain-a", "plain"), "plain");
  assert.equal(slotAwareParent(doc, "c1/card-body", "c1/card-wrap"), "c1/card-wrap");
});
