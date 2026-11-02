import assert from "node:assert/strict";
import { test } from "node:test";
import { figAabb, figPlacement, isRigid, parentMatrix, toAffine } from "../../../src/core/figma/figTransform.ts";
import { figToDocument } from "../../../src/core/figma/figConvert.ts";
import { toFigMessage, type FigMatrix, type KiwiValue } from "../../../src/core/figma/figTypes.ts";
import { nodeMatrix } from "../../../src/core/model/transform.ts";
import type { JavNode } from "../../../src/core/model/types.ts";

const rad = (deg: number) => (deg * Math.PI) / 180;
/** Figma: giro horario en pantalla `deg` (y hacia abajo), con volteo horizontal local opcional, y traslación. */
function matrix(deg: number, tx: number, ty: number, flipX = false, flipY = false): FigMatrix {
  const c = Math.cos(rad(deg)), s = Math.sin(rad(deg));
  const fx = flipX ? -1 : 1, fy = flipY ? -1 : 1;
  // R·S: columnas (c, s)·fx y (−s, c)·fy.
  return { m00: c * fx, m10: s * fx, m01: -s * fy, m11: c * fy, m02: tx, m12: ty };
}

/** Comprueba que la caja de Jav pinta lo mismo que la matriz de Figma: centro ±0,01 y parte lineal igual. */
function assertSame(m: FigMatrix, w: number, h: number, bx = 0, by = 0) {
  const p = figPlacement(m, w, h, bx, by);
  assert.equal(p.rigid, true);
  const cx = m.m00 * (bx + w / 2) + m.m01 * (by + h / 2) + m.m02;
  const cy = m.m10 * (bx + w / 2) + m.m11 * (by + h / 2) + m.m12;
  assert.ok(Math.abs(p.x + w / 2 - cx) <= 0.01, `centro x ${p.x + w / 2} ≠ ${cx}`);
  assert.ok(Math.abs(p.y + h / 2 - cy) <= 0.01, `centro y ${p.y + h / 2} ≠ ${cy}`);
  const [a, b, c, d] = nodeMatrix({ rotation: p.rotation, flipX: p.flipX });
  for (const [got, want] of [[a, m.m00], [b, m.m10], [c, m.m01], [d, m.m11]] as const) {
    assert.ok(Math.abs(got - want) < 1e-3, `matriz ${[a, b, c, d]} ≠ ${toAffine(m).slice(0, 4)}`);
  }
  return p;
}

test("0°: solo traslación, sin rotation ni flip", () => {
  const p = assertSame(matrix(0, 10, 20), 100, 50);
  assert.deepEqual(p, { x: 10, y: 20, rigid: true });
});

test("90° y 30°: centro conservado y rotation horaria", () => {
  const p90 = assertSame(matrix(90, 100, 0), 100, 50);
  assert.equal(p90.rotation, 90);
  // La esquina local (0,0) va a (100, 0); el centro (50, 25) a (75, 50).
  assert.deepEqual({ x: p90.x, y: p90.y }, { x: 25, y: 25 });
  const p30 = assertSame(matrix(30, 40, 60), 80, 30);
  assert.equal(p30.rotation, 30);
  assert.equal(assertSame(matrix(-45, 0, 0), 10, 10).rotation, -45);
  assert.equal(assertSame(matrix(180, 0, 0), 10, 10).rotation, 180);
});

test("volteos: flipX con determinante negativo; flipY = flipX + 180°", () => {
  const px = assertSame(matrix(0, 50, 0, true), 50, 20);
  assert.equal(px.flipX, true);
  assert.equal(px.rotation, undefined);
  const py = assertSame(matrix(0, 0, 20, false, true), 50, 20);
  assert.equal(py.flipX, true);
  assert.equal(py.rotation, 180);
  const both = assertSame(matrix(30, 5, 5, true), 40, 40);
  assert.equal(both.flipX, true);
  assertSame(matrix(120, 7, -3, false, true), 33, 12);
});

test("caja local desplazada (trazados y líneas) conserva su centro", () => {
  assertSame(matrix(30, 10, 10), 20, 1, 0, -0.5);
  assertSame(matrix(-60, 0, 0, true), 15, 8, 3, 4);
});

test("escala o sesgo: rigid false, centro conservado y sin giro", () => {
  const m: FigMatrix = { m00: 2, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };
  assert.equal(isRigid(m), false);
  const p = figPlacement(m, 10, 10);
  assert.deepEqual(p, { x: 5, y: 0, rigid: false });
  assert.equal(isRigid({ m00: 1, m01: 0.5, m02: 0, m10: 0, m11: 1, m12: 0 }), false);
  assert.equal(isRigid(matrix(33, 0, 0)), true);
});

test("parentMatrix: sin transform = identidad; figAabb de una caja girada", () => {
  assert.deepEqual(parentMatrix({}), { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 });
  const b = figAabb(matrix(90, 10, 0), 10, 4);
  assert.ok(Math.abs(b.x - 6) < 1e-9 && Math.abs(b.y) < 1e-9 && Math.abs(b.w - 4) < 1e-9 && Math.abs(b.h - 10) < 1e-9);
});

// --- Dentro de grupos y frames: la matriz es relativa al padre directo -----------------------------

const g = (localID: number) => ({ sessionID: 1, localID });
const fm = (m: FigMatrix): KiwiValue => ({ ...m });
function doc(nodes: KiwiValue[]) {
  const base: KiwiValue[] = [
    { guid: g(0), type: "DOCUMENT" },
    { guid: g(1), type: "CANVAS", name: "P", parentIndex: { guid: g(0), position: "a" } },
  ];
  return figToDocument(toFigMessage({ nodeChanges: [...base, ...nodes] }), { name: "t", images: { get: () => null }, now: "2026-11-01T00:00:00.000Z" }).doc;
}

test("dentro de un frame: hijo girado relativo al frame", () => {
  const d = doc([
    { guid: g(2), type: "FRAME", parentIndex: { guid: g(1), position: "a" }, size: { x: 200, y: 200 }, transform: fm(matrix(0, 100, 100)) },
    { guid: g(3), type: "RECTANGLE", parentIndex: { guid: g(2), position: "a" }, size: { x: 40, y: 20 }, transform: fm(matrix(90, 60, 10)) },
  ]);
  const frame = d.pages[0]!.children[0]!;
  assert.deepEqual({ x: frame.x, y: frame.y }, { x: 100, y: 100 });
  const rect = frame.children![0]!;
  assert.equal(rect.rotation, 90);
  // Centro local (20, 10) → (60 − 10, 10 + 20) = (50, 30) en el frame.
  assert.equal((rect.x as number) + 20, 50);
  assert.equal((rect.y as number) + 10, 30);
});

test("dentro de un grupo girado: el grupo lleva la rotación y los hijos quedan relativos", () => {
  const d = doc([
    { guid: g(2), type: "GROUP", parentIndex: { guid: g(1), position: "a" }, size: { x: 50, y: 50 }, transform: fm(matrix(30, 10, 10)) },
    { guid: g(3), type: "RECTANGLE", parentIndex: { guid: g(2), position: "a" }, size: { x: 50, y: 50 }, transform: fm(matrix(0, 0, 0)) },
  ]);
  const group = d.pages[0]!.children[0]! as JavNode;
  assert.equal(group.type, "group");
  assert.equal(group.rotation, 30);
  assert.deepEqual({ x: group.children![0]!.x, y: group.children![0]!.y }, { x: 0, y: 0 });
  const p = figPlacement(matrix(30, 10, 10), 50, 50);
  assert.deepEqual({ x: group.x, y: group.y }, { x: p.x, y: p.y });
});
