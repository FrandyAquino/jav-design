import assert from "node:assert/strict";
import { test } from "node:test";
import { cubicAt, pathBounds, segmentsOf, type Vec } from "../../../src/core/model/path.ts";
import { apply, nodeMatrix } from "../../../src/core/model/transform.ts";
import type { NodeProps, PathPoint, SubPath } from "../../../src/core/model/types.ts";
import {
  addSubpath,
  appendPoint,
  closeSubpath,
  cutSegment,
  deletePoints,
  insertPoint,
  movePoints,
  moveHandle,
  rebasePath,
  toggleSmooth,
} from "../../../src/core/operations/pathEdit.ts";

const open = (...points: PathPoint[]): SubPath => ({ points });
const closed = (...points: PathPoint[]): SubPath => ({ points, closed: true });
const square = (): SubPath[] => [closed({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 })];
/** Curva en S: dos puntos con manejadores. */
const curve = (): SubPath[] => [open({ x: 0, y: 0, out: [30, -40] }, { x: 100, y: 0, in: [-30, 40] })];

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b} (±${eps})`);
const nearVec = (a: Vec, b: Vec, eps = 1e-6) => {
  near(a.x, b.x, eps);
  near(a.y, b.y, eps);
};

test("movePoints mueve los puntos con sus manejadores, una vez por referencia y sin mutar", () => {
  const src = curve();
  const out = movePoints(src, [{ sub: 0, point: 0 }, { sub: 0, point: 0 }, { sub: 3, point: 0 }], 5, -2);
  assert.deepEqual(out[0]!.points[0], { x: 5, y: -2, out: [30, -40] });
  assert.deepEqual(out[0]!.points[1], src[0]!.points[1]);
  assert.deepEqual(src[0]!.points[0], { x: 0, y: 0, out: [30, -40] });
  // Las tuplas no se comparten con la entrada.
  out[0]!.points[0]!.out![0] = 99;
  assert.equal(src[0]!.points[0]!.out![0], 30);
});

test("moveHandle: suave mantiene colineal y la longitud del opuesto; ⌥ lo rompe; esquina solo mueve uno", () => {
  const smooth: SubPath[] = [open({ x: 0, y: 0 }, { x: 50, y: 50, in: [-10, 0], out: [20, 0], type: "smooth" }, { x: 100, y: 0 })];
  const ref = { sub: 0, point: 1 };
  const out = moveHandle(smooth, ref, "out", { x: 50, y: 80 }, false);
  const p = out[0]!.points[1]!;
  assert.deepEqual(p.out, [0, 30]);
  nearVec({ x: p.in![0], y: p.in![1] }, { x: 0, y: -10 });
  assert.equal(p.type, "smooth");

  const broken = moveHandle(smooth, ref, "out", { x: 50, y: 80 }, true).at(0)!.points[1]!;
  assert.deepEqual(broken.in, [-10, 0]);
  assert.deepEqual(broken.out, [0, 30]);
  assert.equal(broken.type, undefined);

  const corner = moveHandle(curve(), { sub: 0, point: 1 }, "in", { x: 90, y: 10 }, false)[0]!.points[1]!;
  assert.deepEqual(corner.in, [-10, 10]);
  // Llevar el manejador encima del punto lo quita.
  assert.equal(moveHandle(curve(), { sub: 0, point: 0 }, "out", { x: 0, y: 0 }, false)[0]!.points[0]!.out, undefined);
});

test("toggleSmooth: esquina → suave tangente a los vecinos (1/3 de cada distancia) y vuelta a esquina", () => {
  const paths: SubPath[] = [open({ x: 0, y: 0 }, { x: 30, y: 30 }, { x: 90, y: 0 })];
  const smooth = toggleSmooth(paths, { sub: 0, point: 1 })[0]!.points[1]!;
  assert.equal(smooth.type, "smooth");
  // Dirección (0,0) → (90,0): horizontal.
  near(smooth.in![1], 0);
  near(smooth.out![1], 0);
  near(smooth.in![0], -Math.hypot(30, 30) / 3);
  near(smooth.out![0], Math.hypot(60, 30) / 3);
  const back = toggleSmooth([open(paths[0]!.points[0]!, smooth, paths[0]!.points[2]!)], { sub: 0, point: 1 })[0]!.points[1]!;
  assert.deepEqual(back, { x: 30, y: 30 });
  // Extremo de un abierto: solo el manejador que mira a su vecino.
  const end = toggleSmooth(paths, { sub: 0, point: 0 })[0]!.points[0]!;
  assert.equal(end.in, undefined);
  nearVec({ x: end.out![0], y: end.out![1] }, { x: 10, y: 10 });
  // En un cerrado los vecinos dan la vuelta.
  const corner = toggleSmooth(square(), { sub: 0, point: 0 })[0]!.points[0]!;
  assert.ok(corner.in && corner.out);
});

test("insertPoint parte una curva sin cambiar la forma; el punto nuevo es suave", () => {
  const src = curve();
  const out = insertPoint(src, 0, 0, 0.4);
  assert.equal(out[0]!.points.length, 3);
  const mid = out[0]!.points[1]!;
  assert.equal(mid.type, "smooth");
  nearVec(mid, cubicAt(segmentsOf(src[0]!, 0)[0]!, 0.4));
  // La forma vieja, muestreada por tramos, coincide con las dos mitades nuevas.
  const segs = segmentsOf(out[0]!, 0);
  const old = segmentsOf(src[0]!, 0)[0]!;
  for (const t of [0.1, 0.2, 0.3]) nearVec(cubicAt(segs[0]!, t / 0.4), cubicAt(old, t));
  for (const t of [0.5, 0.7, 0.9]) nearVec(cubicAt(segs[1]!, (t - 0.4) / 0.6), cubicAt(old, t));
});

test("insertPoint en una recta y en el tramo de cierre: punto esquina sin manejadores", () => {
  const out = insertPoint(square(), 0, 3, 0.25);
  assert.equal(out[0]!.points.length, 5);
  assert.deepEqual(out[0]!.points[4], { x: 0, y: 75 });
  assert.equal(out[0]!.closed, true);
  // t en los extremos o segmento inexistente: sin cambios.
  assert.deepEqual(insertPoint(square(), 0, 0, 0), square());
  assert.deepEqual(insertPoint(curve(), 0, 1, 0.5), curve());
});

test("cutSegment: cerrado → abierto empezando tras el corte; abierto → dos (sin los de un punto)", () => {
  const opened = cutSegment(square(), 0, 1);
  assert.deepEqual(opened, [open({ x: 100, y: 100 }, { x: 0, y: 100 }, { x: 0, y: 0 }, { x: 100, y: 0 })]);
  // El tramo de cierre: queda abierto en el mismo orden.
  assert.deepEqual(cutSegment(square(), 0, 3)[0]!.points[0], { x: 0, y: 0 });
  const line: SubPath[] = [open({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }, { x: 30, y: 0 })];
  assert.deepEqual(cutSegment(line, 0, 1), [open({ x: 0, y: 0 }, { x: 10, y: 0 }), open({ x: 20, y: 0 }, { x: 30, y: 0 })]);
  assert.deepEqual(cutSegment(line, 0, 0), [open({ x: 10, y: 0 }, { x: 20, y: 0 }, { x: 30, y: 0 })]);
  // Los manejadores del tramo cortado se quitan; el resto se conserva.
  const cut = cutSegment([open({ x: 0, y: 0, out: [5, 5] }, { x: 50, y: 0, in: [-5, 5], out: [5, 5] }, { x: 100, y: 0, in: [-5, 5] })], 0, 0);
  assert.deepEqual(cut, [open({ x: 50, y: 0, out: [5, 5] }, { x: 100, y: 0, in: [-5, 5] })]);
});

test("deletePoints une los vecinos con sus manejadores y descarta lo que queda vacío", () => {
  const paths: SubPath[] = [open({ x: 0, y: 0, out: [5, 0] }, { x: 50, y: 50 }, { x: 100, y: 0, in: [-5, 0] }), open({ x: 0, y: 200 }, { x: 10, y: 200 })];
  const out = deletePoints(paths, [{ sub: 0, point: 1 }, { sub: 1, point: 0 }]);
  assert.deepEqual(out, [open({ x: 0, y: 0, out: [5, 0] }, { x: 100, y: 0, in: [-5, 0] })]);
  assert.deepEqual(deletePoints(square(), [{ sub: 0, point: 2 }])[0]!.closed, true);
  assert.deepEqual(deletePoints(out, [{ sub: 0, point: 0 }]), []);
});

test("appendPoint, closeSubpath y addSubpath (Pluma dentro de edición)", () => {
  const line: SubPath[] = [open({ x: 0, y: 0 }, { x: 10, y: 0 })];
  const drawn: PathPoint = { x: 20, y: 10, in: [-4, 0], out: [4, 0], type: "smooth" };
  assert.deepEqual(appendPoint(line, 0, false, drawn)[0]!.points[2], drawn);
  // Al principio el trazado va al revés: los manejadores se intercambian.
  assert.deepEqual(appendPoint(line, 0, true, drawn)[0]!.points[0], { x: 20, y: 10, in: [4, 0], out: [-4, 0], type: "smooth" });
  assert.deepEqual(appendPoint(square(), 0, false, drawn), square());
  assert.equal(closeSubpath(line, 0)[0]!.closed, true);
  assert.equal(closeSubpath([open({ x: 0, y: 0 })], 0)[0]!.closed, undefined);
  const added = addSubpath(line, { x: 5, y: 5 });
  assert.equal(added.length, 2);
  assert.deepEqual(added[1], open({ x: 5, y: 5 }));
  assert.equal(line.length, 1);
});

type Node = Pick<NodeProps, "x" | "y" | "width" | "height" | "rotation" | "flipX" | "flipY">;

/** Punto local de la caja → coordenadas del padre (transform desde el centro, como el canvas). */
function toScreen(node: Node, q: Vec): Vec {
  const w = node.width as number, h = node.height as number;
  const d = apply(nodeMatrix(node), { x: q.x - w / 2, y: q.y - h / 2 });
  return { x: (node.x ?? 0) + w / 2 + d.x, y: (node.y ?? 0) + h / 2 + d.y };
}

function assertStill(node: Node, edited: SubPath[]) {
  const patch = rebasePath(node, edited);
  const next: Node = { ...node, ...patch } as Node;
  const b = pathBounds(patch.paths!)!;
  near(b.x, 0, 0.01);
  near(b.y, 0, 0.01);
  assert.deepEqual(patch.viewBox, [0, 0, patch.width, patch.height]);
  edited.forEach((s, si) =>
    s.points.forEach((p, pi) => nearVec(toScreen(next, patch.paths![si]!.points[pi]!), toScreen(node, p), 0.01)),
  );
}

// El usuario ha arrastrado un punto fuera de la caja vieja (100 × 100): los límites crecen hacia arriba e izquierda.
const edited = (): SubPath[] => [closed({ x: -20.37, y: -15.11 }, { x: 100, y: 0, out: [10, 20] }, { x: 100, y: 100, in: [5, -30] }, { x: 0, y: 100 })];

test("rebasePath sin giro: pos + b y nada se mueve en pantalla", () => {
  const node: Node = { x: 200, y: 300, width: 100, height: 100 };
  const patch = rebasePath(node, edited());
  assert.equal(patch.x, 179.63);
  assert.equal(patch.y, 284.89);
  assertStill(node, edited());
});

test("rebasePath girado 30° y volteado: los puntos en pantalla no se mueven (±0.01)", () => {
  assertStill({ x: 200, y: 300, width: 100, height: 100, rotation: 30 }, edited());
  assertStill({ x: 200, y: 300, width: 100, height: 100, flipX: true }, edited());
  assertStill({ x: 200, y: 300, width: 100, height: 100, rotation: -47.5, flipY: true }, edited());
  // Caja que encoge (se borró una parte) y curvas que sobresalen de los puntos.
  assertStill({ x: -12.5, y: 7, width: 160, height: 90, rotation: 30, flipX: true }, curve());
});

test("rebasePath: en el flujo de un auto layout solo cambia el tamaño; sin puntos, paths vacío", () => {
  const patch = rebasePath({ x: 10, y: 10, width: 100, height: 100 }, edited(), { free: false });
  assert.equal("x" in patch || "y" in patch, false);
  assert.equal(patch.width, Math.round(pathBounds(edited())!.w * 100) / 100);
  assert.deepEqual(rebasePath({ width: 10, height: 10 }, []), { paths: [] });
  // Una línea horizontal: alto 0, el eje no se escala.
  const line = rebasePath({ x: 0, y: 0, width: 50, height: 50 }, [open({ x: 10, y: 20 }, { x: 40, y: 20 })]);
  assert.deepEqual(line, { paths: [open({ x: 0, y: 0 }, { x: 30, y: 0 })], viewBox: [0, 0, 30, 0], width: 30, height: 0, x: 10, y: 20 });
});
