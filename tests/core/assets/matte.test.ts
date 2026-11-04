import assert from "node:assert/strict";
import { test } from "node:test";
import { applyMatte, MATTE_SIZE, matteInput, U2NETP } from "../../../src/core/assets/matte.ts";

const solid = (w: number, h: number, rgba: [number, number, number, number]) => {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) out.set(rgba, i * 4);
  return out;
};

test("U2NETP: modelo fijado por tamaño y hash, descarga https de rembg", () => {
  assert.equal(U2NETP.file, "u2netp.onnx");
  assert.equal(U2NETP.bytes, 4_574_861);
  assert.match(U2NETP.sha256, /^[0-9a-f]{64}$/);
  assert.ok(U2NETP.url.startsWith("https://github.com/danielgatis/rembg/releases/download/v0.0.0/"));
});

test("matteInput: 1×3×320×320 NCHW con la normalización de ImageNet", () => {
  const t = matteInput(solid(17, 900, [255, 0, 128, 255]), 17, 900);
  const S = MATTE_SIZE * MATTE_SIZE;
  assert.equal(t.length, 3 * S);
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-3, `${a} ≈ ${b}`);
  near(t[0], (1 - 0.485) / 0.229);
  near(t[S + 1234], (0 - 0.456) / 0.224);
  near(t[2 * S + S - 1], (128 / 255 - 0.406) / 0.225);
});

test("matteInput: el reescalado bilineal conserva una franja izquierda/derecha", () => {
  const w = 640, h = 3;
  const img = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) img.set(x < w / 2 ? [255, 255, 255, 255] : [0, 0, 0, 255], (y * w + x) * 4);
  const t = matteInput(img, w, h);
  assert.ok(t[0] > 2 && t[MATTE_SIZE - 1] < -2);
});

test("matteInput/applyMatte rechazan medidas que no casan", () => {
  assert.throws(() => matteInput(new Uint8ClampedArray(12), 2, 2), RangeError);
  assert.throws(() => applyMatte(solid(2, 2, [0, 0, 0, 255]), 2, 2, new Float32Array(3), 2, 2), RangeError);
  assert.throws(() => applyMatte(solid(2, 2, [0, 0, 0, 255]), 2, 2, new Float32Array(4), 0, 2), RangeError);
});

test("applyMatte: min-max + bilineal a otro tamaño → alfa; color intacto", () => {
  // Máscara 4×2 con rango arbitrario: izquierda fondo (-3), derecha figura (5).
  const mask = new Float32Array([-3, -3, 5, 5, -3, -3, 5, 5]);
  const w = 101, h = 37;
  const out = applyMatte(solid(w, h, [10, 20, 30, 200]), w, h, mask, 4, 2);
  assert.equal(out.length, w * h * 4);
  const alpha = (x: number, y: number) => out[(y * w + x) * 4 + 3];
  assert.equal(alpha(0, 0), 0);
  assert.equal(alpha(w - 1, h - 1), 200);
  assert.ok(alpha(50, 10) > 0 && alpha(50, 10) < 200, "transición suave en el centro");
  assert.deepEqual([...out.slice(0, 3)], [10, 20, 30]);
});

test("applyMatte: máscara plana o con NaN no borra la imagen", () => {
  const out = applyMatte(solid(3, 3, [1, 2, 3, 255]), 3, 3, new Float32Array(MATTE_SIZE * MATTE_SIZE).fill(0.7), MATTE_SIZE, MATTE_SIZE);
  assert.ok([...out].every((v, i) => i % 4 !== 3 || v === 255));
  const nan = applyMatte(solid(2, 1, [1, 2, 3, 255]), 2, 1, new Float32Array([Number.NaN, 1]), 2, 1);
  assert.equal(nan[3], 255);
});
