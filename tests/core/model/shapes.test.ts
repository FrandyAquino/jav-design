import assert from "node:assert/strict";
import { pathD } from "../../../src/core/model/path.ts";
import { test } from "node:test";
import {
  KAPPA, applyArrows, arrowHead, arrowInset, clampRectRadii, ellipsePaths, polygonPaths, rectPaths, roundCorners,
  shapeOutline, starPaths, toPathProps, vectorPaths, type Vec,
} from "../../../src/core/model/shapes.ts";
import type { PathPoint, SubPath } from "../../../src/core/model/types.ts";

/** AABB muestreando cada cúbica (independiente de path.ts). */
function bounds(paths: SubPath[]): { x: number; y: number; w: number; h: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const sp of paths) {
    const n = sp.points.length;
    const segs = sp.closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const a = sp.points[i];
      const b = sp.points[(i + 1) % n];
      const c1 = { x: a.x + (a.out?.[0] ?? 0), y: a.y + (a.out?.[1] ?? 0) };
      const c2 = { x: b.x + (b.in?.[0] ?? 0), y: b.y + (b.in?.[1] ?? 0) };
      for (let k = 0; k <= 200; k++) {
        const t = k / 200, m = 1 - t;
        const x = m ** 3 * a.x + 3 * m * m * t * c1.x + 3 * m * t * t * c2.x + t ** 3 * b.x;
        const y = m ** 3 * a.y + 3 * m * m * t * c1.y + 3 * m * t * t * c2.y + t ** 3 * b.y;
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
    }
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function near(a: number, b: number, eps = 0.01, msg?: string): void {
  assert.ok(Math.abs(a - b) <= eps, msg ?? `${a} ≉ ${b}`);
}

function assertBox(paths: SubPath[], w: number, h: number): void {
  const b = bounds(paths);
  near(b.x, 0); near(b.y, 0); near(b.w, w); near(b.h, h);
}

const noHandles = (p: PathPoint): boolean => !p.in && !p.out;

test("triángulo: primer vértice arriba al centro, sentido horario, AABB = caja", () => {
  const [sp] = polygonPaths(120, 80);
  assert.equal(sp.closed, true);
  assert.equal(sp.points.length, 3);
  assert.ok(sp.points.every(noHandles));
  near(sp.points[0].x, 60); near(sp.points[0].y, 0);
  // Horario en pantalla (y hacia abajo): el segundo vértice está a la derecha.
  assert.ok(sp.points[1].x > 60 && sp.points[2].x < 60);
  assertBox([sp], 120, 80);
});

test("polígono: lados por defecto, recortados a 3–60 y AABB = caja", () => {
  assert.equal(polygonPaths(10, 10, 6)[0].points.length, 6);
  assert.equal(polygonPaths(10, 10, 2)[0].points.length, 3);
  assert.equal(polygonPaths(10, 10, 99)[0].points.length, 60);
  for (const n of [3, 4, 5, 7, 12]) assertBox(polygonPaths(200, 50, n), 200, 50);
});

test("estrella: vértices alternos exterior/interior y AABB = caja", () => {
  const [sp] = starPaths(100, 100);
  assert.equal(sp.points.length, 10);
  assertBox([sp], 100, 100);
  near(sp.points[0].x, 50); near(sp.points[0].y, 0);
  // El interior está más cerca del centro que el exterior siguiente.
  const c = { x: 50, y: 50 };
  const d = (p: Vec): number => Math.hypot(p.x - c.x, p.y - c.y);
  assert.ok(d(sp.points[1]) < d(sp.points[2]));
  assertBox(starPaths(300, 90, 8, 0.6), 300, 90);
  // innerRadius = 1 → polígono de 2n lados, sigue ajustado.
  assertBox(starPaths(80, 80, 5, 1), 80, 80);
});

test("roundCorners con r = 0 deja las esquinas vivas", () => {
  const square: Vec[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  const sp = roundCorners(square, 0);
  assert.deepEqual(sp, { closed: true, points: square.map((p) => ({ x: p.x, y: p.y })) });
});

test("roundCorners: arco de 90° con κ y radio enorme recortado a la mitad del lado", () => {
  const square: Vec[] = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
  const small = roundCorners(square, 10);
  assert.equal(small.points.length, 8);
  // Primer vértice: entra por (0, 10) y sale por (10, 0).
  near(small.points[0].x, 0, 1e-9); near(small.points[0].y, 10, 1e-9);
  near(small.points[0].out![1], -10 * KAPPA, 1e-3);
  near(small.points[1].x, 10, 1e-9); near(small.points[1].y, 0, 1e-9);
  near(small.points[1].in![0], -10 * KAPPA, 1e-3);

  const huge = roundCorners(square, 1e6);
  // Corte = mitad del lado: los arcos se tocan y los puntos se funden (un círculo de 4 puntos suaves).
  assert.equal(huge.points.length, 4);
  assert.ok(huge.points.every((p) => p.type === "smooth"));
  assertBox([huge], 100, 100);
  const b = bounds([huge]);
  near(b.w, 100);
  // El radio efectivo es 50: el punto medio del arco está a 50 del centro (±0.03 de error de la cúbica).
  const sample = huge.points[0];
  near(Math.hypot(sample.x - 50, sample.y - 50), 50, 1e-6);
});

test("roundCorners en un triángulo: corte acotado por la mitad del lado", () => {
  const tri = polygonPaths(100, 100, 3, 1000)[0];
  // Base 100 y lados de 111.8: las dos esquinas de abajo cortan 50 y se funden en el centro de la base
  // (suave); la de arriba corta 55.9 y deja un tramo recto en cada lado. 5 puntos.
  assert.equal(tri.points.length, 5);
  const mid = tri.points.find((p) => Math.abs(p.x - 50) < 1e-6 && Math.abs(p.y - 100) < 1e-6);
  assert.equal(mid?.type, "smooth");
  const b = bounds([tri]);
  assert.ok(b.w < 100 && b.h < 100 && b.w > 10);
});

test("rect: radios recortados como CSS", () => {
  assert.deepEqual(clampRectRadii(100, 50, 10), [10, 10, 10, 10]);
  // 80 + 40 en un lado de 100 → todos × 100/120; el alto de 50 con 80 + 0 → × 50/80 (gana).
  assert.deepEqual(clampRectRadii(100, 50, [80, 40, 0, 0]).map((v) => Math.round(v * 1000) / 1000), [50, 25, 0, 0]);
  const [sp] = rectPaths(100, 50, [80, 40, 0, 0]);
  assertBox([sp], 100, 50);
  const plain = rectPaths(20, 10)[0];
  assert.deepEqual(plain.points, [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 10 }]);
});

test("elipse: cuatro cúbicas suaves con κ = 0.5523", () => {
  const [sp] = ellipsePaths(200, 100);
  assert.equal(sp.points.length, 4);
  assert.ok(sp.points.every((p) => p.type === "smooth"));
  assert.deepEqual(sp.points[0].out, [100 * KAPPA, 0]);
  assertBox([sp], 200, 100);
});

test("remates por tipo: forma, relleno y tamaño proporcional al grosor", () => {
  const tip = { x: 100, y: 0 };
  const dir = { x: 1, y: 0 };
  assert.equal(arrowHead("none", tip, dir, 2), null);
  assert.equal(arrowHead(undefined, tip, dir, 2), null);
  assert.equal(arrowHead("triangle", tip, { x: 0, y: 0 }, 2), null);

  const line = arrowHead("line", tip, dir, 2)!;
  assert.equal(line.filled, false);
  assert.equal(line.paths[0].points.length, 3);
  assert.deepEqual([line.paths[0].points[1].x, line.paths[0].points[1].y], [100, 0]);
  // Brazos de 4·sw a ±30°.
  const arm = line.paths[0].points[0];
  near(Math.hypot(arm.x - 100, arm.y), 8, 1e-9);
  near(Math.abs(Math.atan2(arm.y, 100 - arm.x)), Math.PI / 6, 1e-9);

  const tri = arrowHead("triangle", tip, dir, 2)!;
  assert.equal(tri.filled, true);
  assert.equal(tri.paths[0].closed, true);
  const tb = bounds(tri.paths);
  near(tb.x + tb.w, 100); near(tb.w, 8); near(tb.h, 7);

  const circle = arrowHead("circle", tip, dir, 2)!;
  const cb = bounds(circle.paths);
  assert.equal(circle.filled, true);
  near(cb.x + cb.w, 100); near(cb.w, 6); near(cb.h, 6);

  const diamond = arrowHead("diamond", tip, dir, 2)!;
  const db = bounds(diamond.paths);
  near(db.x + db.w, 100); near(db.w, 7); near(db.h, 7);

  const bar = arrowHead("bar", tip, dir, 2)!;
  assert.equal(bar.filled, false);
  assert.deepEqual(bar.paths[0].points.map((p) => [p.x, p.y]), [[100, -4], [100, 4]]);
});

test("remate girado: sigue la dirección", () => {
  const tri = arrowHead("triangle", { x: 0, y: 0 }, { x: 0, y: 10 }, 1)!;
  const b = bounds(tri.paths);
  near(b.y, -4); near(b.y + b.h, 0); near(b.w, 3.5);
});

test("applyArrows: acorta el trazo bajo los remates rellenos y no bajo línea/barra", () => {
  const line: SubPath[] = [{ points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] }];
  const r = applyArrows(line, "circle", "triangle", 2);
  assert.equal(r.heads.length, 2);
  near(r.paths[0].points[1].x, 100 - arrowInset("triangle", 2), 0.05);
  near(r.paths[0].points[0].x, arrowInset("circle", 2), 0.05);
  // Un tramo recto acortado sigue recto: sin manejadores (sale como `L` en `pathD`, no como una `C` sobre la recta).
  assert.deepEqual(r.paths[0].points, [{ x: arrowInset("circle", 2), y: 0 }, { x: 100 - arrowInset("triangle", 2), y: 0 }]);
  assert.equal(pathD(r.paths), `M${arrowInset("circle", 2)} 0 L${100 - arrowInset("triangle", 2)} 0`);
  // En diagonal, el punto nuevo cae sobre la recta original a la distancia exacta.
  const diag = applyArrows([{ points: [{ x: 0, y: 0 }, { x: 30, y: 40 }, { x: 60, y: 0 }] }], "none", "triangle", 2).paths[0].points;
  assert.equal(diag.length, 3);
  assert.ok(!diag[1].out && !diag[2].in);
  near(Math.hypot(60 - diag[2].x, diag[2].y), arrowInset("triangle", 2), 1e-9);
  near(diag[2].x / 60 + diag[2].y / 80, 1, 1e-9);
  // La punta del final sigue en el extremo original; el inicio apunta hacia atrás.
  const tb = bounds(r.heads[1].paths);
  near(tb.x + tb.w, 100);
  const cb = bounds(r.heads[0].paths);
  near(cb.x, 0);

  const plain = applyArrows(line, "bar", "line", 2);
  assert.deepEqual(plain.paths, line);
  assert.equal(plain.heads.length, 2);

  assert.deepEqual(applyArrows(line, "none", undefined, 2), { paths: line, heads: [] });
  const closed: SubPath[] = [{ closed: true, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }] }];
  assert.deepEqual(applyArrows(closed, "triangle", "triangle", 2), { paths: closed, heads: [] });
});

test("applyArrows en una curva: la punta sigue la tangente y la curva acortada no se deforma", () => {
  const curve: SubPath[] = [{ points: [{ x: 0, y: 0, out: [50, 0] }, { x: 100, y: 100, in: [0, -50] }] }];
  const r = applyArrows(curve, "none", "triangle", 2);
  // Tangente final vertical hacia abajo: el triángulo queda encima de (100, 100).
  const b = bounds(r.heads[0].paths);
  near(b.y + b.h, 100); near(b.y, 92); near(b.w, 7);
  const end = r.paths[0].points[1];
  near(end.x, 100, 0.2); near(end.y, 96, 0.1);
  // El manejador sale de la subdivisión de la misma curva: casi vertical, hacia atrás.
  assert.ok(end.in && Math.abs(end.in[0]) < 3 && end.in[1] < -40);
});

test("vectorPaths: path con viewBox se estira; eje 0 solo se desplaza", () => {
  const paths: SubPath[] = [{ closed: true, points: [{ x: 10, y: 10, out: [5, 0] }, { x: 20, y: 10 }, { x: 20, y: 30 }] }];
  const out = vectorPaths({ type: "path", paths, viewBox: [10, 10, 10, 20] }, 100, 40);
  assert.deepEqual(out, [{ closed: true, points: [{ x: 0, y: 0, out: [50, 0] }, { x: 100, y: 0 }, { x: 100, y: 40 }] }]);

  const flat = vectorPaths({ type: "path", paths: [{ points: [{ x: 5, y: 7 }, { x: 15, y: 7 }] }], viewBox: [5, 7, 10, 0] }, 50, 0);
  assert.deepEqual(flat, [{ points: [{ x: 0, y: 0 }, { x: 50, y: 0 }] }]);

  assert.deepEqual(vectorPaths({ type: "path" }, 10, 10), []);
  assert.deepEqual(vectorPaths({ type: "rect" }, 10, 10), []);
  assertBox(vectorPaths({ type: "star", pointCount: 6 }, 40, 30), 40, 30);
  assertBox(vectorPaths({ type: "polygon" }, 40, 30), 40, 30);
});

test("shapeOutline: rect, elipse y vectores; null para lo que no es forma", () => {
  assertBox(shapeOutline({ type: "rect" }, 30, 20, 4)!, 30, 20);
  assertBox(shapeOutline({ type: "ellipse" }, 30, 20)!, 30, 20);
  assertBox(shapeOutline({ type: "polygon", pointCount: 5 }, 30, 20)!, 30, 20);
  // Con radio, el contorno se redondea dentro de la caja.
  const rounded = bounds(shapeOutline({ type: "polygon", pointCount: 5 }, 30, 20, 3)!);
  assert.ok(rounded.x >= 0 && rounded.y >= -1e-9 && rounded.x + rounded.w <= 30 && rounded.y + rounded.h <= 20 + 1e-9);
  assert.ok(rounded.y > 0.1, "la punta de arriba se redondea hacia dentro");
  assert.equal(shapeOutline({ type: "text" }, 30, 20), null);
  assert.equal(shapeOutline({ type: "frame" }, 30, 20), null);
});

test("toPathProps: rect con radios por esquina → path con viewBox de la caja, a 2 decimales", () => {
  const props = toPathProps({ type: "rect" }, 100, 60, [10, 0, 20, 0])!;
  assert.equal(props.type, "path");
  assert.deepEqual(props.viewBox, [0, 0, 100, 60]);
  assert.equal(props.fillRule, "nonzero");
  const pts = props.paths[0].points;
  // SI redondeada (2 puntos), SD viva (1), ID redondeada (2), II viva (1).
  assert.equal(pts.length, 6);
  assert.deepEqual(pts.map((p) => [p.x, p.y]), [[0, 10], [10, 0], [100, 0], [100, 40], [80, 60], [0, 60]]);
  assert.deepEqual(pts[0].out, [0, -5.52]);
  assert.deepEqual(pts[3].out, [0, 11.05]);
  for (const p of pts) {
    for (const n of [p.x, p.y, ...(p.in ?? []), ...(p.out ?? [])]) assert.equal(Math.round(n * 100) / 100, n);
  }
  assertBox(props.paths, 100, 60);

  const path = toPathProps({ type: "path", fillRule: "evenodd", paths: [{ points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }], viewBox: [0, 0, 1, 1] }, 10, 10)!;
  assert.equal(path.fillRule, "evenodd");
  assert.deepEqual(path.paths, [{ points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }]);
  assert.equal(toPathProps({ type: "image" }, 10, 10), null);
});
