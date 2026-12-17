import assert from "node:assert/strict";
import { test } from "node:test";
import { clipBox, diffImages } from "../../../scripts/web-capture/pixelDiff.ts";
import { decodePng, encodePng, type RgbaImage } from "../../../scripts/web-capture/png.ts";
import { diffImages as sharedDiffImages } from "../../../src/core/handoff/pixelDiff.ts";

test("el banco de captura y la utilidad local comparten el mismo cálculo", () => {
  assert.equal(diffImages, sharedDiffImages);
});

function solid(width: number, height: number, rgba: readonly [number, number, number, number]): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return { width, height, data };
}

function paint(image: RgbaImage, x0: number, y0: number, w: number, h: number, rgba: readonly [number, number, number, number]): void {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) image.data.set(rgba, (y * image.width + x) * 4);
}

test("imágenes iguales puntúan 100 sin peores regiones ni focos", () => {
  const a = solid(10, 10, [10, 20, 30, 255]);
  const result = diffImages(a, solid(10, 10, [10, 20, 30, 255]), { regions: [{ name: "todo", box: { x: 0, y: 0, width: 10, height: 10 } }] });
  assert.equal(result.score, 100);
  assert.equal(result.different, 0);
  assert.equal(result.regions[0].score, 100);
  assert.deepEqual(result.worstRegions, []);
  assert.deepEqual(result.hotspots, []);
  assert.equal(result.sizeMismatch, false);
});

test("tolerancia por canal: 16 es igual, 17 es distinto", () => {
  const a = solid(4, 1, [100, 100, 100, 255]);
  const b = solid(4, 1, [100, 100, 100, 255]);
  b.data.set([116, 100, 100, 255], 0);
  b.data.set([100, 117, 100, 255], 4);
  b.data.set([100, 100, 84, 255], 8);
  const result = diffImages(a, b);
  assert.equal(result.tolerance, 16);
  assert.equal(result.different, 1);
  assert.equal(result.score, 75);
  assert.equal(diffImages(a, b, { tolerance: 0 }).different, 3);
  assert.equal(diffImages(a, b, { tolerance: 20 }).different, 0);
  assert.throws(() => diffImages(a, b, { tolerance: 300 }), RangeError);
});

test("se compone sobre blanco: transparente frente a blanco opaco es igual", () => {
  const ref = solid(3, 3, [255, 255, 255, 255]);
  const transparent = solid(3, 3, [0, 0, 0, 0]);
  assert.equal(diffImages(ref, transparent).score, 100);
  assert.equal(diffImages(ref, transparent, { background: [0, 0, 0] }).score, 0);
});

test("puntuación por región, peores regiones y focos", () => {
  const ref = solid(100, 100, [255, 255, 255, 255]);
  const act = solid(100, 100, [255, 255, 255, 255]);
  paint(act, 0, 0, 10, 10, [0, 0, 0, 255]); // 100 px distintos en «cabecera»
  paint(act, 60, 60, 20, 20, [0, 0, 0, 255]); // 400 px distintos en «cuerpo»
  const result = diffImages(ref, act, {
    tile: 32,
    regions: [
      { name: "cabecera", box: { x: 0, y: 0, width: 50, height: 20 } },
      { name: "cuerpo", box: { x: 50, y: 50, width: 50, height: 50 } },
      { name: "pie", box: { x: 0, y: 90, width: 40, height: 10 } },
    ],
  });
  assert.equal(result.different, 500);
  assert.equal(result.score, 95);
  const by = Object.fromEntries(result.regions.map((r) => [r.name, r]));
  assert.equal(by.cabecera.different, 100);
  assert.equal(by.cabecera.score, 90);
  assert.equal(by.cuerpo.different, 400);
  assert.equal(by.cuerpo.score, 84);
  assert.equal(by.pie.score, 100);
  assert.deepEqual(result.worstRegions.map((r) => r.name), ["cuerpo", "cabecera"]);
  // La baldosa (64,64) contiene 16×16 del bloque grande: la que más.
  assert.deepEqual(result.hotspots[0].box, { x: 64, y: 64, width: 32, height: 32 });
  assert.equal(result.hotspots[0].different, 256);
});

test("cajas fraccionarias, negativas y fuera del lienzo", () => {
  assert.deepEqual(clipBox({ x: -5.5, y: 1.2, width: 10, height: 2.3 }, 20, 20), { x: 0, y: 1, width: 5, height: 3 });
  assert.equal(clipBox({ x: 50, y: 0, width: 10, height: 10 }, 20, 20).width, 0);
  assert.equal(clipBox({ x: Number.NaN, y: 0, width: 10, height: 10 }, 20, 20).width, 0);
  const result = diffImages(solid(20, 20, [0, 0, 0, 255]), solid(20, 20, [0, 0, 0, 255]), {
    regions: [{ name: "fuera", box: { x: 50, y: 50, width: 5, height: 5 } }],
  });
  assert.equal(result.regions[0].empty, true);
  assert.equal(result.regions[0].score, 0);
  assert.deepEqual(result.worstRegions.map((r) => r.name), ["fuera"]);
});

test("tamaños distintos: intersección comparada y el resto del lienzo cuenta como distinto", () => {
  const ref = solid(10, 10, [9, 9, 9, 255]);
  const act = solid(8, 12, [9, 9, 9, 255]);
  const result = diffImages(ref, act, { regions: [{ name: "derecha", box: { x: 8, y: 0, width: 2, height: 10 } }] });
  assert.equal(result.width, 10);
  assert.equal(result.height, 12);
  assert.deepEqual(result.compared, { width: 8, height: 10 });
  assert.equal(result.sizeMismatch, true);
  assert.equal(result.pixels, 120);
  assert.equal(result.outside, 120 - 80);
  assert.equal(result.different, 40);
  assert.equal(result.score, 100 * (1 - 40 / 120));
  assert.equal(result.regions[0].score, 0);
  // Recortar nunca puntúa mejor que el render completo e igual.
  assert.ok(result.score < diffImages(ref, solid(10, 10, [9, 9, 9, 255])).score);
});

test("máscara: rojo distinto, azul fuera, gris atenuado igual; se codifica como diff.png", () => {
  const ref = solid(4, 2, [0, 0, 0, 255]);
  const act = solid(3, 2, [0, 0, 0, 255]);
  act.data.set([255, 255, 255, 255], 0);
  const { mask } = diffImages(ref, act);
  assert.ok(mask);
  const px = (x: number, y: number) => Array.from(mask.data.subarray((y * 4 + x) * 4, (y * 4 + x) * 4 + 4));
  assert.deepEqual(px(0, 0), [255, 0, 0, 255]);
  assert.deepEqual(px(3, 1), [0, 96, 255, 255]);
  const gray = px(1, 0);
  assert.ok(gray[0] > 200 && gray[0] === gray[1] && gray[1] === gray[2], "igual = gris claro");
  assert.deepEqual(decodePng(encodePng(mask)).data, mask.data);
  assert.equal(diffImages(ref, act, { mask: false }).mask, undefined);
});

test("rechaza imágenes incoherentes", () => {
  const bad = { width: 2, height: 2, data: new Uint8Array(3) };
  assert.throws(() => diffImages(bad, solid(2, 2, [0, 0, 0, 255])), /referencia/);
});

test("rendimiento: 1440 × 4000 en una pasada (medido; tope holgado)", () => {
  const W = 1440;
  const H = 4000;
  const ref = solid(W, H, [240, 240, 240, 255]);
  const act = solid(W, H, [240, 240, 240, 255]);
  for (let y = 0; y < H; y += 7) paint(act, (y * 13) % (W - 50), y, 50, 1, [20, 20, 20, 255]);
  const regions = Array.from({ length: 10 }, (_, i) => ({ name: `r${i}`, box: { x: 0, y: i * 400, width: W, height: 400 } }));
  diffImages(ref, act, { regions, mask: false }); // calentamiento del JIT
  const runs: number[] = [];
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    diffImages(ref, act, { regions });
    runs.push(performance.now() - t0);
  }
  const best = Math.min(...runs);
  console.log(`diffImages 1440×4000 con máscara y 10 regiones: ${runs.map((r) => r.toFixed(1)).join(" / ")} ms (mejor ${best.toFixed(1)})`);
  // El objetivo es < 200 ms; el tope duro es holgado para no romper en runners lentos.
  assert.ok(best < 1500, `${best.toFixed(1)} ms`);
});
