import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavDocument, JavNode } from "../../../../../src/core/model/types.ts";
import { nodesById } from "../../../../../src/editor/features/canvas/cullModel.ts";
import { batches, pixelDeps, pixelsValid, rootAt, TILE_WORLD, tileBox, tilesOf, unionBox } from "../../../../../src/editor/features/canvas/lod/lodModel.ts";

const comp: JavNode = { id: "comp", type: "frame", reusable: true, width: 10, height: 10 };
const inst: JavNode = { id: "root", type: "frame", children: [{ id: "i", type: "instance", ref: "comp" } as JavNode] };
const plain: JavNode = { id: "plain", type: "frame", fill: "$color" };
const doc = { format: "jav", version: 2, name: "d", variables: {}, themes: undefined, pages: [{ id: "p", name: "P", children: [comp, inst, plain] }], meta: {} } as unknown as JavDocument;

test("los píxeles caducan con el nodo, un componente usado, las variables o las fuentes", () => {
  const byId = nodesById(doc);
  const d = pixelDeps(doc, inst, byId);
  assert.equal(pixelsValid(d, doc, inst, byId), true);
  assert.equal(pixelsValid(d, doc, { ...inst }, byId), false, "otro nodo (identidad)");
  const doc2 = { ...doc, pages: [{ ...doc.pages[0]!, children: [{ ...comp, fill: "#f00" }, inst, plain] }] } as JavDocument;
  assert.equal(pixelsValid(d, doc2, inst, nodesById(doc2)), false, "cambió el componente");
  // A diferencia de la geometría, cualquier cambio de variables invalida (puede ser un color).
  const p = pixelDeps(doc, plain, byId);
  assert.equal(pixelsValid(p, { ...doc, variables: { color: { type: "color", value: "#000" } } } as unknown as JavDocument, plain, byId), false);
  assert.equal(pixelsValid(p, { ...doc, fonts: [] } as unknown as JavDocument, plain, byId), false);
  assert.equal(pixelsValid(p, { ...doc, name: "otro" } as JavDocument, plain, byId), true, "lo que no se pinta no invalida");
});

test("un componente que faltaba y aparece invalida", () => {
  const ghost: JavNode = { id: "g", type: "frame", children: [{ id: "gi", type: "instance", ref: "nada" } as JavNode] };
  const d0 = { ...doc, pages: [{ ...doc.pages[0]!, children: [ghost] }] } as JavDocument;
  const deps = pixelDeps(d0, ghost, nodesById(d0));
  assert.deepEqual(deps.missing, ["nada"]);
  const d1 = { ...d0, pages: [{ ...d0.pages[0]!, children: [ghost, { id: "nada", type: "frame", reusable: true } as JavNode] }] } as JavDocument;
  assert.equal(pixelsValid(deps, d1, ghost, nodesById(d1)), false);
});

test("teselas: una caja toca las teselas que cubre, sin contar el borde derecho exacto", () => {
  assert.deepEqual(tilesOf({ x: 0, y: 0, w: TILE_WORLD, h: TILE_WORLD }), ["0,0"]);
  assert.deepEqual(tilesOf({ x: TILE_WORLD - 1, y: -1, w: 2, h: 2 }), ["0,-1", "1,-1", "0,0", "1,0"]);
  assert.deepEqual(tileBox("-1,2"), { x: -TILE_WORLD, y: 2 * TILE_WORLD, w: TILE_WORLD, h: TILE_WORLD });
});

test("lotes en orden de lectura y unión de cajas", () => {
  const items = [{ id: "b", box: { x: 50, y: 0, w: 1, h: 1 } }, { id: "c", box: { x: 0, y: 10, w: 1, h: 1 } }, { id: "a", box: { x: 0, y: 0, w: 1, h: 1 } }];
  assert.deepEqual(batches(items, 2).map((b) => b.map((i) => i.id)), [["a", "b"], ["c"]]);
  assert.deepEqual(unionBox(items.map((i) => i.box)), { x: 0, y: 0, w: 51, h: 11 });
  assert.equal(unionBox([]), null);
});

test("la raíz bajo el puntero es la última pintada", () => {
  const boxes = new Map([["a", { x: 0, y: 0, w: 10, h: 10 }], ["b", { x: 5, y: 5, w: 10, h: 10 }]]);
  assert.equal(rootAt(["a", "b"], boxes, 6, 6), "b");
  assert.equal(rootAt(["b", "a"], boxes, 6, 6), "a");
  assert.equal(rootAt(["a", "b"], boxes, 1, 1), "a");
  assert.equal(rootAt(["a", "b"], boxes, 20, 20), null);
});
