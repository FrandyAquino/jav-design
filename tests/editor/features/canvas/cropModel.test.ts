import assert from "node:assert/strict";
import { test } from "node:test";
import { cropFromWindow, initialCrop } from "../../../../src/core/model/crop.ts";
import {
  cropHandleOf,
  inBox,
  isChanged,
  localToScreen,
  minWindow,
  moveImage,
  nudgeImage,
  resetBoxes,
  resizeWindow,
  screenToLocal,
  screenToLocalDelta,
  windowInset,
  type CropBoxes,
  type CropFrame,
} from "../../../../src/editor/features/canvas/cropModel.ts";

const NO: { shift: boolean; alt: boolean } = { shift: false, alt: false };
// Imagen 400 × 200 con la ventana en el centro (200 × 100).
const start: CropBoxes = { image: { x: 0, y: 0, w: 400, h: 200 }, window: { x: 100, y: 50, w: 200, h: 100 } };
const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test("resizeWindow: cada tirador mueve solo sus bordes y deja fija la imagen", () => {
  const e = resizeWindow(start, "e", { x: 30, y: 99 }, NO, 1);
  assert.deepEqual(e.window, { x: 100, y: 50, w: 230, h: 100 });
  assert.deepEqual(e.image, start.image);
  const w = resizeWindow(start, "w", { x: -40, y: 0 }, NO, 1);
  assert.deepEqual(w.window, { x: 60, y: 50, w: 240, h: 100 });
  const n = resizeWindow(start, "n", { x: 0, y: -20 }, NO, 1);
  assert.deepEqual(n.window, { x: 100, y: 30, w: 200, h: 120 });
  const s = resizeWindow(start, "s", { x: 0, y: 25 }, NO, 1);
  assert.deepEqual(s.window, { x: 100, y: 50, w: 200, h: 125 });
  const nw = resizeWindow(start, "nw", { x: 10, y: 10 }, NO, 1);
  assert.deepEqual(nw.window, { x: 110, y: 60, w: 190, h: 90 });
  const se = resizeWindow(start, "se", { x: -10, y: 5 }, NO, 1);
  assert.deepEqual(se.window, { x: 100, y: 50, w: 190, h: 105 });
});

test("resizeWindow: la ventana no sale de la imagen", () => {
  const e = resizeWindow(start, "e", { x: 999, y: 0 }, NO, 1);
  assert.equal(e.window.x + e.window.w, 400);
  const nw = resizeWindow(start, "nw", { x: -999, y: -999 }, NO, 1);
  assert.deepEqual(nw.window, { x: 0, y: 0, w: 300, h: 150 });
  const sw = resizeWindow(start, "sw", { x: -999, y: 999 }, NO, 1);
  assert.deepEqual(sw.window, { x: 0, y: 50, w: 300, h: 150 });
});

test("resizeWindow: mínimo de 4 px de pantalla y de MIN_CROP, el mayor", () => {
  const tiny = resizeWindow(start, "e", { x: -999, y: 0 }, NO, 1);
  // 4 px de pantalla a zoom 1 = 4 px; 1 % de 400 = 4 px.
  assert.equal(tiny.window.w, 4);
  const zoomed = resizeWindow(start, "s", { x: 0, y: -999 }, NO, 4);
  // A zoom 4, 4 px de pantalla = 1 px local; 1 % de 200 = 2 px: manda MIN_CROP.
  assert.equal(zoomed.window.h, 2);
  assert.deepEqual(minWindow(start.image, 0.5), { w: 8, h: 8 });
});

test("resizeWindow con Mayús: mantiene la proporción de la ventana inicial", () => {
  const se = resizeWindow(start, "se", { x: 40, y: 3 }, { shift: true, alt: false }, 1);
  close(se.window.w / se.window.h, 2);
  assert.equal(se.window.w, 240);
  assert.equal(se.window.x, 100);
  assert.equal(se.window.y, 50);
  // Manda el eje que más cambia en términos relativos: aquí el vertical.
  const sw = resizeWindow(start, "nw", { x: 2, y: -40 }, { shift: true, alt: false }, 1);
  close(sw.window.w / sw.window.h, 2);
  assert.equal(sw.window.h, 140);
  // Un lado: el otro eje crece centrado.
  const e = resizeWindow(start, "e", { x: 40, y: 0 }, { shift: true, alt: false }, 1);
  assert.equal(e.window.w, 240);
  assert.equal(e.window.h, 120);
  assert.equal(e.window.y, 40);
});

test("resizeWindow con Mayús: se frena en el borde de la imagen sin deformar", () => {
  const se = resizeWindow(start, "se", { x: 999, y: 0 }, { shift: true, alt: false }, 1);
  close(se.window.w / se.window.h, 2);
  assert.ok(se.window.x + se.window.w <= 400 + 1e-6);
  assert.ok(se.window.y + se.window.h <= 200 + 1e-6);
});

test("resizeWindow con ⌥: crece desde el centro y respeta el sitio más corto", () => {
  const e = resizeWindow(start, "e", { x: 20, y: 0 }, { shift: false, alt: true }, 1);
  assert.deepEqual(e.window, { x: 80, y: 50, w: 240, h: 100 });
  const far = resizeWindow(start, "se", { x: 999, y: 999 }, { shift: false, alt: true }, 1);
  assert.equal(far.window.x, 0);
  assert.equal(far.window.w, 400);
  assert.equal(far.window.y, 0);
  assert.equal(far.window.h, 200);
  // Con Mayús y ⌥ a la vez: centrado y proporcional.
  const both = resizeWindow(start, "e", { x: 20, y: 0 }, { shift: true, alt: true }, 1);
  assert.equal(both.window.w, 240);
  close(both.window.w / both.window.h, 2);
  close(both.window.x + both.window.w / 2, 200);
  close(both.window.y + both.window.h / 2, 100);
});

test("moveImage: la ventana se queda y la imagen no deja huecos", () => {
  const m = moveImage(start, { x: 30, y: -20 });
  assert.deepEqual(m.window, start.window);
  assert.deepEqual(m.image, { x: 30, y: -20, w: 400, h: 200 });
  // Hasta que el borde de la imagen toca el de la ventana, no más.
  const right = moveImage(start, { x: 999, y: 999 });
  assert.deepEqual(right.image, { x: 100, y: 50, w: 400, h: 200 });
  const left = moveImage(start, { x: -999, y: -999 });
  assert.deepEqual(left.image, { x: -100, y: -50, w: 400, h: 200 });
});

test("nudgeImage: flechas mueven la imagen 1 px y con Mayús 10", () => {
  assert.equal(nudgeImage(start, "ArrowRight", false).image.x, 1);
  assert.equal(nudgeImage(start, "ArrowLeft", false).image.x, -1);
  assert.equal(nudgeImage(start, "ArrowDown", true).image.y, 10);
  assert.equal(nudgeImage(start, "ArrowUp", true).image.y, -10);
  // Tope: con la ventana pegada a la imagen no hay a dónde ir.
  const full: CropBoxes = { image: { x: 0, y: 0, w: 100, h: 100 }, window: { x: 0, y: 0, w: 100, h: 100 } };
  assert.deepEqual(nudgeImage(full, "ArrowRight", true).image, full.image);
});

test("resetBoxes: imagen completa con la proporción natural y el ancho actual", () => {
  const r = resetBoxes({ x: 10, y: 20, w: 300, h: 100 }, { w: 1600, h: 900 });
  assert.deepEqual(r.window, { x: 10, y: 20, w: 300, h: 168.75 });
  assert.deepEqual(r.image, r.window);
  // Sin tamaño natural, queda como estaba.
  assert.deepEqual(resetBoxes({ x: 0, y: 0, w: 50, h: 40 }, null).window, { x: 0, y: 0, w: 50, h: 40 });
});

test("isChanged: tolera 0,01 px", () => {
  assert.equal(isChanged(start, start), false);
  assert.equal(isChanged({ ...start, window: { ...start.window, x: 100.005 } }, start), false);
  assert.equal(isChanged({ ...start, window: { ...start.window, x: 101 } }, start), true);
  assert.equal(isChanged({ ...start, image: { ...start.image, y: -3 } }, start), true);
});

test("windowInset: recorta la imagen a la ventana en px de pantalla", () => {
  assert.equal(windowInset(start, 1), "inset(50px 100px 50px 100px)");
  assert.equal(windowInset(start, 2), "inset(100px 200px 100px 200px)");
  // Una ventana mayor que la imagen no da inset negativo.
  assert.equal(windowInset({ image: { x: 0, y: 0, w: 10, h: 10 }, window: { x: -5, y: -5, w: 30, h: 30 } }, 1), "inset(0px 0px 0px 0px)");
});

test("cropHandleOf: solo los tiradores del recorte", () => {
  assert.equal(cropHandleOf("crop-nw"), "nw");
  assert.equal(cropHandleOf("crop-s"), "s");
  assert.equal(cropHandleOf("nw"), null);
  assert.equal(cropHandleOf("crop-rotate"), null);
  assert.equal(cropHandleOf(null), null);
});

test("pantalla ↔ local: ida y vuelta con la capa girada 90° y volteada", () => {
  // Rotada 90° horario: m = [0, 1, -1, 0] (x local → y de pantalla).
  const frame: CropFrame = { cx: 200, cy: 150, w: 200, h: 100, zoom: 2, m: [0, 1, -1, 0] };
  const p = { x: 30, y: 10 };
  const s = localToScreen(frame, p);
  const back = screenToLocal(frame, s);
  close(back.x, p.x);
  close(back.y, p.y);
  // Un movimiento a la derecha en pantalla es hacia arriba en el eje y local de una capa girada 90° horaria.
  const d = screenToLocalDelta(frame, { x: 20, y: 0 });
  close(d.x, 0);
  close(d.y, -10);
  const flipped: CropFrame = { cx: 0, cy: 0, w: 100, h: 100, zoom: 1, m: [-1, 0, 0, 1] };
  const f = screenToLocalDelta(flipped, { x: 10, y: 4 });
  close(f.x, -10);
  close(f.y, 4);
});

test("pantalla ↔ local: el centro de la caja es el centro del nodo", () => {
  const frame: CropFrame = { cx: 100, cy: 80, w: 60, h: 40, zoom: 2, m: [1, 0, 0, 1] };
  assert.deepEqual(screenToLocal(frame, { x: 100, y: 80 }), { x: 15, y: 10 });
  assert.deepEqual(localToScreen(frame, { x: 0, y: 0 }), { x: 70, y: 60 });
  assert.equal(inBox({ x: 0, y: 0, w: 30, h: 20 }, screenToLocal(frame, { x: 100, y: 80 })), true);
  assert.equal(inBox({ x: 0, y: 0, w: 30, h: 20 }, { x: 31, y: 5 }), false);
});

test("recorte ida y vuelta: abrir y aplicar sin tocar deja el mismo crop", () => {
  const box = { w: 320, h: 180 };
  const natural = { w: 1600, h: 1200 };
  const first = initialCrop("cover", undefined, box, natural);
  const crop = cropFromWindow(first.image, first.window);
  const again = initialCrop("cover", crop, box, natural);
  const crop2 = cropFromWindow(again.image, again.window);
  assert.deepEqual(crop2, crop);
});

test("el recorte tras arrastrar un tirador es válido para el esquema (x + w ≤ 1)", () => {
  const first = initialCrop("cover", undefined, { w: 320, h: 180 }, { w: 1600, h: 1200 });
  const moved = resizeWindow(first, "nw", { x: 55, y: 17 }, NO, 1);
  const c = cropFromWindow(moved.image, moved.window);
  assert.ok(c.x >= 0 && c.y >= 0 && c.w >= 0.01 && c.h >= 0.01 && c.x + c.w <= 1 && c.y + c.h <= 1);
});
