import assert from "node:assert/strict";
import { test } from "node:test";
import { canContain, clickTarget, dropTarget, type Rect } from "../../../src/core/library/catalog.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";

/** «Tarjeta» con «Cuerpo» (vertical, con dos filas en c1) y «Acciones» (libre); «Fila» sin slots. */
function fixture(): JavDocument {
  return applyOps(blankDocument("Slots"), [
    { op: "insert", node: { type: "frame", id: "row", name: "Fila", reusable: true, x: 0, y: 2000, width: 200, height: 32 } },
    {
      op: "insert",
      node: {
        type: "frame",
        id: "card",
        name: "Tarjeta",
        reusable: true,
        width: 240,
        height: 300,
        layout: "vertical",
        children: [
          { type: "text", id: "card-title", text: "Título" },
          { type: "frame", id: "card-body", name: "Cuerpo", width: 240, height: 120, layout: "vertical", slot: {} },
          { type: "frame", id: "card-actions", name: "Acciones", width: 240, height: 40, slot: {} },
        ],
      },
    },
    { op: "insert", node: { type: "frame", id: "screen", name: "Pantalla", x: 1000, width: 400, height: 800, children: [{ type: "instance", id: "c1", ref: "card", x: 0, y: 0 }] } },
    { op: "insert", parent: "c1/card-body", node: { type: "frame", id: "b1", width: 240, height: 40 } },
    { op: "insert", parent: "c1/card-body", node: { type: "frame", id: "b2", width: 240, height: 40 } },
  ]).doc;
}

const RECTS: Record<string, Rect> = {
  screen: { x: 1000, y: 0, w: 400, h: 800 },
  c1: { x: 1000, y: 0, w: 240, h: 300 },
  "c1/card-body": { x: 1000, y: 20, w: 240, h: 120 },
  "c1/card-actions": { x: 1000, y: 140, w: 240, h: 40 },
  b1: { x: 1000, y: 20, w: 240, h: 40 },
  b2: { x: 1000, y: 60, w: 240, h: 40 },
  card: { x: 0, y: 0, w: 240, h: 300 },
  "card-body": { x: 0, y: 20, w: 240, h: 120 },
  "card-actions": { x: 0, y: 140, w: 240, h: 40 },
};
const rectOf = (id: string) => RECTS[id] ?? null;
const SIZE = { w: 40, h: 20 };

test("canContain: un slot de instancia sí, uno del componente o un interno no", () => {
  const doc = fixture();
  assert.equal(canContain(doc, "c1/card-body", "row"), true);
  assert.equal(canContain(doc, "c1/card-title"), false);
  assert.equal(canContain(doc, "card-body"), false);
  assert.equal(canContain(doc, "c1/nada"), false);
  assert.equal(canContain(doc, "c1/card-body/x"), false);
});

test("dropTarget sobre un slot libre de una instancia: inst/slot con x/y relativos al frame slot", () => {
  const doc = fixture();
  const target = dropTarget(doc, ["screen", "c1", "c1/card-actions"], { x: 1100, y: 160 }, SIZE, rectOf, "row");
  assert.deepEqual(target, { parent: "c1/card-actions", x: 80, y: 10 });
});

test("dropTarget sobre un slot en auto layout: inst/slot con el índice dentro del slot", () => {
  const doc = fixture();
  const target = dropTarget(doc, ["screen", "c1", "c1/card-body", "b2"], { x: 1100, y: 65 }, SIZE, rectOf);
  assert.equal(target.parent, "b2");
  const slot = dropTarget(doc, ["screen", "c1", "c1/card-body"], { x: 1100, y: 65 }, SIZE, rectOf, "row");
  assert.equal(slot.parent, "c1/card-body");
  assert.equal(slot.index, 1);
  const end = dropTarget(doc, ["screen", "c1", "c1/card-body"], { x: 1100, y: 130 }, SIZE, rectOf, "row");
  assert.equal(end.parent, "c1/card-body");
  assert.equal(end.index, undefined);
  // Y el lote resultante cae en ese sitio del slot.
  const after = applyOps(doc, [{ op: "insert", parent: slot.parent, index: slot.index, node: { type: "instance", id: "new", ref: "row" } }]).doc;
  const c1 = after.pages[0]!.children.find((n) => n.id === "screen")!.children![0]!;
  assert.deepEqual(c1.children?.map((c) => c.id), ["b1", "new", "b2"]);
});

test("dropTarget sobre un slot del componente: sigue al contenedor de fuera", () => {
  const doc = fixture();
  const target = dropTarget(doc, ["card", "card-body"], { x: 50, y: 60 }, SIZE, rectOf, "row");
  assert.notEqual(target.parent, "card-body");
  assert.equal(target.parent, "card");
});

test("clickTarget: con un slot de instancia seleccionado, dentro; con contenido, tras él en su slot", () => {
  const doc = fixture();
  assert.deepEqual(clickTarget(doc, ["c1/card-actions"], { x: 1100, y: 160 }, SIZE, rectOf, "row"), { parent: "c1/card-actions", x: 80, y: 10 });
  const afterB1 = clickTarget(doc, ["b1"], { x: 0, y: 0 }, SIZE, rectOf, "row");
  // b1 es un frame: se inserta dentro de él.
  assert.equal(afterB1.parent, "b1");
  const withText = applyOps(doc, [{ op: "insert", parent: "c1/card-body", index: 0, node: { type: "text", id: "t0", text: "x" } }]).doc;
  assert.deepEqual(clickTarget(withText, ["t0"], { x: 0, y: 0 }, SIZE, rectOf, "row"), { parent: "c1/card-body", index: 1 });
});
