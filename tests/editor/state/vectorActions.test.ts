import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { collectIds } from "../../../src/core/model/tree.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { booleanPlacement, booleanResultIn } from "../../../src/editor/state/vectorActions.ts";

// Selección del resultado de una booleana: solo la actualización que la aplica, en el sitio esperado.

function seed(): JavDocument {
  const ops: Op[] = [
    {
      op: "insert",
      parent: null,
      node: {
        id: "f",
        type: "frame",
        width: 400,
        height: 400,
        children: [
          { id: "a", type: "rect", x: 0, y: 0, width: 100, height: 100 },
          { id: "z", type: "rect", x: 300, y: 300, width: 20, height: 20 },
          { id: "b", type: "rect", x: 50, y: 50, width: 100, height: 100 },
        ],
      },
    },
  ];
  return applyOps(blankDocument("Prueba"), ops).doc;
}

const page = (doc: JavDocument) => doc.pages[0]!.id;

test("booleanPlacement: padre del de abajo e índice del de arriba menos los que se van", () => {
  const doc = seed();
  assert.deepEqual(booleanPlacement(doc, ["b", "a"]), { operands: ["a", "b"], parentId: "f", page: page(doc), index: 1 });
  assert.equal(booleanPlacement(doc, ["a", "nope"]), null);
});

test("booleanResultIn: encuentra el path de la booleana en su índice", () => {
  const prev = seed();
  const placement = booleanPlacement(prev, ["a", "b"])!;
  const before = new Set(collectIds(prev));
  const next = applyOps(prev, [{ op: "boolean", operation: "union", ids: ["a", "b"] }], { page: page(prev) }).doc;
  const id = booleanResultIn(prev, next, placement, before);
  assert.ok(typeof id === "string" && id !== "gone" && !before.has(id));
});

test("booleanResultIn: un path de otro agente sin borrar los operandos no cuenta", () => {
  const prev = seed();
  const placement = booleanPlacement(prev, ["a", "b"])!;
  const before = new Set(collectIds(prev));
  const path: Op = {
    op: "insert",
    parent: "f",
    index: 1,
    node: { id: "p", type: "path", width: 10, height: 10, paths: [{ points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], closed: true }] },
  };
  const next = applyOps(prev, [path], { page: page(prev) }).doc;
  assert.equal(booleanResultIn(prev, next, placement, before), null);
});

test("booleanResultIn: operandos borrados por otro cambio sin resultado en su sitio → gone", () => {
  const prev = seed();
  const placement = booleanPlacement(prev, ["a", "b"])!;
  const before = new Set(collectIds(prev));
  const next = applyOps(prev, [{ op: "delete", id: "a" }, { op: "delete", id: "b" }], { page: page(prev) }).doc;
  assert.equal(booleanResultIn(prev, next, placement, before), "gone");
});
