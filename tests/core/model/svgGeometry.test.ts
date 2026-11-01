import assert from "node:assert/strict";
import { test } from "node:test";
import { cubicAt, pathBounds, type Segment } from "../../../src/core/model/path.ts";
import {
  affineKind, applyAffine, applyAffinePoint, decomposeNoSkew, IDENTITY, multiplyAffine, parseLength, parseNumberList,
  parseTransform, parseViewBox, roundedRectPaths, shapeToPaths, viewBoxMatrix, type Affine,
} from "../../../src/core/model/svgGeometry.ts";
import { parseSvgXml } from "../../../src/core/model/svgXml.ts";
import type { SubPath } from "../../../src/core/model/types.ts";

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);
const nearM = (m: Affine | null, e: Affine, eps = 1e-6) => {
  assert.ok(m, "matriz nula");
  m.forEach((v, i) => near(v, e[i]!, eps));
};
const el = (xml: string) => parseSvgXml(`<svg>${xml}</svg>`).children[0]!;

test("parseTransform: cada función y cadenas con espacios y comas", () => {
  nearM(parseTransform(undefined), IDENTITY);
  nearM(parseTransform("  "), IDENTITY);
  nearM(parseTransform("matrix(1 2 3 4 5 6)"), [1, 2, 3, 4, 5, 6]);
  nearM(parseTransform("translate(10)"), [1, 0, 0, 1, 10, 0]);
  nearM(parseTransform("translate(10,-5)"), [1, 0, 0, 1, 10, -5]);
  nearM(parseTransform("scale(2)"), [2, 0, 0, 2, 0, 0]);
  nearM(parseTransform("scale(2 3)"), [2, 0, 0, 3, 0, 0]);
  nearM(parseTransform("rotate(90)"), [0, 1, -1, 0, 0, 0]);
  nearM(parseTransform("skewX(45)"), [1, 0, 1, 1, 0, 0]);
  nearM(parseTransform("skewY(45)"), [1, 1, 0, 1, 0, 0]);
  // rotate con centro = translate(c) rotate translate(−c): el centro queda fijo.
  const r = parseTransform("rotate(90 50 50)")!;
  const c = applyAffinePoint(r, 50, 50);
  near(c.x, 50);
  near(c.y, 50);
  const p = applyAffinePoint(r, 100, 50);
  near(p.x, 50);
  near(p.y, 100);
  // Encadenado: se aplica de derecha a izquierda.
  const chain = parseTransform("translate(10 0), scale(2)")!;
  const q = applyAffinePoint(chain, 1, 1);
  assert.deepEqual([q.x, q.y], [12, 2]);
  nearM(parseTransform("rotate(30 50 50) scale(2)"), multiplyAffine(parseTransform("rotate(30 50 50)")!, [2, 0, 0, 2, 0, 0]));
});

test("parseTransform: inválido → null", () => {
  for (const bad of ["foo(1)", "translate(1 2 3)", "matrix(1 2 3)", "rotate(1 2)", "scale()", "translate(1", "translate 1", "scale(a)", "translate(1e400)"]) {
    assert.equal(parseTransform(bad), null, bad);
  }
});

test("applyAffine transforma puntos y manejadores (estos con la parte lineal): exacto para cúbicas", () => {
  const sub: SubPath = { points: [{ x: 0, y: 0, out: [10, 0] }, { x: 20, y: 20, in: [0, -10] }] };
  const m = parseTransform("translate(5 5) rotate(30) skewX(10) scale(2 1)")!;
  const [out] = applyAffine([sub], m);
  const seg = (s: SubPath): Segment => {
    const [a, b] = s.points as [SubPath["points"][0], SubPath["points"][0]];
    return {
      sub: 0, index: 0,
      p0: { x: a.x, y: a.y }, c1: { x: a.x + (a.out?.[0] ?? 0), y: a.y + (a.out?.[1] ?? 0) },
      c2: { x: b.x + (b.in?.[0] ?? 0), y: b.y + (b.in?.[1] ?? 0) }, p1: { x: b.x, y: b.y },
    } as Segment;
  };
  for (const t of [0, 0.25, 0.5, 0.9]) {
    const before = cubicAt(seg(sub), t);
    const expected = applyAffinePoint(m, before.x, before.y);
    const after = cubicAt(seg(out!), t);
    near(after.x, expected.x);
    near(after.y, expected.y);
  }
  // La traslación no toca los manejadores.
  const [moved] = applyAffine([sub], [1, 0, 0, 1, 100, 100]);
  assert.deepEqual(moved!.points[0], { x: 100, y: 100, out: [10, 0] });
});

test("affineKind y decomposeNoSkew", () => {
  assert.equal(affineKind(IDENTITY), "translate-scale");
  assert.equal(affineKind([2, 0, 0, 3, 5, 5]), "translate-scale");
  assert.equal(affineKind([-1, 0, 0, 1, 0, 0]), "general", "volteo");
  assert.equal(affineKind(parseTransform("rotate(30) scale(2)")!), "rotate-uniform");
  assert.equal(affineKind(parseTransform("rotate(180)")!), "rotate-uniform");
  assert.equal(affineKind(parseTransform("rotate(30) scale(2 1)")!), "general");
  assert.equal(affineKind(parseTransform("skewX(10)")!), "general");
  const d = decomposeNoSkew(parseTransform("rotate(30) scale(2 3)")!)!;
  near(d.sx, 2);
  near(d.sy, 3);
  near(d.rotation, 30);
  assert.equal(d.flipY, false);
  assert.equal(decomposeNoSkew(parseTransform("scale(1 -1)")!)!.flipY, true);
  assert.equal(decomposeNoSkew(parseTransform("skewX(20)")!), null);
  assert.equal(decomposeNoSkew([0, 0, 0, 0, 0, 0]), null);
});

test("viewBoxMatrix: meet (por defecto), slice, none y alineaciones", () => {
  const vb = [0, 0, 100, 50] as const;
  nearM(viewBoxMatrix(vb, 200, 200), [2, 0, 0, 2, 0, 50]); // xMidYMid meet
  nearM(viewBoxMatrix(vb, 200, 200, "xMinYMin meet"), [2, 0, 0, 2, 0, 0]);
  nearM(viewBoxMatrix(vb, 200, 200, "xMaxYMax"), [2, 0, 0, 2, 0, 100]);
  nearM(viewBoxMatrix(vb, 200, 200, "xMidYMid slice"), [4, 0, 0, 4, -100, 0]);
  nearM(viewBoxMatrix(vb, 200, 200, "xMinYMid slice"), [4, 0, 0, 4, 0, 0]);
  nearM(viewBoxMatrix(vb, 200, 200, "none"), [2, 0, 0, 4, 0, 0]);
  nearM(viewBoxMatrix([10, 20, 100, 100], 100, 100), [1, 0, 0, 1, -10, -20]);
  nearM(viewBoxMatrix(vb, 200, 200, "basura"), [2, 0, 0, 2, 0, 50]);
});

test("parseLength, parseViewBox y parseNumberList", () => {
  assert.equal(parseLength("12"), 12);
  assert.equal(parseLength(" 12.5px "), 12.5);
  assert.equal(parseLength("-3"), -3);
  assert.equal(parseLength("1e2"), 100);
  assert.equal(parseLength("50%"), null);
  assert.equal(parseLength("2em"), null);
  assert.equal(parseLength("10mm"), null);
  assert.equal(parseLength(""), null);
  assert.equal(parseLength(undefined), null);
  assert.deepEqual(parseViewBox("0 0 24 24"), [0, 0, 24, 24]);
  assert.deepEqual(parseViewBox("0,0,24,24"), [0, 0, 24, 24]);
  assert.equal(parseViewBox("0 0 0 24"), null);
  assert.equal(parseViewBox("0 0 24"), null);
  assert.deepEqual(parseNumberList("1-2.5.5 3e1,4"), [1, -2.5, 0.5, 30, 4]);
  assert.equal(parseNumberList("1 a 2"), null);
});

test("shapeToPaths: rect, rect con rx/ry, circle, ellipse, line, polyline y polygon", () => {
  const rect = shapeToPaths(el(`<rect x="10" y="20" width="30" height="40"/>`))!;
  assert.deepEqual(rect, [{ closed: true, points: [{ x: 10, y: 20 }, { x: 40, y: 20 }, { x: 40, y: 60 }, { x: 10, y: 60 }] }]);
  const rounded = shapeToPaths(el(`<rect width="40" height="20" rx="5"/>`))!;
  assert.equal(rounded[0]!.points.length, 8);
  assert.deepEqual(pathBounds(rounded), { x: 0, y: 0, w: 40, h: 20 });
  // ry ausente toma rx; los dos se recortan a la mitad del lado: sin tramos rectos queda una elipse de 4 puntos.
  const pill = shapeToPaths(el(`<rect width="40" height="20" rx="100"/>`))!;
  assert.equal(pill[0]!.points.length, 4);
  assert.ok(pill[0]!.points.every((p) => p.type === "smooth"));
  const capsule = shapeToPaths(el(`<rect width="40" height="20" rx="10"/>`))!;
  assert.equal(capsule[0]!.points.length, 6, "píldora: los lados cortos sin tramo recto");
  const b = pathBounds(pill)!;
  near(b.w, 40);
  near(b.h, 20);
  const circle = shapeToPaths(el(`<circle cx="50" cy="50" r="10"/>`))!;
  assert.deepEqual(pathBounds(circle), { x: 40, y: 40, w: 20, h: 20 });
  const ellipse = shapeToPaths(el(`<ellipse cx="0" cy="0" rx="20" ry="5"/>`))!;
  assert.deepEqual(pathBounds(ellipse), { x: -20, y: -5, w: 40, h: 10 });
  assert.deepEqual(shapeToPaths(el(`<line x1="1" y1="2" x2="3" y2="4"/>`)), [{ points: [{ x: 1, y: 2 }, { x: 3, y: 4 }] }]);
  assert.deepEqual(shapeToPaths(el(`<polyline points="0,0 10,0 10,10 5"/>`)), [{ points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] }]);
  assert.equal(shapeToPaths(el(`<polygon points="0,0 10,0 5,10"/>`))![0]!.closed, true);
  // Nada que dibujar.
  for (const none of [`<rect width="0" height="10"/>`, `<rect width="10"/>`, `<rect width="50%" height="10"/>`, `<circle r="0"/>`, `<ellipse rx="1"/>`, `<polyline points="1 1"/>`, `<polygon points="a"/>`, `<path d="M0 0"/>`]) {
    assert.equal(shapeToPaths(el(none)), null, none);
  }
});

test("roundedRectPaths: esquinas elípticas tocan los lados en rx y ry", () => {
  const [sub] = roundedRectPaths(0, 0, 100, 50, 20, 10);
  const pts = sub!.points;
  assert.deepEqual([pts[0]!.x, pts[0]!.y], [20, 0]);
  assert.deepEqual([pts[2]!.x, pts[2]!.y], [100, 10]);
  assert.deepEqual(pts[0]!.in, [-0.5523 * 20, 0]);
});
