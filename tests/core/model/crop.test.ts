import assert from "node:assert/strict";
import { test } from "node:test";
import { cropBackground, cropFromWindow, cropImgBox, initialCrop, isValidCrop, MIN_CROP } from "../../../src/core/model/crop.ts";
import type { ImageCrop } from "../../../src/core/model/types.ts";

test("isValidCrop: rangos, MIN_CROP y bordes", () => {
  assert.equal(isValidCrop({ x: 0, y: 0, w: 1, h: 1 }), true);
  assert.equal(isValidCrop({ x: 0.99, y: 0.99, w: MIN_CROP, h: MIN_CROP }), true);
  assert.equal(isValidCrop({ x: 0.6667, y: 0, w: 0.3333, h: 1 }), true);
  assert.equal(isValidCrop({ x: 0, y: 0, w: 0.009, h: 1 }), false);
  assert.equal(isValidCrop({ x: -0.1, y: 0, w: 0.5, h: 1 }), false);
  assert.equal(isValidCrop({ x: 0.6, y: 0, w: 0.5, h: 1 }), false);
  assert.equal(isValidCrop({ x: 0, y: 0.5, w: 1, h: 0.6 }), false);
  assert.equal(isValidCrop({ x: Number.NaN, y: 0, w: 1, h: 1 }), false);
  assert.equal(isValidCrop({ x: 0, y: 0, w: Infinity, h: 1 }), false);
  assert.equal(isValidCrop({ x: "0", y: 0, w: 1, h: 1 }), false);
  assert.equal(isValidCrop(null), false);
  assert.equal(isValidCrop([0, 0, 1, 1]), false);
});

test("cropBackground: identidad, esquinas y w = 1", () => {
  assert.deepEqual(cropBackground({ x: 0, y: 0, w: 1, h: 1 }), { size: "100% 100%", position: "0% 0%" });
  assert.deepEqual(cropBackground({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 }), { size: "200% 200%", position: "100% 100%" });
  assert.deepEqual(cropBackground({ x: 0, y: 0.25, w: 1, h: 0.5 }), { size: "100% 200%", position: "0% 50%" });
  assert.deepEqual(cropBackground({ x: 0.1, y: 0, w: 0.3, h: 1 }), { size: "333.33% 100%", position: "14.29% 0%" });
});

test("cropImgBox: caja de la imagen completa en %", () => {
  assert.deepEqual(cropImgBox({ x: 0, y: 0, w: 1, h: 1 }), { left: 0, top: 0, width: 100, height: 100 });
  assert.deepEqual(cropImgBox({ x: 0.25, y: 0.5, w: 0.5, h: 0.25 }), { left: -50, top: -200, width: 200, height: 400 });
  assert.ok(!Object.is(cropImgBox({ x: 0, y: 0, w: 0.5, h: 0.5 }).left, -0));
});

test("initialCrop: cover, contain y stretch sin recorte", () => {
  const box = { w: 200, h: 100 };
  const natural = { w: 100, h: 100 };
  assert.deepEqual(initialCrop(undefined, undefined, box, natural), { image: { x: 0, y: -50, w: 200, h: 200 }, window: { x: 0, y: 0, w: 200, h: 100 } });
  assert.deepEqual(initialCrop("cover", undefined, box, natural), initialCrop(undefined, undefined, box, natural));
  assert.deepEqual(initialCrop("contain", undefined, box, natural), { image: { x: 50, y: 0, w: 100, h: 100 }, window: { x: 50, y: 0, w: 100, h: 100 } });
  assert.deepEqual(initialCrop("stretch", undefined, box, natural), { image: { x: 0, y: 0, w: 200, h: 100 }, window: { x: 0, y: 0, w: 200, h: 100 } });
  // Tamaño natural desconocido: como stretch.
  assert.deepEqual(initialCrop("cover", undefined, box, { w: 0, h: 0 }).image, { x: 0, y: 0, w: 200, h: 100 });
});

test("initialCrop con crop: la ventana es la caja y fit no cuenta", () => {
  const crop = { x: 0.25, y: 0.5, w: 0.5, h: 0.25 };
  const out = initialCrop("contain", crop, { w: 100, h: 50 }, { w: 999, h: 1 });
  assert.deepEqual(out, { image: { x: -50, y: -100, w: 200, h: 200 }, window: { x: 0, y: 0, w: 100, h: 50 } });
});

test("cropFromWindow ∘ initialCrop: ida y vuelta", () => {
  const crops: ImageCrop[] = [
    { x: 0, y: 0, w: 1, h: 1 },
    { x: 0.25, y: 0.5, w: 0.5, h: 0.25 },
    { x: 0.1234, y: 0.0001, w: 0.3333, h: 0.9999 },
    { x: 0.99, y: 0.99, w: MIN_CROP, h: MIN_CROP },
  ];
  for (const crop of crops) {
    const { image, window } = initialCrop(undefined, crop, { w: 317, h: 211 }, { w: 1, h: 1 });
    assert.deepEqual(cropFromWindow(image, window), crop);
  }
  // Sin recorte, cover: la parte que se ve hoy (centrada).
  const { image, window } = initialCrop("cover", undefined, { w: 200, h: 100 }, { w: 100, h: 100 });
  assert.deepEqual(cropFromWindow(image, window), { x: 0, y: 0.25, w: 1, h: 0.5 });
});

test("cropFromWindow: acota a la imagen, MIN_CROP y redondeo a 1e-4", () => {
  const image = { x: 0, y: 0, w: 300, h: 300 };
  assert.deepEqual(cropFromWindow(image, { x: -20, y: -20, w: 400, h: 400 }), { x: 0, y: 0, w: 1, h: 1 });
  assert.deepEqual(cropFromWindow(image, { x: 10, y: 10, w: 0.5, h: 0.5 }), { x: 0.0333, y: 0.0333, w: MIN_CROP, h: MIN_CROP });
  assert.deepEqual(cropFromWindow(image, { x: 250, y: 0, w: 100, h: 100 }), { x: 0.6667, y: 0, w: 0.3333, h: 0.3333 });
  const c = cropFromWindow(image, { x: 200, y: 200, w: 100, h: 100 });
  assert.ok(isValidCrop(c));
  assert.deepEqual(cropFromWindow({ x: 0, y: 0, w: 0, h: 10 }, { x: 0, y: 0, w: 5, h: 5 }), { x: 0, y: 0, w: 1, h: 1 });
  assert.deepEqual(cropFromWindow(image, { x: Number.NaN, y: 0, w: 5, h: 5 }), { x: 0, y: 0, w: 1, h: 1 });
});
