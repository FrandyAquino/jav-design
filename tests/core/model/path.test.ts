import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PATH_D_SAFE,
  cubicAt,
  cubicBounds,
  flattenCubic,
  fmt,
  isPathDataError,
  isStraight,
  nearestOnPath,
  parsePathData,
  pathBounds,
  pathD,
  roundTo2,
  segmentsOf,
  splitCubic,
  subCubic,
  tangentAt,
  viewBoxMap,
  viewBoxUnmap,
  type Segment,
  type Vec,
} from "../../../src/core/model/path.ts";
import type { SubPath } from "../../../src/core/model/types.ts";

const seg = (p0: Vec, c1: Vec, c2: Vec, p1: Vec): Segment => ({ p0, c1, c2, p1, sub: 0, index: 0 });
const near = (a: number, b: number, eps: number, msg?: string) =>
  assert.ok(Math.abs(a - b) <= eps, `${msg ?? ""} ${a} ≉ ${b} (±${eps})`);

const square: SubPath = { points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], closed: true };

/** Mensaje de error de `parsePathData`. */
function parseError(d: string): string {
  try {
    parsePathData(d);
  } catch (e) {
    assert.ok(isPathDataError(e), "debe ser un error de SVG");
    return (e as Error).message;
  }
  assert.fail(`«${d}» debería fallar`);
}

/** Muestras de todos los segmentos en px, para comparar formas sin depender de cómo se dividen. */
function sampleAll(paths: SubPath[], n = 8): Vec[] {
  const out: Vec[] = [];
  paths.forEach((sub, i) => {
    for (const s of segmentsOf(sub, i)) for (let k = 0; k <= n; k++) out.push(cubicAt(s, k / n));
  });
  return out;
}

// --- segmentos -------------------------------------------------------------

test("segmentsOf: rectas como cúbicas degeneradas y segmento de cierre", () => {
  const segs = segmentsOf(square, 3);
  assert.equal(segs.length, 4);
  assert.ok(segs.every(isStraight));
  assert.deepEqual(segs[3], { p0: { x: 0, y: 10 }, c1: { x: 0, y: 10 }, c2: { x: 0, y: 0 }, p1: { x: 0, y: 0 }, sub: 3, index: 3 });
  assert.equal(segmentsOf({ points: square.points }, 0).length, 3);
  assert.equal(segmentsOf({ points: [{ x: 1, y: 1 }], closed: true }, 0).length, 0);
});

test("segmentsOf: los manejadores son relativos a su punto", () => {
  const [s] = segmentsOf({ points: [{ x: 0, y: 0, out: [5, 0] }, { x: 10, y: 10, in: [0, -5] }] }, 0);
  assert.deepEqual(s!.c1, { x: 5, y: 0 });
  assert.deepEqual(s!.c2, { x: 10, y: 5 });
  assert.equal(isStraight(s!), false);
});

test("cubicBounds: extremos interiores exactos", () => {
  // Arco simétrico: la cima está en t = 0.5, y = 0.75 · 100.
  const b = cubicBounds(seg({ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 100, y: 100 }, { x: 100, y: 0 }));
  near(b.x, 0, 1e-9);
  near(b.w, 100, 1e-9);
  near(b.y, 0, 1e-9);
  near(b.h, 75, 1e-9);
  // Curva en S que se sale por los dos lados en x.
  const s = seg({ x: 0, y: 0 }, { x: 60, y: 0 }, { x: -60, y: 10 }, { x: 0, y: 10 });
  const sb = cubicBounds(s);
  let minX = Infinity, maxX = -Infinity;
  for (let k = 0; k <= 10000; k++) {
    const p = cubicAt(s, k / 10000);
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
  }
  near(sb.x, minX, 1e-6);
  near(sb.x + sb.w, maxX, 1e-6);
  assert.ok(sb.x < 0 && sb.x + sb.w > 0);
});

test("pathBounds: curvas incluidas; null sin puntos", () => {
  assert.deepEqual(pathBounds([square]), { x: 0, y: 0, w: 10, h: 10 });
  assert.equal(pathBounds([]), null);
  assert.equal(pathBounds([{ points: [] }]), null);
  const b = pathBounds([{ points: [{ x: 0, y: 0, out: [0, 100] }, { x: 100, y: 0, in: [0, 100] }] }])!;
  near(b.h, 75, 1e-9);
  assert.deepEqual(pathBounds([{ points: [{ x: 3, y: 4 }] }]), { x: 3, y: 4, w: 0, h: 0 });
});

test("splitCubic conserva la curva (±1e-6)", () => {
  const s = seg({ x: 0, y: 0 }, { x: 30, y: 80 }, { x: 70, y: -40 }, { x: 100, y: 20 });
  for (const t of [0.1, 0.37, 0.5, 0.9]) {
    const [a, b] = splitCubic(s, t);
    for (let k = 0; k <= 20; k++) {
      const u = k / 20;
      const pa = cubicAt(a, u), qa = cubicAt(s, u * t);
      near(pa.x, qa.x, 1e-6);
      near(pa.y, qa.y, 1e-6);
      const pb = cubicAt(b, u), qb = cubicAt(s, t + u * (1 - t));
      near(pb.x, qb.x, 1e-6);
      near(pb.y, qb.y, 1e-6);
    }
    assert.deepEqual(a.p1, b.p0);
  }
});

test("subCubic: tramo entre t0 y t1, también invertido", () => {
  const s = seg({ x: 0, y: 0 }, { x: 30, y: 80 }, { x: 70, y: -40 }, { x: 100, y: 20 });
  const piece = subCubic(s, 0.2, 0.7);
  for (let k = 0; k <= 10; k++) {
    const u = k / 10;
    const p = cubicAt(piece, u), q = cubicAt(s, 0.2 + u * 0.5);
    near(p.x, q.x, 1e-6);
    near(p.y, q.y, 1e-6);
  }
  const rev = subCubic(s, 0.7, 0.2);
  const p = cubicAt(rev, 0), q = cubicAt(s, 0.7);
  near(p.x, q.x, 1e-9);
  near(p.y, q.y, 1e-9);
  assert.deepEqual(subCubic(s, 0, 1), s);
  assert.deepEqual(subCubic(s, 0.4, 1).p1, s.p1);
});

test("tangentAt: derivada y reserva con manejador nulo", () => {
  const line = seg({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 0 });
  const t0 = tangentAt(line, 0);
  assert.ok(t0.x > 0 && t0.y === 0);
  const t1 = tangentAt(line, 1);
  assert.ok(t1.x > 0 && t1.y === 0);
  const dot = seg({ x: 1, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 1 });
  assert.deepEqual(tangentAt(dot, 0.5), { x: 0, y: 0 });
});

test("nearestOnPath: segmento, t y distancia; null fuera de alcance", () => {
  const hit = nearestOnPath([square], { x: 4, y: -2 }, 5)!;
  assert.equal(hit.sub, 0);
  assert.equal(hit.index, 0);
  near(hit.point.x, 4, 1e-6);
  near(hit.point.y, 0, 1e-6);
  near(hit.dist, 2, 1e-6);
  // `t` es el de la cúbica (una recta degenerada no es lineal en t): B(t) = point.
  const at = cubicAt(segmentsOf(square, 0)[0]!, hit.t);
  near(at.x, hit.point.x, 1e-9);
  const close = nearestOnPath([square], { x: -1, y: 5 }, 5)!;
  assert.equal(close.index, 3); // segmento de cierre
  near(close.point.x, 0, 1e-6);
  near(close.point.y, 5, 1e-6);
  assert.equal(nearestOnPath([square], { x: 40, y: 40 }, 5), null);

  // Curva: el refinamiento llega al mínimo real (comparado con fuerza bruta).
  const curve: SubPath = { points: [{ x: 0, y: 0, out: [40, 90] }, { x: 100, y: 0, in: [-40, 90] }] };
  const p = { x: 50, y: 80 };
  const got = nearestOnPath([curve], p, 100)!;
  const s = segmentsOf(curve, 0)[0]!;
  let best = Infinity;
  for (let k = 0; k <= 100000; k++) {
    const q = cubicAt(s, k / 100000);
    best = Math.min(best, Math.hypot(q.x - p.x, q.y - p.y));
  }
  near(got.dist, best, 1e-4);
});

test("flattenCubic: recta = 2 vértices; curva dentro de tolerancia", () => {
  const line = segmentsOf(square, 0)[0]!;
  assert.deepEqual(flattenCubic(line, 0.25), [{ p: { x: 0, y: 0 }, t: 0 }, { p: { x: 10, y: 0 }, t: 1 }]);

  const s = seg({ x: 0, y: 0 }, { x: 30, y: 80 }, { x: 70, y: -40 }, { x: 100, y: 20 });
  for (const tol of [1, 0.25, 0.05]) {
    const poly = flattenCubic(s, tol);
    assert.equal(poly[0]!.t, 0);
    assert.equal(poly[poly.length - 1]!.t, 1);
    assert.deepEqual(poly[poly.length - 1]!.p, s.p1);
    for (let k = 1; k < poly.length; k++) {
      const a = poly[k - 1]!, b = poly[k]!;
      assert.ok(b.t > a.t);
      // Puntos de la curva entre dos vértices: cerca de la cuerda.
      for (let j = 1; j < 8; j++) {
        const q = cubicAt(s, a.t + ((b.t - a.t) * j) / 8);
        const dx = b.p.x - a.p.x, dy = b.p.y - a.p.y;
        const d = Math.abs((q.x - a.p.x) * dy - (q.y - a.p.y) * dx) / Math.hypot(dx, dy);
        assert.ok(d <= tol + 1e-9, `desvío ${d} > ${tol}`);
      }
    }
    // Cada vértice está sobre la curva en su t.
    for (const v of poly) {
      const q = cubicAt(s, v.t);
      near(v.p.x, q.x, 1e-9);
      near(v.p.y, q.y, 1e-9);
    }
  }
  assert.ok(flattenCubic(s, 0.05).length > flattenCubic(s, 1).length);
});

// --- viewBox ---------------------------------------------------------------

test("viewBoxMap: (p − min) · tamaño / viewBox, ida y vuelta", () => {
  const node = { viewBox: [10, 20, 50, 100] as [number, number, number, number], width: 100, height: 50 };
  const map = viewBoxMap(node), unmap = viewBoxUnmap(node);
  assert.deepEqual(map({ x: 10, y: 20 }), { x: 0, y: 0 });
  assert.deepEqual(map({ x: 60, y: 120 }), { x: 100, y: 50 });
  assert.deepEqual(map({ x: 35, y: 70 }), { x: 50, y: 25 });
  assert.deepEqual(unmap(map({ x: 33, y: 44 })), { x: 33, y: 44 });
});

test("viewBoxMap: eje de tamaño 0 solo se desplaza; sin viewBox es identidad", () => {
  const line = { viewBox: [5, 7, 100, 0] as [number, number, number, number], width: 200, height: 0 };
  assert.deepEqual(viewBoxMap(line)({ x: 105, y: 7 }), { x: 200, y: 0 });
  assert.deepEqual(viewBoxUnmap(line)({ x: 200, y: 0 }), { x: 105, y: 7 });
  assert.deepEqual(viewBoxMap({})({ x: 3, y: 4 }), { x: 3, y: 4 });
  // Tamaño no numérico (no debería ocurrir en forma canónica): usa el del viewBox.
  assert.deepEqual(viewBoxMap({ viewBox: [0, 0, 10, 10], width: "fill" })({ x: 10, y: 10 }), { x: 10, y: 10 });
});

// --- pathD -----------------------------------------------------------------

test("fmt: ≤ 2 decimales, sin exponente ni -0", () => {
  assert.equal(fmt(1), "1");
  assert.equal(fmt(1.5), "1.5");
  assert.equal(fmt(1.005), "1");
  assert.equal(fmt(-0.001), "0");
  assert.equal(fmt(-0), "0");
  assert.equal(fmt(100), "100");
  assert.equal(fmt(-12.3456), "-12.35");
  assert.equal(fmt(1e-7), "0");
  assert.equal(fmt(1e25), "1000000000000000");
  assert.equal(fmt(Number.NaN), "0");
  assert.equal(fmt(Infinity), "0");
});

test("pathD: rectas como L, curvas como C, cierre con Z", () => {
  assert.equal(pathD([square]), "M0 0 L10 0 L10 10 L0 10 Z");
  assert.equal(pathD([{ points: square.points }]), "M0 0 L10 0 L10 10 L0 10");
  const curve: SubPath = { points: [{ x: 0, y: 0, out: [5, 0] }, { x: 10, y: 10, in: [0, -5] }] };
  assert.equal(pathD([curve]), "M0 0 C5 0 10 5 10 10");
  // Manejadores [0, 0] cuentan como ausentes.
  assert.equal(pathD([{ points: [{ x: 0, y: 0, out: [0, 0] }, { x: 1, y: 1, in: [0, 0] }] }]), "M0 0 L1 1");
  // Cierre curvo: C hasta el primero y Z.
  const loop: SubPath = { points: [{ x: 0, y: 0, in: [-5, 0] }, { x: 10, y: 0 }], closed: true };
  assert.equal(pathD([loop]), "M0 0 L10 0 C10 0 -5 0 0 0 Z");
  assert.equal(pathD([square, { points: [{ x: 1, y: 1 }, { x: 2, y: 2 }] }]), "M0 0 L10 0 L10 10 L0 10 Z M1 1 L2 2");
  assert.equal(pathD([]), "");
});

test("pathD: aplica map a puntos y controles absolutos", () => {
  const node = { viewBox: [0, 0, 10, 10] as [number, number, number, number], width: 20, height: 40 };
  const curve: SubPath = { points: [{ x: 0, y: 0, out: [5, 0] }, { x: 10, y: 10, in: [0, -5] }] };
  assert.equal(pathD([curve], viewBoxMap(node)), "M0 0 C10 0 20 20 20 40");
});

test("pathD: el alfabeto es siempre [MLCZ0-9 .-] y sin exponentes", () => {
  const weird: SubPath[] = [
    { points: [{ x: 1e-9, y: -1e-9, out: [1e21, -1e21] }, { x: Number.NaN, y: Infinity, in: [0.123456, -99999.999] }], closed: true },
    { points: [{ x: -0, y: 3.14159 }, { x: 100000, y: -100000 }] },
  ];
  const d = pathD(weird);
  assert.match(d, PATH_D_SAFE);
  assert.ok(!/e/i.test(d));
  assert.ok(!d.includes("-0 ") && !d.endsWith("-0"));
  assert.match(pathD(parsePathData("M0 0 A50 30 20 1 1 100 100 Q 3 4 5 6 T 9 9 Z")), PATH_D_SAFE);
});

// --- parsePathData -----------------------------------------------------------

test("parsePathData: M, L, H, V, Z absolutos y relativos", () => {
  assert.deepEqual(parsePathData("M0 0 L10 0 H10 V10 H0 Z"), [
    { points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], closed: true },
  ]);
  assert.deepEqual(parsePathData("m5 5 l10 0 h-5 v5 z"), [
    { points: [{ x: 5, y: 5 }, { x: 15, y: 5 }, { x: 10, y: 5 }, { x: 10, y: 10 }], closed: true },
  ]);
  // Pares tras M son rectas; tras m, relativas.
  assert.deepEqual(parsePathData("M0 0 10 0 10 10"), [{ points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] }]);
  assert.deepEqual(parsePathData("m1 1 2 0 0 2"), [{ points: [{ x: 1, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 3 }] }]);
});

test("parsePathData: un punto final igual al primero se funde al cerrar", () => {
  assert.deepEqual(parsePathData("M0 0 L10 0 L10 10 L0 0 Z"), [
    { points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], closed: true },
  ]);
  // Con curva de vuelta, su manejador de entrada pasa al primero.
  const [sub] = parsePathData("M0 0 L10 0 C10 5 5 0 0 0 Z");
  assert.equal(sub!.points.length, 2);
  assert.deepEqual(sub!.points[0]!.in, [5, 0]);
  assert.deepEqual(sub!.points[1]!.out, [0, 5]);
});

test("parsePathData: tras Z sin M se empieza en el punto inicial; m relativo al inicio", () => {
  const subs = parsePathData("M10 10 L20 10 L20 20 Z L0 0 m5 5 l1 0");
  assert.equal(subs.length, 3);
  assert.deepEqual(subs[1], { points: [{ x: 10, y: 10 }, { x: 0, y: 0 }] });
  assert.deepEqual(subs[2], { points: [{ x: 5, y: 5 }, { x: 6, y: 5 }] });
  const rel = parsePathData("M10 10 L20 10 Z m1 1 l1 0");
  assert.deepEqual(rel[1]!.points[0], { x: 11, y: 11 });
});

test("parsePathData: C y S (reflejo) con manejadores relativos y suavidad inferida", () => {
  const [sub] = parsePathData("M0 0 C0 10 10 10 10 0 S20 -10 20 0");
  assert.deepEqual(sub!.points[0], { x: 0, y: 0, out: [0, 10] });
  assert.deepEqual(sub!.points[1], { x: 10, y: 0, in: [0, 10], out: [0, -10], type: "smooth" });
  assert.deepEqual(sub!.points[2], { x: 20, y: 0, in: [0, -10] });
  const [r] = parsePathData("m0 0 c0 10 10 10 10 0 s10 -10 10 0");
  assert.deepEqual(r, sub);
  // S sin C previo: el primer control es el punto actual.
  const [s2] = parsePathData("M0 0 S10 10 20 0");
  assert.equal(s2!.points[0]!.out, undefined);
  assert.deepEqual(s2!.points[1]!.in, [-10, 10]);
  // Esquina: manejadores no colineales.
  const [c] = parsePathData("M0 0 C0 10 10 10 10 0 C20 10 20 10 30 0");
  assert.equal(c!.points[1]!.type, undefined);
});

test("parsePathData: Q y T pasan a cúbicas exactas", () => {
  const subs = parsePathData("M0 0 Q50 100 100 0 T200 0");
  const quad = (p0: Vec, q: Vec, p1: Vec, t: number): Vec => ({
    x: (1 - t) ** 2 * p0.x + 2 * (1 - t) * t * q.x + t * t * p1.x,
    y: (1 - t) ** 2 * p0.y + 2 * (1 - t) * t * q.y + t * t * p1.y,
  });
  const [a, b] = segmentsOf(subs[0]!, 0);
  for (let k = 0; k <= 10; k++) {
    const t = k / 10;
    const qa = quad({ x: 0, y: 0 }, { x: 50, y: 100 }, { x: 100, y: 0 }, t), pa = cubicAt(a!, t);
    near(pa.x, qa.x, 1e-9);
    near(pa.y, qa.y, 1e-9);
    // T refleja el control: (150, −100).
    const qb = quad({ x: 100, y: 0 }, { x: 150, y: -100 }, { x: 200, y: 0 }, t), pb = cubicAt(b!, t);
    near(pb.x, qb.x, 1e-9);
    near(pb.y, qb.y, 1e-9);
  }
  assert.equal(subs[0]!.points[1]!.type, "smooth");
  assert.deepEqual(parsePathData("m0 0 q50 100 100 0 t100 0"), subs);
  // T sin Q previo = recta (control en el punto actual).
  const [t] = parsePathData("M0 0 T10 0");
  assert.ok(segmentsOf(t!, 0).every((s) => Math.abs(cubicAt(s, 0.5).y) < 1e-9));
});

test("parsePathData: círculo de 4 arcos ≈ elipse (±0.1)", () => {
  const subs = parsePathData("M150 100 A50 50 0 0 1 100 150 A50 50 0 0 1 50 100 A50 50 0 0 1 100 50 A50 50 0 0 1 150 100 Z");
  assert.equal(subs.length, 1);
  assert.equal(subs[0]!.points.length, 4);
  assert.equal(subs[0]!.closed, true);
  assert.ok(subs[0]!.points.every((p) => p.type === "smooth"));
  for (const p of sampleAll(subs, 32)) near(Math.hypot(p.x - 100, p.y - 100), 50, 0.1);
  const b = pathBounds(subs)!;
  near(b.x, 50, 0.1);
  near(b.w, 100, 0.1);
});

test("parsePathData: arcos girados, grandes, relativos y degenerados", () => {
  // Semielipse girada 30° (rx 60, ry 20): todos los puntos cumplen la ecuación.
  const subs = parsePathData("M0 0 a60 20 30 1 1 0.0001 0.0001");
  const phi = (30 * Math.PI) / 180;
  const pts = sampleAll(subs, 16);
  // Centro: el arco grande casi cerrado pasa por el origen; se estima por la media de los extremos.
  const b = pathBounds(subs)!;
  const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  for (const p of pts) {
    const dx = p.x - c.x, dy = p.y - c.y;
    const u = Math.cos(phi) * dx + Math.sin(phi) * dy, v = -Math.sin(phi) * dx + Math.cos(phi) * dy;
    near((u / 60) ** 2 + (v / 20) ** 2, 1, 0.01);
  }
  // Cada arco se parte en cúbicas de ≤ 90°: casi una vuelta → 4 tramos.
  assert.equal(subs[0]!.points.length, 5);
  // Radio demasiado pequeño se agranda (SVG): media vuelta entre (0,0) y (100,0).
  const [half] = parsePathData("M0 0 A1 1 0 0 1 100 0");
  for (const p of sampleAll([half!], 16)) near(Math.hypot(p.x - 50, p.y), 50, 0.1);
  assert.ok(sampleAll([half!]).every((p) => p.y <= 1e-6), "barrido 1 en y hacia abajo de SVG = arriba");
  // Radio 0 = recta; arco a su propio punto no dibuja nada.
  assert.deepEqual(parsePathData("M0 0 A0 10 0 0 1 10 10"), [{ points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }]);
  assert.deepEqual(parsePathData("M5 5 A10 10 0 0 1 5 5"), [{ points: [{ x: 5, y: 5 }] }]);
  // Banderas pegadas.
  assert.deepEqual(parsePathData("M0 0 a1 1 0 00 2 0"), parsePathData("M0 0 a1 1 0 0 0 2 0"));
});

test("parsePathData: números pegados, comas y exponentes", () => {
  assert.deepEqual(parsePathData("M1-2L.5.5l-1e1,2E+1"), [{ points: [{ x: 1, y: -2 }, { x: 0.5, y: 0.5 }, { x: -9.5, y: 20.5 }] }]);
  assert.deepEqual(parsePathData("  M 1 , 2\n\tL3,4  "), [{ points: [{ x: 1, y: 2 }, { x: 3, y: 4 }] }]);
  assert.deepEqual(parsePathData("M+1 +2 L1.5e-1 0"), [{ points: [{ x: 1, y: 2 }, { x: 0.15, y: 0 }] }]);
});

test("parsePathData: errores en español con posición", () => {
  assert.equal(parseError("M0 0 L10"), "SVG inválido en la posición 9: se esperaba un número");
  assert.equal(parseError("L0 0"), "SVG inválido en la posición 1: el trazado debe empezar con M");
  assert.equal(parseError("10 0"), "SVG inválido en la posición 1: el trazado debe empezar con M");
  assert.equal(parseError("M0 0 X 1"), "SVG inválido en la posición 6: comando desconocido «X»");
  assert.equal(parseError("M0 0 Z 5"), "SVG inválido en la posición 8: se esperaba un comando");
  assert.equal(parseError("M0 0 L1 2 # 2"), "SVG inválido en la posición 11: carácter inesperado «#»");
  assert.equal(parseError("M0 0 A1 1 0 2 0 5 5"), "SVG inválido en la posición 13: se esperaba una bandera de arco (0 o 1)");
  assert.equal(parseError("M0 0 L1,,2"), "SVG inválido en la posición 9: se esperaba un número");
  assert.equal(parseError("M1e999 0"), "SVG inválido en la posición 2: número fuera de rango");
  assert.equal(parseError("M0 0 L."), "SVG inválido en la posición 7: se esperaba un número");
  assert.equal(parseError(""), "SVG inválido: el trazado está vacío");
  assert.equal(parseError("   "), "SVG inválido: el trazado está vacío");
  assert.equal(isPathDataError(new Error("x")), false);
});

test("parsePathData: límites de longitud, puntos y subtrayectos (lineal)", () => {
  assert.match(parseError("M0 0" + " ".repeat(200_000)), /200004 caracteres \(máximo 200000\)/);
  assert.throws(() => parsePathData("M0 0 L1 1", { maxLength: 5 }), /máximo 5/);
  const many = "M0 0" + " L1 1".repeat(5000);
  assert.match(parseError(many), /más de 5000 puntos/);
  assert.equal(parsePathData("M0 0" + " L1 1".repeat(4999))[0]!.points.length, 5000);
  assert.match(parseError("M0 0 L1 1 ".repeat(101)), /más de 100 subtrayectos/);
  // Arcos: cada uno añade hasta 4 puntos y también cuentan.
  assert.throws(() => parsePathData("M0 0" + " a5 5 0 1 1 0.01 0".repeat(10), { maxPoints: 20 }), /más de 20 puntos/);

  // 200 000 caracteres válidos se procesan en un tiempo acotado (sin retroceso).
  const big = "M0 0" + " L1 2".repeat(2000) + " ".repeat(200_000 - 4 - 5 * 2000);
  const t0 = performance.now();
  parsePathData(big);
  assert.ok(performance.now() - t0 < 500);
});

test("ida y vuelta pathD(parsePathData(d)) estable", () => {
  const ds = [
    "M0 0 L10 0 L10 10 L0 10 Z",
    "M0 0 C0 10 10 10 10 0 S20 -10 20 0",
    "M150 100 A50 50 0 0 1 100 150 A50 50 0 0 1 50 100 A50 50 0 0 1 100 50 A50 50 0 0 1 150 100 Z",
    "M0 0 Q50 100 100 0 T200 0 Z M10 10 h5 v5 h-5 z",
    "m2.5 3.25 a20 10 45 1 0 30 -12 l-4 4 z",
  ];
  for (const d of ds) {
    const once = pathD(parsePathData(d));
    const twice = pathD(parsePathData(once));
    assert.equal(twice, once, d);
    assert.match(once, PATH_D_SAFE);
  }
  assert.equal(pathD(parsePathData("M0 0 L10 0 L10 10 L0 10 Z")), "M0 0 L10 0 L10 10 L0 10 Z");
});

test("roundTo2: 2 decimales, manejadores nulos fuera y tipo conservado", () => {
  const out = roundTo2([
    { points: [{ x: 1.23456, y: -0.001, out: [0.001, -0.004], type: "smooth" }, { x: 2, y: 3, in: [1.005, 2.999] }], closed: true },
    { points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
  ]);
  assert.deepEqual(out, [
    { points: [{ x: 1.23, y: 0, type: "smooth" }, { x: 2, y: 3, in: [1, 3] }], closed: true },
    { points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
  ]);
  assert.ok(!Object.is(out[0]!.points[0]!.y, -0));
});
