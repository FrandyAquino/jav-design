import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import { locate } from "../../../../src/core/model/tree.ts";
import { applyOps, type Op } from "../../../../src/core/operations/ops.ts";
import { adoptOps, layersAround } from "../../../../src/editor/features/canvas/frameAround.ts";

const rect = (id: string, x: number, extra = {}): Op => ({ op: "insert", parent: null, node: { id, type: "rect", x, y: 20, width: 40, height: 40, ...extra } });

test("un frame dibujado alrededor adopta las capas que caben enteras, en su sitio y su orden", () => {
  const doc = applyOps(blankDocument("A"), [rect("a", 20), rect("b", 80), rect("medio", 180), rect("candado", 20, { locked: true }), rect("oculta", 20, { visible: false }), rect("fuera", 500)]).doc;
  const page = doc.pages[0]!.id, box = { x: 10, y: 10, w: 200, h: 100 };
  const layers = layersAround(doc, page, null, box, () => undefined);
  assert.deepEqual(layers.layers.map((n) => n.id), ["a", "b"]);
  const next = applyOps(doc, [{ op: "insert", parent: null, node: { id: "f", type: "frame", x: 10, y: 10, width: 200, height: 100 } }, ...adoptOps(layers, "f", box)]).doc;
  assert.deepEqual(locate(next, "f")!.node.children!.map((n) => [n.id, n.x, n.y]), [["a", 10, 10], ["b", 70, 10]]);
});

test("la caja medida manda sobre el tamaño del documento, y dentro de un frame solo cuentan sus hijas", () => {
  const doc = applyOps(blankDocument("A"), [{ op: "insert", parent: null, node: { id: "p", type: "frame", width: 400, height: 300, children: [{ id: "t", type: "text", x: 20, y: 20, text: "Hola" }] } }, rect("suelta", 20)]).doc;
  const page = doc.pages[0]!.id, box = { x: 0, y: 0, w: 100, h: 60 };
  assert.deepEqual(layersAround(doc, page, "p", box, () => ({ w: 60, h: 20 })).layers.map((n) => n.id), ["t"]);
  assert.deepEqual(layersAround(doc, page, "p", box, () => ({ w: 160, h: 20 })).layers, []);
});

test("un frame web responsive se queda en la raíz y no impide crear el nuevo", () => {
  const doc = applyOps(blankDocument("A"), [rect("a", 20), { op: "insert", parent: null, node: { id: "web", type: "frame", x: 60, y: 20, width: 100, height: 40, responsive: { enabled: true } } }]).doc;
  assert.deepEqual(layersAround(doc, doc.pages[0]!.id, null, { x: 0, y: 0, w: 300, h: 200 }, () => undefined).layers.map((n) => n.id), ["a"]);
});

test("una capa girada cuenta por lo que se ve, y una instancia sin posición por la de su componente", () => {
  const doc = applyOps(blankDocument("A"), [
    rect("girada", 20, { width: 100, height: 20, y: 60, rotation: 90 }),
    { op: "insert", parent: null, node: { id: "comp", type: "frame", reusable: true, x: 300, y: 90, width: 20, height: 20 } },
    { op: "insert", parent: null, node: { id: "inst", type: "instance", ref: "comp" } },
  ]).doc;
  const page = doc.pages[0]!.id;
  assert.deepEqual(layersAround(doc, page, null, { x: 55, y: 15, w: 30, h: 110 }, () => undefined).layers.map((n) => n.id), ["girada"]);
  assert.deepEqual(layersAround(doc, page, null, { x: 10, y: 50, w: 120, h: 40 }, () => undefined).layers, []);
  assert.deepEqual(layersAround(doc, page, null, { x: 290, y: 80, w: 50, h: 50 }, () => undefined).layers.map((n) => [n.id, n.x, n.y]), [["comp", 300, 90], ["inst", 300, 90]]);
});

test("si alguien se llevó la capa a otro frame entretanto, el lote se rechaza y se queda allí", () => {
  const doc = applyOps(blankDocument("A"), [rect("a", 20), { op: "insert", parent: null, node: { id: "otro", type: "frame", x: 900, y: 0, width: 100, height: 100 } }]).doc;
  const box = { x: 0, y: 0, w: 100, h: 100 }, adopt = adoptOps(layersAround(doc, doc.pages[0]!.id, null, box, () => undefined), "f", box);
  const moved = applyOps(doc, [{ op: "move", id: "a", parent: "otro" }]).doc;
  assert.throws(() => applyOps(moved, [{ op: "insert", parent: null, node: { id: "f", type: "frame", width: 100, height: 100 } }, ...adopt]), /Otra persona movió/);
});

test("si alguien movió la capa sin sacarla de su sitio, el lote se rechaza en vez de devolverla", () => {
  const doc = applyOps(blankDocument("A"), [rect("a", 20)]).doc;
  const box = { x: 0, y: 0, w: 100, h: 100 }, adopt = adoptOps(layersAround(doc, doc.pages[0]!.id, null, box, () => undefined), "f", box);
  const moved = applyOps(doc, [{ op: "update", id: "a", props: { x: 500 } }]).doc;
  assert.throws(() => applyOps(moved, [{ op: "insert", parent: null, node: { id: "f", type: "frame", width: 100, height: 100 } }, ...adopt]), /Otra persona movió/);
});

test("una instancia con sitio y tamaño propios hereda el giro de su componente", () => {
  const doc = applyOps(blankDocument("A"), [
    { op: "insert", parent: null, node: { id: "comp", type: "frame", reusable: true, x: 900, y: 0, width: 100, height: 20, rotation: 90 } },
    { op: "insert", parent: null, node: { id: "inst", type: "instance", ref: "comp", x: 20, y: 60, width: 100, height: 20 } },
  ]).doc;
  assert.deepEqual(layersAround(doc, doc.pages[0]!.id, null, { x: 10, y: 50, w: 120, h: 40 }, () => undefined).layers, []);
});

test("una instancia que hereda el sitio se comprueba con el que hereda, también con esa única condición", () => {
  const doc = applyOps(blankDocument("A"), [
    { op: "insert", parent: null, node: { id: "comp", type: "frame", reusable: true, x: 25, y: 20, width: 30, height: 20 } },
    { op: "insert", parent: null, node: { id: "inst", type: "instance", ref: "comp" } },
  ]).doc;
  const around = layersAround(doc, doc.pages[0]!.id, null, { x: 0, y: 0, w: 100, h: 100 }, () => undefined);
  const inst = around.layers.find((n) => n.id === "inst")!;
  assert.equal(inst.x, 25);
  const frame = { op: "insert" as const, parent: null, node: { id: "f", type: "frame", width: 100, height: 100 } };
  const alone = { op: "move" as const, id: "inst", parent: "f", expectedGeometry: inst.geometry };
  assert.doesNotThrow(() => applyOps(doc, [frame, alone]));
  const moved = applyOps(doc, [{ op: "update", id: "comp", props: { x: 500 } }]).doc;
  assert.throws(() => applyOps(moved, [frame, alone]), /Otra persona movió/);
});
