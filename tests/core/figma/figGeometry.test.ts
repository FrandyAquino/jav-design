import assert from "node:assert/strict";
import { test } from "node:test";
import { type BlobPaths, commandsToPaths, type FigGeometryPart, geometryParts, geometryPath, TOO_COMPLEX, toPathGeometry } from "../../../src/core/figma/figGeometry.ts";
import { toFigNode, type KiwiValue, type WarningKey } from "../../../src/core/figma/figTypes.ts";
import { cubicAt, segmentsOf } from "../../../src/core/model/path.ts";
import { MAX_PATH_POINTS, MAX_SUBPATHS } from "../../../src/core/model/vector.ts";

/** Codifica órdenes como Figma: un byte de orden + float32 LE por argumento. */
function blob(...cmds: [number, ...number[]][]): Uint8Array {
  const size = cmds.reduce((n, c) => n + 1 + (c.length - 1) * 4, 0);
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  let i = 0;
  for (const [cmd, ...args] of cmds) {
    out[i++] = cmd;
    for (const a of args) {
      view.setFloat32(i, a, true);
      i += 4;
    }
  }
  return out;
}

const M = (x: number, y: number): [number, ...number[]] => [1, x, y];
const L = (x: number, y: number): [number, ...number[]] => [2, x, y];
const Q = (x1: number, y1: number, x: number, y: number): [number, ...number[]] => [3, x1, y1, x, y];
const C = (x1: number, y1: number, x2: number, y2: number, x: number, y: number): [number, ...number[]] => [4, x1, y1, x2, y2, x, y];
const Z: [number, ...number[]] = [0];

test("mover, línea y cerrar: un subtrayecto cerrado", () => {
  assert.deepEqual(commandsToPaths(blob(M(0, 0), L(10, 0), L(10, 10), Z)), [
    { points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], closed: true },
  ]);
});

test("abierto, varios subtrayectos y blob vacío", () => {
  assert.deepEqual(commandsToPaths(blob(M(0, 0), L(5, 5), M(1, 1), L(2, 2), L(3, 1))), [
    { points: [{ x: 0, y: 0 }, { x: 5, y: 5 }] },
    { points: [{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 1 }] },
  ]);
  assert.deepEqual(commandsToPaths(new Uint8Array(0)), []);
  // Un «mover» suelto no deja subtrayecto (necesita ≥ 2 puntos).
  assert.deepEqual(commandsToPaths(blob(M(3, 3))), []);
});

test("cúbica: manejadores relativos a sus puntos", () => {
  assert.deepEqual(commandsToPaths(blob(M(0, 0), C(0, 10, 20, 10, 20, 0))), [
    { points: [{ x: 0, y: 0, out: [0, 10] }, { x: 20, y: 0, in: [0, 10] }] },
  ]);
});

test("cuadrática → cúbica exacta (mismos puntos de la curva)", () => {
  const [sub] = commandsToPaths(blob(M(0, 0), Q(10, 20, 20, 0)))!;
  assert.deepEqual(sub!.points[0]!.out!.map((v) => Math.round(v * 1e4) / 1e4), [6.6667, 13.3333]);
  const seg = segmentsOf(sub!, 0)[0]!;
  for (const t of [0.25, 0.5, 0.75]) {
    const q = { x: 2 * (1 - t) * t * 10 + t * t * 20, y: 2 * (1 - t) * t * 20 };
    const p = cubicAt(seg, t);
    assert.ok(Math.abs(p.x - q.x) < 1e-4 && Math.abs(p.y - q.y) < 1e-4, `t=${t}`);
  }
});

test("cerrar con el último punto igual al primero: se funden y se conserva el manejador de entrada", () => {
  const [sub] = commandsToPaths(blob(M(0, 0), L(10, 0), C(10, 5, 5, 10, 0, 0), Z))!;
  assert.equal(sub!.points.length, 2);
  assert.equal(sub!.closed, true);
  assert.deepEqual(sub!.points[0], { x: 0, y: 0, in: [5, 10] });
});

test("dibujar tras cerrar sin «mover» empieza en el inicio del subtrayecto cerrado", () => {
  assert.deepEqual(commandsToPaths(blob(M(1, 1), L(4, 1), L(4, 4), Z, L(0, 9))), [
    { points: [{ x: 1, y: 1 }, { x: 4, y: 1 }, { x: 4, y: 4 }], closed: true },
    { points: [{ x: 1, y: 1 }, { x: 0, y: 9 }] },
  ]);
});

test("ilegible → null: orden desconocida, datos cortos, NaN/∞ y dibujar sin «mover»", () => {
  assert.equal(commandsToPaths(blob(M(0, 0), [9, 1, 1])), null);
  assert.equal(commandsToPaths(blob(M(0, 0), L(1, 1)).slice(0, -1)), null);
  assert.equal(commandsToPaths(new Uint8Array([2])), null);
  assert.equal(commandsToPaths(blob(M(0, 0), L(NaN, 1))), null);
  assert.equal(commandsToPaths(blob(M(0, 0), L(Infinity, 1))), null);
  assert.equal(commandsToPaths(blob(L(1, 1))), null);
});

test("lee bien un blob que es una vista con offset dentro de otro buffer", () => {
  const b = blob(M(0, 0), L(3, 4));
  const big = new Uint8Array(b.length + 3);
  big.set(b, 3);
  assert.deepEqual(commandsToPaths(big.subarray(3)), [{ points: [{ x: 0, y: 0 }, { x: 3, y: 4 }] }]);
});

const node = (props: Record<string, KiwiValue>) => toFigNode({ guid: { sessionID: 1, localID: 1 }, type: "VECTOR", ...props })!;

test("geometryPath: caja, desplazado al origen, viewBox y regla de relleno", () => {
  const blobs = [blob(M(10, 20), L(30, 20), L(30, 60), Z), blob(M(12, 22), L(14, 22), L(14, 24), Z)];
  const g = geometryPath(node({ fillGeometry: [{ windingRule: "ODD", commandsBlob: 0 }, { windingRule: "ODD", commandsBlob: 1 }] }), blobs, "fill")!;
  assert.equal(g.fillRule, "evenodd");
  assert.deepEqual(g.bounds, { x: 10, y: 20, w: 20, h: 40 });
  assert.deepEqual(g.viewBox, [0, 0, 20, 40]);
  assert.equal(g.paths.length, 2);
  assert.deepEqual(g.paths[0]!.points[0], { x: 0, y: 0 });
  assert.deepEqual(g.paths[1]!.points[2], { x: 4, y: 4 });
});

test("geometryPath: NONZERO por defecto, trazo de stroke y línea horizontal con alto 1", () => {
  const blobs = [blob(M(0, 5), L(50, 5))];
  const g = geometryPath(node({ strokeGeometry: [{ windingRule: "NONZERO", commandsBlob: 0 }] }), blobs, "stroke")!;
  assert.equal(g.fillRule, "nonzero");
  assert.deepEqual(g.bounds, { x: 0, y: 4.5, w: 50, h: 1 });
  assert.deepEqual(g.paths[0]!.points, [{ x: 0, y: 0.5 }, { x: 50, y: 0.5 }]);
  assert.equal(geometryPath(node({}), blobs, "fill"), null);
});

test("geometryPath: blob ilegible o índice fuera → null con aviso unreadable", () => {
  const keys: WarningKey[] = [];
  const warn = (k: WarningKey) => keys.push(k);
  assert.equal(geometryPath(node({ fillGeometry: [{ commandsBlob: 3 }] }), [], "fill", warn), null);
  assert.equal(geometryPath(node({ fillGeometry: [{ commandsBlob: 0 }] }), [new Uint8Array([7])], "fill", warn), null);
  assert.deepEqual(keys, ["unreadable", "unreadable"]);
});

test("geometryPath: reglas distintas → null (T3 hace un grupo con geometryParts)", () => {
  const blobs = [blob(M(0, 0), L(1, 0), L(1, 1), Z), blob(M(2, 2), L(3, 2), L(3, 3), Z)];
  const n = node({ fillGeometry: [{ windingRule: "ODD", commandsBlob: 0 }, { windingRule: "NONZERO", commandsBlob: 1 }] });
  assert.equal(geometryPath(n, blobs, "fill"), null);
  const parts = geometryParts(n, blobs, "fill") as FigGeometryPart[];
  assert.deepEqual(parts.map((p) => p.fillRule), ["evenodd", "nonzero"]);
  assert.deepEqual(toPathGeometry(parts[1]!.paths, parts[1]!.fillRule)!.bounds, { x: 2, y: 2, w: 1, h: 1 });
});

test("toPathGeometry: redondeo a 2 decimales y topes de puntos, subtrayectos y coordenadas", () => {
  const keys: WarningKey[] = [];
  const warn = (k: WarningKey) => keys.push(k);
  const g = toPathGeometry([{ points: [{ x: 0.123, y: 0 }, { x: 10.456, y: 3.333, in: [0.001, 0.002] }] }], "nonzero", warn)!;
  assert.deepEqual(g.paths[0]!.points, [{ x: 0, y: 0 }, { x: 10.33, y: 3.33 }]);

  const pts = (n: number) => Array.from({ length: n }, (_, i) => ({ x: i, y: i % 2 }));
  assert.ok(toPathGeometry([{ points: pts(MAX_PATH_POINTS) }], "nonzero", warn));
  assert.equal(toPathGeometry([{ points: pts(MAX_PATH_POINTS + 1) }], "nonzero", warn), null);
  const subs = (n: number) => Array.from({ length: n }, (_, i) => ({ points: [{ x: i, y: 0 }, { x: i, y: 1 }] }));
  assert.ok(toPathGeometry(subs(MAX_SUBPATHS), "nonzero", warn));
  assert.equal(toPathGeometry(subs(MAX_SUBPATHS + 1), "nonzero", warn), null);
  assert.equal(toPathGeometry([{ points: [{ x: 0, y: 0 }, { x: 200_000, y: 1 }] }], "nonzero", warn), null);
  assert.deepEqual(keys, ["pathTooComplex", "pathTooComplex", "pathTooComplex"]);
  assert.equal(toPathGeometry([], "nonzero"), null);
});

test("geometryParts: un blob por encima de los topes se corta (TOO_COMPLEX) y geometryPath avisa pathTooComplex", () => {
  const pts: [number, ...number[]][] = [M(0, 0)];
  for (let i = 0; i < MAX_PATH_POINTS + MAX_SUBPATHS + 5; i++) pts.push(L(i % 100, i % 7));
  const big = blob(...pts);
  const n = node({ fillGeometry: [{ commandsBlob: 0 }] });
  assert.equal(geometryParts(n, [big], "fill"), TOO_COMPLEX);
  const keys: string[] = [];
  assert.equal(geometryPath(n, [big], "fill", (k) => keys.push(k)), null);
  assert.deepEqual(keys, ["pathTooComplex"]);
});

test("geometryParts: con caché cada blob se lee una vez por índice (también los ilegibles)", () => {
  const cache: BlobPaths = new Map();
  const blobs = [blob(M(0, 0), L(1, 0), L(1, 1), Z), new Uint8Array([7])];
  const a = geometryParts(node({ fillGeometry: [{ commandsBlob: 0 }] }), blobs, "fill", cache) as FigGeometryPart[];
  const b = geometryParts(node({ fillGeometry: [{ commandsBlob: 0 }] }), blobs, "fill", cache) as FigGeometryPart[];
  assert.equal(a[0]!.paths, b[0]!.paths);
  assert.equal(geometryParts(node({ fillGeometry: [{ commandsBlob: 1 }] }), blobs, "fill", cache), null);
  assert.deepEqual([...cache.keys()].sort(), [0, 1]);
});
