import assert from "node:assert/strict";
import { test } from "node:test";
import {
  classifyTransform,
  elementGeometry,
  parseTransform,
  ROOT_FRAME,
  rigidRotation,
  solveUnrotatedSize,
} from "../../../../src/core/web/snapshot/snapshotGeometry.ts";

// Geometría del extractor v2 (spec 066 · F1-T3): `transform` computado → `rot` absoluto + caja sin girar.

/** Matriz computada como la serializa Chrome (6 cifras) para un giro de `deg` grados. */
function rotateMatrix(deg: number): string {
  const r = (deg * Math.PI) / 180;
  const f = (n: number) => Number(n.toPrecision(6));
  return `matrix(${f(Math.cos(r))}, ${f(Math.sin(r))}, ${f(-Math.sin(r))}, ${f(Math.cos(r))}, 0, 0)`;
}

/** AABB de una caja `w × h` con esquina en (x, y) girada `deg` alrededor de su centro. */
function aabbOf(x: number, y: number, w: number, h: number, deg: number) {
  const r = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(r));
  const s = Math.abs(Math.sin(r));
  const W = w * c + h * s;
  const H = w * s + h * c;
  return { x: x + w / 2 - W / 2, y: y + h / 2 - H / 2, w: W, h: H };
}

const near = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} ≠ ${b} (±${tol})`);

test("parseTransform: none, matrix, matrix3d afín y no afín, basura", () => {
  assert.deepEqual(parseTransform("none"), { kind: "none" });
  assert.deepEqual(parseTransform(""), { kind: "none" });
  const m = parseTransform("matrix(1, 0, 0, 1, 10, -5.5)");
  assert.equal(m.kind, "affine");
  assert.deepEqual(m.kind === "affine" && m.m, { a: 1, b: 0, c: 0, d: 1, e: 10, f: -5.5 });
  // matrix3d de un rotateZ(30deg) con translateZ: sigue siendo afín 2D.
  const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
  const m3 = parseTransform(`matrix3d(${c}, ${s}, 0, 0, ${-s}, ${c}, 0, 0, 0, 0, 1, 0, 4, 5, 20, 1)`);
  assert.equal(m3.kind, "affine");
  assert.equal(m3.kind === "affine" && m3.m.e, 4);
  // Perspectiva o giro en X: no afín.
  assert.equal(parseTransform("matrix3d(1, 0, 0, 0, 0, 1, 0, -0.002, 0, 0, 1, 0, 0, 0, 0, 1)").kind, "other");
  assert.equal(parseTransform("matrix3d(1, 0, 0, 0, 0, 0.5, 0.866, 0, 0, -0.866, 0.5, 0, 0, 0, 0, 1)").kind, "other");
  for (const bad of ["rotate(12deg)", "matrix(1, 0, 0, 1, 0)", "matrix(1, 0, 0, 1, 0, NaN)", "matrix(1e999, 0, 0, 1, 0, 0)", "matrix(1,0,0,1,0,0) x"]) {
    assert.equal(parseTransform(bad).kind, "other", bad);
  }
});

test("rigidRotation/classifyTransform: giro y traslación sí; escala y sesgo no", () => {
  assert.equal(classifyTransform(rotateMatrix(12)).kind, "rotate");
  near(rigidRotation({ a: 0.978148, b: 0.207912, c: -0.207912, d: 0.978148, e: 0, f: 0 }) ?? NaN, 12, 0.01, "12°");
  near(rigidRotation({ a: 0.866025, b: -0.5, c: 0.5, d: 0.866025, e: 0, f: 0 }) ?? NaN, -30, 0.01, "−30°");
  // Traslación pura: `bounds` ya la incluye, la caja es exacta.
  assert.deepEqual(classifyTransform("matrix(1, 0, 0, 1, 40, 12)"), { kind: "none" });
  assert.equal(classifyTransform("matrix(1.25, 0, 0, 1.25, 0, 0)").kind, "other");
  assert.equal(classifyTransform("matrix(1, 0, -0.249328, 1, 0, 0)").kind, "other");
  assert.deepEqual(classifyTransform("matrix(-1, 0, 0, 1, 0, 0)"), { kind: "flip", deg: 0 });
  // 180° es un giro, no un volteo.
  const r180 = classifyTransform("matrix(-1, 0, 0, -1, 0, 0)");
  assert.deepEqual(r180, { kind: "rotate", deg: 180 });
});

test("12° y −30° recuperan caja y rot (con tamaño de layout y despejando el AABB)", () => {
  for (const deg of [12, -30]) {
    const aabb = aabbOf(253, 175, 220, 122, deg);
    for (const size of [{ w: 220, h: 122 }, null]) {
      const g = elementGeometry(aabb, rotateMatrix(deg), size, ROOT_FRAME);
      assert.equal(g.transformed, false);
      near(g.rot, deg, 0.1, `rot ${deg}`);
      near(g.box.x, 253, 0.5, `x ${deg}`);
      near(g.box.y, 175, 0.5, `y ${deg}`);
      near(g.box.w, 220, 0.5, `w ${deg}`);
      near(g.box.h, 122, 0.5, `h ${deg}`);
    }
  }
  // Valores reales del fixture `transform` (Chrome 158): AABB 241×165 de una tarjeta de 220×122 girada 12°.
  const real = elementGeometry({ x: 242.75, y: 154.33, w: 240.56, h: 165.08 }, "matrix(0.978148, 0.207912, -0.207912, 0.978148, 0, 0)", { w: 220, h: 122 }, ROOT_FRAME);
  near(real.box.x, 253, 0.5, "x real");
  near(real.box.y, 175.87, 0.5, "y real");
});

test("anidado: el giro se acumula y un hijo sin transform hereda el absoluto", () => {
  const parent = elementGeometry(aabbOf(100, 100, 300, 200, 20), rotateMatrix(20), { w: 300, h: 200 }, ROOT_FRAME);
  near(parent.rot, 20, 0.01, "padre");
  // Hijo girado 15° dentro: absoluto 35°.
  const child = elementGeometry(aabbOf(150, 150, 80, 40, 35), rotateMatrix(15), { w: 80, h: 40 }, parent.frame);
  near(child.rot, 35, 0.1, "hijo");
  near(child.box.w, 80, 0.5, "w hijo");
  // Nieto sin transform (texto, sin offsetRects): sale con 35° y su caja despejada del AABB.
  const text = elementGeometry(aabbOf(160, 160, 60, 18, 35), "", null, child.frame);
  near(text.rot, 35, 0.1, "nieto");
  near(text.box.x, 160, 0.5, "x nieto");
  near(text.box.w, 60, 0.5, "w nieto");
  near(text.box.h, 18, 0.5, "h nieto");
  // Un giro que devuelve a 0 deja la caja alineada sin `rot`.
  const back = elementGeometry({ x: 10, y: 10, w: 50, h: 20 }, rotateMatrix(-20), { w: 50, h: 20 }, parent.frame);
  assert.equal(back.rot, 0);
  assert.deepEqual(back.box, { x: 10, y: 10, w: 50, h: 20 });
});

test("escala, sesgo y matrix3d no afín → transformed con el AABB; debajo no se reconstruye nada", () => {
  const aabb = { x: 813, y: 185.19, w: 275, h: 126.8 };
  for (const css of ["matrix(1.25, 0, 0, 1.25, 0, 0)", "matrix(1, 0, -0.249328, 1, 0, 0)", "matrix3d(1, 0, 0, 0, 0, 1, 0, -0.002, 0, 0, 1, 0, 0, 0, 0, 1)"]) {
    const g = elementGeometry(aabb, css, { w: 220, h: 101 }, ROOT_FRAME);
    assert.equal(g.transformed, true, css);
    assert.equal(g.rot, 0);
    assert.deepEqual(g.box, aabb);
    assert.equal(g.frame.rigid, false);
    // Hijo sin transform: AABB, sin aviso propio; hijo girado: aviso.
    const kid = elementGeometry({ x: 834, y: 204, w: 232, h: 27 }, "", { w: 186, h: 22 }, g.frame);
    assert.equal(kid.transformed, false);
    assert.deepEqual(kid.box, { x: 834, y: 204, w: 232, h: 27 });
    assert.equal(elementGeometry({ x: 0, y: 0, w: 5, h: 5 }, rotateMatrix(10), null, g.frame).transformed, true);
  }
});

test("45° sin tamaño de layout es singular: AABB y transformed; con offsetRects sí se reconstruye", () => {
  assert.equal(solveUnrotatedSize({ x: 0, y: 0, w: 100, h: 100 }, 45), null);
  const aabb = aabbOf(0, 0, 100, 40, 45);
  const g = elementGeometry(aabb, rotateMatrix(45), null, ROOT_FRAME);
  assert.equal(g.transformed, true);
  const ok = elementGeometry(aabb, rotateMatrix(45), { w: 100, h: 40 }, ROOT_FRAME);
  near(ok.rot, 45, 0.1, "rot 45");
  near(ok.box.x, 0, 0.5, "x 45");
  near(ok.box.w, 100, 0.5, "w 45");
});

test("una reflexión rígida conserva el eje invertido y el giro compuesto de los hijos", () => {
  const parent = elementGeometry({ x: 0, y: 0, w: 200, h: 80 }, "matrix(-1, 0, 0, 1, 0, 0)", null, ROOT_FRAME);
  assert.equal(parent.flipX, true);
  const child = elementGeometry(aabbOf(32, 12, 75, 26, -20), rotateMatrix(20), { w: 75, h: 26 }, parent.frame);
  assert.equal(child.flipX, true);
  near(child.rot, -20, 0.01, "giro relativo al eje invertido");
  const back = elementGeometry({ x: 10, y: 10, w: 25, h: 20 }, "matrix(-1, 0, 0, 1, 0, 0)", null, parent.frame);
  assert.equal(back.flipX, undefined);
  assert.equal(back.rot, 0);
});
