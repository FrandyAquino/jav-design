import assert from "node:assert/strict";
import { test } from "node:test";
import { clampScroll, isTallFrame, scrollNav, scrollView, visibleWorld, TALL_RATIO } from "../../../src/editor/lib/presentScroll.ts";

const view = { w: 1600, h: 1000 };

test("isTallFrame: una landing es alta; una diapositiva 16:9 o algo un poco más alta que la pantalla, no", () => {
  assert.equal(isTallFrame({ x: 0, y: 0, w: 1440, h: 5000 }, view), true);
  assert.equal(isTallFrame({ x: 0, y: 0, w: 1920, h: 1080 }, view), false);
  assert.equal(isTallFrame({ x: 0, y: 0, w: 1000, h: 625 * TALL_RATIO }, view), false);
  assert.equal(isTallFrame({ x: 0, y: 0, w: 0, h: 10 }, view), false);
});

test("scrollView «Ajustar»: una landing va al ancho completo y desplaza en vertical; una diapositiva usa el contain de siempre", () => {
  const landing = { x: 100, y: 50, w: 1440, h: 5000 };
  const v = scrollView(landing, view, "fit", { x: 0, y: 0 })!;
  assert.ok(Math.abs(v.scale - 1600 / 1440) < 1e-9);
  assert.equal(v.max.x, 0);
  assert.ok(Math.abs(v.max.y - (5000 - 1000 / v.scale)) < 1e-6);
  // Arriba del todo: la esquina superior del frame en y = 0 de la pantalla, a lo ancho.
  assert.ok(Math.abs(v.fit.tx + 100 * v.scale) < 1e-6);
  assert.ok(Math.abs(v.fit.ty + 50 * v.scale) < 1e-6);
  const down = scrollView(landing, view, "fit", { x: 0, y: 900 })!;
  assert.ok(Math.abs(down.fit.ty + (50 + 900) * v.scale) < 1e-6);
  assert.equal(scrollView({ x: 0, y: 0, w: 1920, h: 1080 }, view, "fit", { x: 0, y: 0 }), null);
});

test("scrollView «100 %»: píxeles reales, centra el eje que cabe y acota el desplazamiento", () => {
  const small = scrollView({ x: 0, y: 0, w: 390, h: 844 }, view, "actual", { x: 50, y: 50 })!;
  assert.equal(small.scale, 1);
  assert.deepEqual(small.max, { x: 0, y: 0 });
  assert.deepEqual(small.scroll, { x: 0, y: 0 });
  assert.equal(small.fit.tx, (1600 - 390) / 2);
  const wide = scrollView({ x: 0, y: 0, w: 2400, h: 3000 }, view, "actual", { x: 9999, y: -5 })!;
  assert.deepEqual(wide.max, { x: 800, y: 2000 });
  assert.deepEqual(wide.scroll, { x: 800, y: 0 });
  assert.equal(wide.fit.tx, -800);
});

test("clampScroll y visibleWorld", () => {
  assert.deepEqual(clampScroll({ x: -1, y: 50 }, { x: 10, y: 20 }), { x: 0, y: 20 });
  assert.deepEqual(clampScroll({ x: Number.NaN, y: 5 }, { x: 10, y: 20 }), { x: 0, y: 5 });
  assert.deepEqual(visibleWorld({ scale: 2, tx: -200, ty: -100 }, { w: 800, h: 600 }), { x: 100, y: 50, w: 400, h: 300 });
});

test("scrollNav: línea en px de pantalla, página al 85 % de la vista; null en el borde para cambiar de diapositiva", () => {
  const m = { max: { x: 0, y: 1000 }, pageH: 500, scale: 2 };
  assert.deepEqual(scrollNav({ x: 0, y: 0 }, m, "next", "line"), { x: 0, y: 40 });
  assert.deepEqual(scrollNav({ x: 0, y: 0 }, m, "next", "page"), { x: 0, y: 425 });
  assert.deepEqual(scrollNav({ x: 0, y: 990 }, m, "next", "page"), { x: 0, y: 1000 });
  assert.equal(scrollNav({ x: 0, y: 1000 }, m, "next", "line"), null);
  assert.equal(scrollNav({ x: 0, y: 0 }, m, "prev", "line"), null);
  assert.deepEqual(scrollNav({ x: 0, y: 30 }, m, "prev", "line"), { x: 0, y: 0 });
  assert.equal(scrollNav({ x: 0, y: 0 }, { max: { x: 0, y: 0 }, pageH: 500, scale: 1 }, "next", "page"), null);
});
