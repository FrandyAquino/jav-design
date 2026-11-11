import assert from "node:assert/strict";
import { test } from "node:test";
import {
  appendPoint,
  canStartStroke,
  clearSlide,
  INK_LIMITS,
  type InkStroke,
  keepSlides,
  LASER_IDLE_MS,
  LASER_TRAIL_MS,
  pushLaser,
  spotlightRadius,
  strokePath,
  totalInkPoints,
  trimLaser,
} from "../../../src/editor/lib/presentInk.ts";

const stroke = (id: number, slideId: string, points: number[] = []): InkStroke => ({ id, slideId, width: 4, points });
const filled = (n: number): number[] => Array.from({ length: n * 2 }, (_, i) => i);

test("los topes valen 100 trazos, 4000 puntos por trazo y 40 000 en total", () => {
  assert.deepEqual(INK_LIMITS, { strokesPerSlide: 100, pointsPerStroke: 4000, totalPoints: 40000 });
});

test("canStartStroke: tope de 100 trazos por diapositiva, sin afectar a las demás", () => {
  const strokes = Array.from({ length: 99 }, (_, i) => stroke(i, "a", [0, 0]));
  assert.equal(canStartStroke(strokes, "a"), true);
  const full = [...strokes, stroke(99, "a", [0, 0])];
  assert.equal(canStartStroke(full, "a"), false);
  assert.equal(canStartStroke(full, "b"), true);
});

test("canStartStroke: tope de 40 000 puntos en total", () => {
  const strokes = Array.from({ length: 10 }, (_, i) => stroke(i, `s${i}`, filled(4000)));
  assert.equal(totalInkPoints(strokes), 40000);
  assert.equal(canStartStroke(strokes, "otra"), false);
  assert.equal(canStartStroke(strokes.slice(1), "otra"), true);
});

test("appendPoint: el primer punto entra siempre y el resto se simplifica por distancia", () => {
  const s0 = stroke(1, "a");
  const s1 = appendPoint(s0, { x: 10, y: 10 }, 2, 0);
  assert.notEqual(typeof s1, "string");
  const a = s1 as InkStroke;
  assert.deepEqual(a.points, [10, 10]);
  assert.deepEqual(s0.points, [], "no muta el trazo original");
  assert.equal(appendPoint(a, { x: 11, y: 11 }, 2, 1), "same");
  assert.equal(appendPoint(a, { x: 10, y: 10 }, 0, 1), "same", "repetir el punto no añade nada");
  const b = appendPoint(a, { x: 12, y: 10 }, 2, 1) as InkStroke;
  assert.deepEqual(b.points, [10, 10, 12, 10]);
});

test("appendPoint: puntos no finitos o desmesurados no entran", () => {
  const a = stroke(1, "a", [0, 0]);
  for (const p of [{ x: Number.NaN, y: 0 }, { x: 0, y: Number.POSITIVE_INFINITY }, { x: 1e12, y: 0 }]) {
    assert.equal(appendPoint(a, p, 2, 1), "same");
  }
  const b = appendPoint(a, { x: 5, y: 5 }, Number.NaN, 1);
  assert.deepEqual((b as InkStroke).points, [0, 0, 5, 5], "un minDist inválido cuenta como 0");
});

test("appendPoint: tope de 4000 puntos por trazo", () => {
  const at = stroke(1, "a", filled(3999));
  const last = appendPoint(at, { x: 1e6, y: 1e6 }, 2, 3999);
  assert.equal(((last as InkStroke).points.length) / 2, 4000);
  assert.equal(appendPoint(last as InkStroke, { x: 2e6, y: 2e6 }, 2, 4000), "full");
});

test("appendPoint: tope de 40 000 puntos en total", () => {
  const s = stroke(1, "a", [0, 0]);
  assert.notEqual(appendPoint(s, { x: 50, y: 50 }, 2, 39999), "full");
  assert.equal(appendPoint(s, { x: 50, y: 50 }, 2, 40000), "full");
});

test("strokePath: «M x y L …» con números redondeados de forma estable", () => {
  assert.equal(strokePath(stroke(1, "a", [0.123456, 10, 20.006, -0.001, 1 / 3, 2 / 3])), "M 0.12 10 L 20.01 0 0.33 0.67");
  assert.equal(strokePath(stroke(1, "a")), "");
  assert.equal(strokePath(stroke(1, "a", [5, 6])), "M 5 6 L 5 6", "un punto se pinta como un círculo");
  assert.equal(strokePath(stroke(1, "a", [1, 2, 3])), "M 1 2 L 1 2", "un número suelto se ignora");
});

test("strokePath: nunca escribe NaN, Infinity, exponentes ni -0", () => {
  const d = strokePath(stroke(1, "a", [Number.NaN, 1, 2, 3, Number.POSITIVE_INFINITY, 0, 1e30, 4, -1e-9, 1e-9, 999999999.999, -5]));
  assert.equal(d, "M 2 3 L 0 0 1000000000 -5");
  assert.match(d, /^M( -?\d+(\.\d+)?){2}( L( -?\d+(\.\d+)?)+)?$/);
  assert.equal(strokePath(stroke(1, "a", [Number.NaN, Number.NaN])), "");
});

test("clearSlide y keepSlides filtran por diapositiva sin mutar", () => {
  const all = [stroke(1, "a", [0, 0]), stroke(2, "b", [0, 0]), stroke(3, "a", [1, 1]), stroke(4, "c", [0, 0])];
  assert.deepEqual(clearSlide(all, "a").map((s) => s.id), [2, 4]);
  assert.deepEqual(keepSlides(all, new Set(["a", "c"])).map((s) => s.id), [1, 3, 4]);
  assert.equal(all.length, 4);
});

test("pushLaser: guarda la estela de los últimos 250 ms; con movimiento reducido solo el punto", () => {
  assert.equal(LASER_TRAIL_MS, 250);
  let trail = pushLaser([], { x: 0, y: 0, t: 0 }, false);
  trail = pushLaser(trail, { x: 1, y: 0, t: 100 }, false);
  trail = pushLaser(trail, { x: 2, y: 0, t: 300 }, false);
  assert.deepEqual(trail.map((p) => p.t), [100, 300]);
  assert.deepEqual(pushLaser(trail, { x: 3, y: 0, t: 310 }, true), [{ x: 3, y: 0, t: 310 }]);
  assert.deepEqual(pushLaser(trail, { x: Number.NaN, y: 0, t: 320 }, false), trail);
});

test("trimLaser: la estela caduca, el punto dura 2 s quieto", () => {
  assert.equal(LASER_IDLE_MS, 2000);
  const trail = [{ x: 0, y: 0, t: 0 }, { x: 1, y: 0, t: 200 }, { x: 2, y: 0, t: 400 }];
  assert.deepEqual(trimLaser(trail, 500, false).map((p) => p.t), [400]);
  assert.deepEqual(trimLaser(trail, 420, false).map((p) => p.t), [200, 400]);
  assert.deepEqual(trimLaser(trail, 2400, false).map((p) => p.t), [400]);
  assert.deepEqual(trimLaser(trail, 2401, false), []);
  assert.deepEqual(trimLaser(trail, 420, true).map((p) => p.t), [400]);
  assert.deepEqual(trimLaser([], 0, false), []);
});

test("spotlightRadius: 12 % del lado menor, 0 si la vista no es válida", () => {
  assert.equal(spotlightRadius({ w: 1920, h: 1000 }), 120);
  assert.equal(spotlightRadius({ w: 500, h: 1000 }), 60);
  assert.equal(spotlightRadius({ w: 0, h: 1000 }), 0);
  assert.equal(spotlightRadius({ w: Number.NaN, h: 1000 }), 0);
});
