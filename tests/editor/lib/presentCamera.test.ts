import assert from "node:assert/strict";
import { test } from "node:test";
import {
  easeInOutCubic, fitRect, lerpRect, panRect, pageRect, slideLimits, slideRect, toWorld, tourLimits, tourRect,
  visibleRoots, zoomPercent, zoomRect, type WorldRect,
} from "../../../src/editor/lib/presentCamera.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";

const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≈ ${b}`);
const slide: WorldRect = { x: 100, y: 50, w: 1600, h: 900 };

const doc = (children: object[]) =>
  ({ version: 2, pages: [{ id: "p", name: "P", children }] }) as unknown as JavDocument;
const frame = (id: string, x: number, y: number, w: number, h: number, extra: object = {}) =>
  ({ id, type: "frame", x, y, width: w, height: h, ...extra });

test("fitRect encaja contain y toWorld lo invierte", () => {
  const fit = fitRect(slide, { w: 800, h: 800 });
  close(fit.scale, 0.5);
  close(slide.x * fit.scale + fit.tx, 0);
  close(slide.y * fit.scale + fit.ty, (800 - 450) / 2);
  const w = toWorld(fit, { x: 400, y: 400 });
  close(w.x, slide.x + slide.w / 2);
  close(w.y, slide.y + slide.h / 2);
});

test("fitRect con rects o vistas degeneradas devuelve identidad", () => {
  assert.deepEqual(fitRect({ x: 0, y: 0, w: 0, h: 10 }, { w: 100, h: 100 }), { scale: 1, tx: 0, ty: 0 });
  assert.deepEqual(fitRect(slide, { w: 0, h: 100 }), { scale: 1, tx: 0, ty: 0 });
});

test("slideRect usa x/y reales, ignora giro y devuelve null sin diapositiva", () => {
  const d = doc([frame("a", 10, 20, 300, 200, { rotation: 45 }), frame("n", 0, 0, 50, 50, { note: true })]);
  assert.deepEqual(slideRect(d, "p", "a"), { x: 10, y: 20, w: 300, h: 200 });
  assert.equal(slideRect(d, "p", "n"), null);
  assert.equal(slideRect(d, "p", "zz"), null);
  assert.equal(slideRect(d, "otra", "a"), null);
});

test("tourRect añade 6 % por lado", () => {
  const t = tourRect({ x: 0, y: 0, w: 1000, h: 500 });
  assert.deepEqual(t, { x: -60, y: -30, w: 1120, h: 560 });
});

test("pageRect une raíces visibles sin notas y es null con página vacía", () => {
  const d = doc([
    frame("a", 0, 0, 100, 100),
    frame("b", 300, 200, 100, 100),
    frame("oculto", 5000, 5000, 100, 100, { visible: false }),
    frame("nota", -900, -900, 100, 100, { note: true }),
  ]);
  assert.deepEqual(pageRect(d, "p"), { x: 0, y: 0, w: 400, h: 300 });
  assert.equal(pageRect(doc([]), "p"), null);
  assert.equal(pageRect(doc([frame("n", 0, 0, 9, 9, { note: true })]), "p"), null);
  assert.equal(pageRect(d, "nope"), null);
});

test("zoomRect deja fijo el punto, conserva proporción y se acota a 1×…8×", () => {
  const lim = slideLimits(slide);
  const at = { x: 500, y: 300 };
  const z = zoomRect(slide, at, 2, lim);
  close(z.w, 800);
  close(z.h / z.w, 900 / 1600);
  // el punto conserva su posición relativa en la vista
  close((at.x - z.x) / z.w, (at.x - slide.x) / slide.w);
  // por debajo de 1× no se aleja
  assert.deepEqual(zoomRect(slide, at, 0.1, lim), slide);
  // por encima de 8× se detiene
  let r = slide;
  for (let i = 0; i < 30; i++) r = zoomRect(r, at, 1.25, lim);
  close(r.w, slide.w / 8);
  assert.ok(r.x >= slide.x - 1e-6 && r.x + r.w <= slide.x + slide.w + 1e-6);
});

test("zoomRect ignora factores inválidos y rects degenerados", () => {
  const lim = slideLimits(slide);
  assert.equal(zoomRect(slide, { x: 0, y: 0 }, 0, lim), slide);
  assert.equal(zoomRect(slide, { x: 0, y: 0 }, Number.NaN, lim), slide);
  const flat = { x: 0, y: 0, w: 0, h: 0 };
  assert.equal(zoomRect(flat, { x: 0, y: 0 }, 2, lim), flat);
});

test("panRect no sale de la caja y centra si la vista la llena", () => {
  const lim = slideLimits(slide);
  const z = zoomRect(slide, { x: 900, y: 500 }, 4, lim);
  const far = panRect(z, { x: 1e6, y: -1e6 }, lim);
  close(far.x + far.w, slide.x + slide.w);
  close(far.y, slide.y);
  assert.deepEqual(panRect(slide, { x: 50, y: 50 }, lim), slide);
});

test("tourLimits: página × 1,2 centrada", () => {
  const page = { x: 0, y: 0, w: 5000, h: 1000 };
  const lim = tourLimits(page, { x: 0, y: 0, w: 1000, h: 500 });
  assert.deepEqual(lim.bounds, { x: -500, y: -100, w: 6000, h: 1200 });
  close(lim.minW, 125);
  // alejar mucho: no pasa de la altura de los límites con una vista 2:1
  const view = { x: 0, y: 0, w: 1000, h: 500 };
  const out = zoomRect(view, { x: 500, y: 250 }, 0.01, lim);
  assert.ok(out.h <= lim.bounds.h + 1e-6);
  assert.ok(out.w <= lim.maxW + 1e-6);
});

test("lerpRect y easeInOutCubic en extremos y fuera de rango", () => {
  const a = { x: 0, y: 0, w: 10, h: 10 };
  const b = { x: 100, y: 50, w: 20, h: 30 };
  assert.deepEqual(lerpRect(a, b, 0), a);
  assert.deepEqual(lerpRect(a, b, 1), b);
  assert.deepEqual(lerpRect(a, b, 2), b);
  assert.deepEqual(lerpRect(a, b, -1), a);
  assert.deepEqual(lerpRect(a, b, 0.5), { x: 50, y: 25, w: 15, h: 20 });
  assert.equal(easeInOutCubic(0), 0);
  assert.equal(easeInOutCubic(1), 1);
  close(easeInOutCubic(0.5), 0.5);
  assert.equal(easeInOutCubic(-3), 0);
  assert.equal(easeInOutCubic(Number.NaN), 0);
  assert.ok(easeInOutCubic(0.25) < 0.25 && easeInOutCubic(0.75) > 0.75);
});

test("zoomPercent", () => {
  assert.equal(zoomPercent(slide, slide), 100);
  assert.equal(zoomPercent({ ...slide, w: 800 }, slide), 200);
  assert.equal(zoomPercent({ ...slide, w: 0 }, slide), 100);
});

test("visibleRoots recorta con un 25 % de margen", () => {
  const view = { x: 0, y: 0, w: 1000, h: 1000 };
  const roots = [
    { id: "dentro", rect: { x: 100, y: 100, w: 50, h: 50 } },
    { id: "margen", rect: { x: 1200, y: 0, w: 100, h: 100 } },
    { id: "lejos", rect: { x: 1300, y: 0, w: 100, h: 100 } },
    { id: "izq", rect: { x: -400, y: 0, w: 100, h: 100 } },
  ];
  assert.deepEqual(visibleRoots(roots, view), ["dentro", "margen"]);
  assert.deepEqual(visibleRoots([], view), []);
});
