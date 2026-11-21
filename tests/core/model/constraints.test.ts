import assert from "node:assert/strict";
import { test } from "node:test";
import { constrainBox, constraintPatches, type Size2 } from "../../../src/core/model/constraints.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

const docOf = (...children: JavNode[]): JavDocument => ({
  format: "jav",
  version: 2,
  name: "t",
  variables: {},
  pages: [{ id: "p", name: "P", children }],
  meta: { createdWith: "Jav Design", createdAt: "", updatedAt: "" },
});

const FROM: Size2 = { w: 400, h: 300 };
const TO: Size2 = { w: 500, h: 360 };
const none = () => null;
const box = { x: 40, y: 30, w: 100, h: 50 };
const sized = { w: true, h: true };

test("constrainBox: tabla D6 por constraint (400×300 → 500×360)", () => {
  assert.deepEqual(constrainBox(box, "left", "top", FROM, TO, sized), box);
  assert.deepEqual(constrainBox(box, "right", "bottom", FROM, TO, sized), { x: 140, y: 90, w: 100, h: 50 });
  assert.deepEqual(constrainBox(box, "center", "center", FROM, TO, sized), { x: 90, y: 60, w: 100, h: 50 });
  assert.deepEqual(constrainBox(box, "stretch", "stretch", FROM, TO, sized), { x: 40, y: 30, w: 200, h: 110 });
  assert.deepEqual(constrainBox(box, "scale", "scale", FROM, TO, sized), { x: 50, y: 36, w: 125, h: 60 });
});

test("constrainBox: sin tamaño numérico, stretch = left y scale solo escala la posición", () => {
  const no = { w: false, h: false };
  assert.deepEqual(constrainBox(box, "stretch", "stretch", FROM, TO, no), box);
  assert.deepEqual(constrainBox(box, "scale", "scale", FROM, TO, no), { x: 50, y: 36, w: 100, h: 50 });
});

test("constrainBox: P = 0 con scale se comporta como left; nunca baja de 1", () => {
  assert.deepEqual(constrainBox(box, "scale", "scale", { w: 0, h: 0 }, TO, sized), box);
  assert.deepEqual(constrainBox(box, "stretch", "top", FROM, { w: 200, h: 300 }, sized), { ...box, w: 1 });
});

test("constraintPatches: un hijo por constraint, solo claves que cambian", () => {
  const kids: JavNode[] = [
    { id: "l", type: "rect", x: 40, y: 30, width: 100, height: 50 },
    { id: "r", type: "rect", x: 40, y: 30, width: 100, height: 50, constraintX: "right", constraintY: "bottom" },
    { id: "c", type: "rect", x: 40, y: 30, width: 100, height: 50, constraintX: "center", constraintY: "center" },
    { id: "s", type: "rect", x: 40, y: 30, width: 100, height: 50, constraintX: "stretch", constraintY: "stretch" },
    { id: "k", type: "rect", x: 40, y: 30, width: 100, height: 50, constraintX: "scale", constraintY: "scale" },
  ];
  const doc = docOf({ id: "f", type: "frame", x: 0, y: 0, width: 400, height: 300, children: kids });
  assert.deepEqual(constraintPatches(doc, "f", FROM, TO, none), {
    r: { x: 140, y: 90 },
    c: { x: 90, y: 60 },
    s: { width: 200, height: 110 },
    k: { x: 50, y: 36, width: 125, height: 60 },
  });
});

test("constraintPatches: hug/fill solo cambian la posición; se usa el tamaño medido", () => {
  const doc = docOf({
    id: "f",
    type: "frame",
    width: 400,
    height: 300,
    children: [
      { id: "h", type: "text", x: 40, y: 30, width: "hug", height: "hug", constraintX: "stretch", constraintY: "scale" },
      { id: "r", type: "text", x: 40, y: 30, width: "hug", height: "hug", constraintX: "right" },
    ],
  });
  const sizes: Record<string, Size2> = { h: { w: 80, h: 20 }, r: { w: 80, h: 20 } };
  assert.deepEqual(constraintPatches(doc, "f", FROM, TO, (id) => sizes[id] ?? null), { h: { y: 36 }, r: { x: 140 } });
});

test("constraintPatches: sizeOf null y sin números → se salta", () => {
  const doc = docOf({
    id: "f",
    type: "frame",
    width: 400,
    height: 300,
    children: [{ id: "h", type: "text", x: 40, y: 30, width: "hug", constraintX: "right" }],
  });
  assert.deepEqual(constraintPatches(doc, "f", FROM, TO, none), {});
});

test("constraintPatches: stretch recortado por maxWidth mantiene el borde izquierdo", () => {
  const doc = docOf({
    id: "f",
    type: "frame",
    width: 400,
    height: 300,
    children: [{ id: "s", type: "rect", x: 40, y: 30, width: 100, height: 50, constraintX: "stretch", maxWidth: 150 }],
  });
  assert.deepEqual(constraintPatches(doc, "f", FROM, TO, none), { s: { width: 150 } });
});

test("constraintPatches: girado 90° con right mantiene la distancia del centro al borde", () => {
  const doc = docOf({
    id: "f",
    type: "frame",
    width: 400,
    height: 300,
    children: [{ id: "g", type: "rect", x: 200, y: 100, width: 100, height: 40, rotation: 90, constraintX: "right" }],
  });
  const p = constraintPatches(doc, "f", FROM, TO, none);
  assert.deepEqual(p, { g: { x: 300 } });
  // Centro a 400 − (200 + 50) = 150 del borde derecho antes; 500 − (300 + 50) = 150 después.
  assert.equal(TO.w - ((p.g!.x as number) + 50), FROM.w - (200 + 50));
});

test("constraintPatches: recursión (hijo frame stretch con nieto right)", () => {
  const doc = docOf({
    id: "f",
    type: "frame",
    width: 400,
    height: 300,
    children: [
      {
        id: "inner",
        type: "frame",
        x: 20,
        y: 20,
        width: 360,
        height: 100,
        constraintX: "stretch",
        children: [{ id: "n", type: "rect", x: 300, y: 10, width: 40, height: 40, constraintX: "right" }],
      },
    ],
  });
  assert.deepEqual(constraintPatches(doc, "f", FROM, TO, none), { inner: { width: 460 }, n: { x: 400 } });
});

test("constraintPatches: auto layout → solo hijos absolute; frame excluido", () => {
  const doc = docOf({
    id: "f",
    type: "frame",
    layout: "vertical",
    width: 400,
    height: 300,
    children: [
      { id: "flow", type: "rect", x: 0, y: 0, width: 100, height: 50, constraintX: "right" },
      { id: "abs", type: "rect", absolute: true, x: 10, y: 10, width: 100, height: 50, constraintX: "right" },
    ],
  });
  const p = constraintPatches(doc, "f", FROM, TO, none);
  assert.deepEqual(p, { abs: { x: 110 } });
  assert.equal("f" in p, false);
});

test("constraintPatches: redondeo a 2 decimales y sin cambio → vacío", () => {
  const doc = docOf({
    id: "f",
    type: "frame",
    width: 300,
    height: 300,
    children: [{ id: "k", type: "rect", x: 10, y: 0, width: 10, height: 10, constraintX: "scale", constraintY: "center" }],
  });
  assert.deepEqual(constraintPatches(doc, "f", { w: 300, h: 300 }, { w: 400, h: 301 }, none), {
    k: { x: 13.33, y: 0.5, width: 13.33 },
  });
  assert.deepEqual(constraintPatches(doc, "f", { w: 300, h: 300 }, { w: 300, h: 300 }, none), {});
  assert.deepEqual(constraintPatches(doc, "nope", FROM, TO, none), {});
});

test("constraintPatches: instancias hijas se recolocan pero no su contenido", () => {
  const doc = docOf({
    id: "f",
    type: "frame",
    width: 400,
    height: 300,
    children: [{ id: "i", type: "instance", ref: "comp", x: 0, y: 0, width: 100, height: 50, constraintX: "scale" } as JavNode],
  });
  assert.deepEqual(constraintPatches(doc, "f", FROM, TO, none), { i: { width: 125 } });
});

test("constraintPatches: un hijo oculto (mide 0) con stretch/scale parte de su width/height, no se aplasta", () => {
  const kids: JavNode[] = [
    { id: "s", type: "rect", visible: false, x: 40, y: 30, width: 100, height: 50, constraintX: "stretch", constraintY: "stretch" },
    { id: "k", type: "rect", x: 40, y: 30, width: 100, height: 50, constraintX: "scale", constraintY: "scale" },
    // Hug en ancho y alto fijo: el ancho sale de lo medido, el alto de `height`.
    { id: "h", type: "frame", x: 40, y: 30, width: "hug", height: 50, constraintX: "scale", constraintY: "scale", children: [] },
  ];
  const doc = docOf({ id: "f", type: "frame", x: 0, y: 0, width: 400, height: 300, children: kids });
  const zero = (id: string): Size2 | null => (id === "h" ? { w: 80, h: 0 } : { w: 0, h: 0 });
  assert.deepEqual(constraintPatches(doc, "f", FROM, TO, zero), {
    s: { width: 200, height: 110 },
    k: { x: 50, y: 36, width: 125, height: 60 },
    h: { x: 50, y: 36, height: 60 },
  });
});

test("constraintPatches: un grupo 200×100 → 400×100 escala su contenido (spec 016 · D6)", () => {
  const doc = docOf({
    id: "g",
    type: "group",
    x: 10,
    y: 10,
    children: [
      { id: "r", type: "rect", x: 50, y: 20, width: 100, height: 40, constraintX: "right" },
      { id: "t", type: "text", x: 20, y: 70, text: "Hola" },
    ],
  });
  const sizes: Record<string, Size2> = { t: { w: 30, h: 20 } };
  assert.deepEqual(constraintPatches(doc, "g", { w: 200, h: 100 }, { w: 400, h: 100 }, (id) => sizes[id] ?? null), {
    r: { x: 100, width: 200 },
    t: { x: 40 },
  });
});

test("constraintPatches: frame dentro de un grupo aplica sus constraints; grupo dentro de un frame escala lo suyo", () => {
  const doc = docOf({
    id: "g",
    type: "group",
    children: [
      {
        id: "card",
        type: "frame",
        x: 0,
        y: 0,
        width: 100,
        height: 50,
        children: [{ id: "pin", type: "rect", x: 80, y: 0, width: 20, height: 20, constraintX: "right" }],
      },
    ],
  });
  // Grupo ×2: el frame 100 → 200 y su hijo `right` se recoloca (sin escalar).
  assert.deepEqual(constraintPatches(doc, "g", { w: 100, h: 50 }, { w: 200, h: 50 }, none), {
    card: { width: 200 },
    pin: { x: 180 },
  });

  const doc2 = docOf({
    id: "f",
    type: "frame",
    width: 400,
    height: 300,
    children: [
      {
        id: "logo",
        type: "group",
        x: 40,
        y: 40,
        constraintX: "scale",
        children: [{ id: "mark", type: "rect", x: 10, y: 0, width: 20, height: 20 }],
      },
    ],
  });
  const sizes: Record<string, Size2> = { logo: { w: 30, h: 20 } };
  // Frame 400 → 800 en x: el grupo (scale) se mueve y su contenido escala ×2 en x; el grupo nunca lleva width.
  assert.deepEqual(constraintPatches(doc2, "f", { w: 400, h: 300 }, { w: 800, h: 300 }, (id) => sizes[id] ?? null), {
    logo: { x: 80 },
    mark: { x: 20, width: 40 },
  });
});

test("constraintPatches: scaleAll en un frame ignora las constraints de los hijos", () => {
  const doc = docOf({
    id: "f",
    type: "frame",
    width: 400,
    height: 300,
    children: [{ id: "r", type: "rect", x: 100, y: 30, width: 100, height: 50, constraintX: "right", constraintY: "bottom" }],
  });
  assert.deepEqual(constraintPatches(doc, "f", FROM, { w: 800, h: 600 }, none, { scaleAll: true }), {
    r: { x: 200, y: 60, width: 200, height: 100 },
  });
  assert.deepEqual(constraintPatches(doc, "f", FROM, { w: 800, h: 600 }, none), { r: { x: 500, y: 330 } });
});

test("numeric constraints do not request DOM measurements, including resized descendants", () => {
  const doc = docOf({ id: 'frame', type: 'frame', children: [
    { id: 'fixed', type: 'rect', width: 20, height: 10 },
    { id: 'nested', type: 'frame', width: 100, height: 50, constraintX: 'stretch', children: [
      { id: 'right', type: 'rect', width: 10, height: 10, constraintX: 'right' },
    ] },
  ] });
  const patches = constraintPatches(doc, 'frame', FROM, TO, () => { throw new Error('unexpected DOM measurement'); });
  assert.deepEqual(patches, { nested: { width: 200 }, right: { x: 100 } });
});

test("mixed numeric and intrinsic dimensions still request only the necessary measurement", () => {
  const doc = docOf({ id: 'frame', type: 'frame', children: [
    { id: 'numeric', type: 'rect', width: 20, height: 10, constraintX: 'right' },
    { id: 'intrinsic', type: 'text', width: 20, height: 'hug', constraintX: 'right' },
  ] });
  const measured: string[] = [];
  const patches = constraintPatches(doc, 'frame', FROM, TO, id => { measured.push(id); return { w: 999, h: 15 }; });
  assert.deepEqual(measured, ['intrinsic']);
  assert.deepEqual(patches, { numeric: { x: 100 }, intrinsic: { x: 100 } });
});
