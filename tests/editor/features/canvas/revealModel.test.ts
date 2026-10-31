import assert from "node:assert/strict";
import { test } from "node:test";
import { intersects, revealScroll } from "../../../../src/editor/features/canvas/revealModel.ts";

const view = { x: 100, y: 100, w: 300, h: 400 };
const at = { left: 0, top: 200 };

test("visible: no desplaza", () => {
  assert.equal(revealScroll(view, { x: 120, y: 150, w: 100, h: 40 }, at), null);
  assert.equal(revealScroll(view, { x: 100, y: 100, w: 300, h: 400 }, at), null, "justo del tamaño de la vista");
});

test("debajo: lo mínimo para que asome su borde inferior", () => {
  assert.deepEqual(revealScroll(view, { x: 120, y: 600, w: 100, h: 40 }, at), { left: 0, top: 200 + 140 });
});

test("encima: lo mínimo para que su borde superior quede arriba", () => {
  assert.deepEqual(revealScroll(view, { x: 120, y: 20, w: 100, h: 40 }, at), { left: 0, top: 120 });
  assert.deepEqual(revealScroll(view, { x: 120, y: -400, w: 100, h: 40 }, { left: 0, top: 100 }), { left: 0, top: 0 }, "nunca baja de 0");
});

test("izquierda y derecha", () => {
  assert.deepEqual(revealScroll(view, { x: 40, y: 150, w: 50, h: 40 }, { left: 300, top: 0 }), { left: 240, top: 0 });
  assert.deepEqual(revealScroll(view, { x: 420, y: 150, w: 50, h: 40 }, { left: 0, top: 0 }), { left: 70, top: 0 });
});

test("más grande que la vista: alinea el inicio", () => {
  assert.deepEqual(revealScroll(view, { x: 120, y: 700, w: 100, h: 900 }, at), { left: 0, top: 200 + 600 });
  assert.deepEqual(revealScroll(view, { x: 120, y: 50, w: 100, h: 900 }, at), { left: 0, top: 150 });
});

test("solo el eje del scroll", () => {
  const target = { x: 600, y: 700, w: 50, h: 40 };
  assert.deepEqual(revealScroll(view, target, at, "y"), { left: 0, top: 200 + 240 });
  assert.deepEqual(revealScroll(view, target, at, "x"), { left: 250, top: 200 });
  assert.equal(revealScroll(view, { x: 600, y: 150, w: 50, h: 40 }, at, "y"), null);
});

test("intersects: asomar cuenta como visible", () => {
  assert.equal(intersects(view, { x: 120, y: 480, w: 50, h: 80 }), true);
  assert.equal(intersects(view, { x: 120, y: 500, w: 50, h: 80 }), false, "tocar el borde no es asomar");
  assert.equal(intersects(view, { x: 0, y: 150, w: 100, h: 40 }), false);
});
