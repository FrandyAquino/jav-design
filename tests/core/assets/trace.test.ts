import assert from "node:assert/strict";
import { test } from "node:test";
import { TRACE_LIMITS, traceImage, tracePointCount, traceToNode, type TraceResult } from "../../../src/core/assets/trace.ts";
import { isSafeColor } from "../../../src/core/model/safe.ts";
import { parseNodeInput } from "../../../src/core/model/schema.ts";
import { MAX_PATH_POINTS, MAX_SUBPATHS } from "../../../src/core/model/vector.ts";

type RGBA = [number, number, number, number];
function image(w: number, h: number, at: (x: number, y: number) => RGBA): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.set(at(x, y), (y * w + x) * 4);
  return out;
}
const CLEAR: RGBA = [0, 0, 0, 0];
const opts = { colors: 6, detail: "medium", smooth: true } as const;

/** Bounding box de un subtrayecto. */
function bbox(points: { x: number; y: number }[]) {
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

function checkLimits(r: TraceResult) {
  assert.ok(r.layers.length <= TRACE_LIMITS.maxNodes - 1);
  assert.ok(tracePointCount(r) <= TRACE_LIMITS.maxPoints);
  for (const l of r.layers) {
    assert.ok(l.paths.length >= 1 && l.paths.length <= MAX_SUBPATHS);
    assert.ok(l.paths.reduce((n, s) => n + s.points.length, 0) <= MAX_PATH_POINTS);
    assert.ok(isSafeColor(l.color) && /^#[0-9a-f]{6}$/.test(l.color));
  }
}

test("círculo con hueco: un color → anillo exterior + interior (evenodd)", () => {
  const ring = image(200, 200, (x, y) => {
    const d = Math.hypot(x + 0.5 - 100, y + 0.5 - 100);
    return d <= 80 && d >= 40 ? [20, 30, 200, 255] : CLEAR;
  });
  const r = traceImage(ring, 200, 200, opts);
  assert.equal(r.width, 200);
  assert.equal(r.layers.length, 1);
  assert.equal(r.trimmed, false);
  const [layer] = r.layers;
  assert.equal(layer.color, "#141ec8");
  assert.equal(layer.paths.length, 2);
  const [outer, inner] = layer.paths.map((s) => bbox(s.points)).sort((a, b) => b.x1 - b.x0 - (a.x1 - a.x0));
  assert.ok(Math.abs(outer.x1 - outer.x0 - 160) < 3, `exterior ≈ 160 (${outer.x1 - outer.x0})`);
  assert.ok(Math.abs(inner.x1 - inner.x0 - 80) < 3, `interior ≈ 80 (${inner.x1 - inner.x0})`);
  assert.ok(layer.paths.every((s) => s.closed === true));
  assert.ok(layer.paths[0].points.some((p) => p.type === "smooth" && p.in && p.out), "con smooth hay cúbicas");
  const node = traceToNode(r, { name: "Logo · vector", width: 100, height: 100 });
  const child = node.children![0];
  assert.equal(child.fillRule, "evenodd");
  assert.deepEqual(child.viewBox, [0, 0, 200, 200]);
  checkLimits(r);
});

test("sin smooth: solo esquinas, sin manejadores", () => {
  const sq = image(64, 64, (x, y) => (x > 10 && x < 50 && y > 10 && y < 50 ? [0, 0, 0, 255] : CLEAR));
  const r = traceImage(sq, 64, 64, { ...opts, smooth: false });
  assert.equal(r.layers.length, 1);
  for (const p of r.layers[0].paths[0].points) assert.ok(!p.in && !p.out && !p.type);
});

test("dos colores: capas apiladas por área, la de abajo cubre todo (sin rendija)", () => {
  const img = image(100, 80, (x) => (x < 60 ? [230, 20, 20, 255] : [20, 20, 230, 255]));
  const r = traceImage(img, 100, 80, opts);
  assert.equal(r.layers.length, 2);
  assert.equal(r.layers[0].color, "#e61414");
  assert.equal(r.layers[1].color, "#1414e6");
  assert.equal(r.layers[0].area, 60 * 80);
  assert.equal(r.layers[1].area, 40 * 80);
  // Máscara acumulada: la capa roja (abajo) es la imagen entera; la azul, su franja.
  const bottom = bbox(r.layers[0].paths[0].points), top = bbox(r.layers[1].paths[0].points);
  assert.ok(bottom.x0 <= 0.5 && bottom.x1 >= 99.5 && bottom.y0 <= 0.5 && bottom.y1 >= 79.5);
  assert.ok(top.x0 >= 59 && top.x0 <= 61 && top.x1 >= 99.5);
  checkLimits(r);
});

test("transparente → nada; entrada inválida → vacío", () => {
  assert.deepEqual(traceImage(image(32, 32, () => CLEAR), 32, 32, opts).layers, []);
  assert.deepEqual(traceImage(new Uint8ClampedArray(10), 32, 32, opts).layers, []);
  assert.deepEqual(traceImage(new Uint8ClampedArray(0), 0, 0, opts).layers, []);
});

test("alfa < 128 cuenta como transparente", () => {
  const img = image(40, 40, (x) => (x < 20 ? [0, 0, 0, 127] : [0, 0, 0, 200]));
  const r = traceImage(img, 40, 40, opts);
  assert.equal(r.layers.length, 1);
  assert.equal(r.layers[0].area, 20 * 40);
});

test("reduce a ≤ 512 de lado y respeta la proporción", () => {
  const img = image(1200, 600, (x) => (x < 600 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
  const r = traceImage(img, 1200, 600, opts);
  assert.equal(r.width, 512);
  assert.equal(r.height, 256);
  assert.equal(r.layers.length, 2);
});

// LCG determinista para el ruido (nada de Math.random en pruebas tampoco).
function noise(w: number, h: number, seed = 7): Uint8ClampedArray {
  let s = seed >>> 0;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32) * 256;
  return image(w, h, () => [rnd(), rnd(), rnd(), 255]);
}

test("ruido 512²: topes de capas, subtrayectos y puntos; trimmed", () => {
  const t0 = performance.now();
  const r = traceImage(noise(512, 512), 512, 512, { colors: 16, detail: "high", smooth: true });
  const ms = performance.now() - t0;
  assert.equal(r.trimmed, true);
  assert.ok(r.layers.length >= 2 && r.layers.length <= 16);
  checkLimits(r);
  assert.ok(ms < 15_000, `tardó ${ms.toFixed(0)} ms`);
  const node = traceToNode(r, { name: "Ruido", width: 512, height: 512 });
  assert.ok(node.children!.length <= TRACE_LIMITS.maxNodes - 1);
  parseNodeInput(JSON.parse(JSON.stringify(node)));
});

test("colores fuera de rango se acotan a 2…16", () => {
  const img = noise(64, 64, 3);
  assert.ok(traceImage(img, 64, 64, { ...opts, colors: 99 }).layers.length <= 16);
  assert.ok(traceImage(img, 64, 64, { ...opts, colors: 1 }).layers.length <= 2);
  assert.ok(traceImage(img, 64, 64, { ...opts, colors: Number.NaN }).layers.length <= 16);
});

test("determinista: mismas entradas → mismo resultado", () => {
  const img = noise(128, 96, 11);
  const a = traceImage(img, 128, 96, { colors: 8, detail: "low", smooth: true });
  const b = traceImage(img, 128, 96, { colors: 8, detail: "low", smooth: true });
  assert.deepEqual(a, b);
});

test("más detalle → más puntos", () => {
  const blob = image(256, 256, (x, y) => (Math.hypot(x - 128, y - 128) < 90 + 12 * Math.sin(Math.atan2(y - 128, x - 128) * 7) ? [0, 120, 0, 255] : [250, 250, 250, 255]));
  const low = tracePointCount(traceImage(blob, 256, 256, { colors: 2, detail: "low", smooth: false }));
  const high = tracePointCount(traceImage(blob, 256, 256, { colors: 2, detail: "high", smooth: false }));
  assert.ok(high > low, `${high} > ${low}`);
});

test("traceToNode: frame con un path por color que pasa parseNodeInput", () => {
  const img = image(90, 90, (x, y) => (y < 30 ? [255, 0, 0, 255] : y < 60 ? [0, 255, 0, 255] : [0, 0, 255, 255]));
  const r = traceImage(img, 90, 90, opts);
  assert.equal(r.layers.length, 3);
  const node = traceToNode(r, { name: "  Logo\n· vector  ", width: 180, height: 180 });
  const parsed = parseNodeInput(JSON.parse(JSON.stringify(node)));
  assert.equal(parsed.type, "frame");
  assert.equal(parsed.name, "Logo · vector");
  assert.equal(parsed.width, 180);
  assert.equal(parsed.children!.length, 3);
  for (const c of parsed.children!) {
    assert.equal(c.type, "path");
    assert.equal(c.fillRule, "evenodd");
    assert.equal(c.width, 180);
    assert.ok(typeof c.fill === "string" && isSafeColor(c.fill));
  }
  assert.equal(traceToNode(r, { name: "", width: Number.NaN, height: -1 }).name, "Vector");
});

test("bloques de 16 colores: llega al tope total de 40 000 puntos y ≤ 100 subtrayectos por capa", () => {
  let s = 5;
  const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const W = 512, B = 4;
  const pal = Array.from({ length: 16 }, () => [rnd() * 255, rnd() * 255, rnd() * 255]);
  const grid = Array.from({ length: (W / B) ** 2 }, () => Math.floor(rnd() * 16));
  const img = image(W, W, (x, y) => {
    const c = pal[grid[Math.floor(y / B) * (W / B) + Math.floor(x / B)]];
    return [c[0], c[1], c[2], 255];
  });
  const r = traceImage(img, W, W, { colors: 16, detail: "high", smooth: true });
  assert.equal(r.trimmed, true);
  assert.equal(r.layers.length, 16);
  assert.ok(tracePointCount(r) > 20_000 && tracePointCount(r) <= TRACE_LIMITS.maxPoints);
  assert.ok(r.layers.some((l) => l.paths.length === MAX_SUBPATHS));
  // La capa de abajo es la imagen entera: un único rectángulo.
  assert.equal(r.layers[0].paths.length, 1);
  checkLimits(r);
  const node = traceToNode(r, { name: "Bloques", width: 300, height: 300 });
  assert.equal(1 + node.children!.length, TRACE_LIMITS.maxNodes);
  parseNodeInput(JSON.parse(JSON.stringify(node)));
});
