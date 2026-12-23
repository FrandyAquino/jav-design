import assert from "node:assert/strict";
import { test } from "node:test";
import { PEN_GEOMETRY_WARN, ellipseArcPaths, penEllipse, penIcon, penIconSet, penPath, penPolygon, penTransform } from "../../../src/core/pen/penGeometry.ts";
import { createPenCtx } from "../../../src/core/pen/penShared.ts";
import { apply, nodeMatrix } from "../../../src/core/model/transform.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import type { NodeInput } from "../../../src/core/model/schema.ts";
import type { PathPoint, SubPath } from "../../../src/core/model/types.ts";

/** Datos sintéticos: ningún valor viene de un documento real. */
function ctxOf() {
  const warnings: string[] = [];
  return { ctx: createPenCtx((m) => warnings.push(m)), warnings };
}
function valid(node: NodeInput) {
  assert.ok(applyOps(starterDocument(), [{ op: "insert", parent: null, node: { id: "n", x: 0, y: 0, width: 40, height: 20, ...node } }]).doc);
}
const close = (a: number, b: number, eps = 1e-3) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);

/** Punto medio de la cúbica entre dos puntos consecutivos (los manejadores son relativos). */
function mid(a: PathPoint, b: PathPoint) {
  const p1 = { x: a.x + (a.out?.[0] ?? 0), y: a.y + (a.out?.[1] ?? 0) };
  const p2 = { x: b.x + (b.in?.[0] ?? 0), y: b.y + (b.in?.[1] ?? 0) };
  return { x: (a.x + 3 * p1.x + 3 * p2.x + b.x) / 8, y: (a.y + 3 * p1.y + 3 * p2.y + b.y) / 8 };
}
/** Todas las cúbicas de un arco caen sobre el círculo de radio r (centro 50, 50). */
function onCircle(points: readonly PathPoint[], r: number) {
  for (let i = 1; i < points.length; i++) {
    const m = mid(points[i - 1]!, points[i]!);
    close(Math.hypot(m.x - 50, m.y - 50), r, 0.02);
  }
}

test("path: caja ajustada por defecto, viewBox explícito si es válido, remates y regla de relleno", () => {
  const { ctx, warnings } = ctxOf();
  const p = penPath({ geometry: "M2 3L12 3L12 9", strokeLinecap: "round", strokeLinejoin: "bevel", fillRule: "evenodd" }, ctx)!;
  assert.deepEqual([p.type, p.viewBox, p.strokeCap, p.strokeJoin, p.fillRule], ["path", [2, 3, 10, 6], "round", "bevel", "evenodd"]);
  assert.deepEqual(penPath({ geometry: "M2 3L12 3", viewBox: [0, 0, 24, 24] }, ctx)!.viewBox, [0, 0, 24, 24]);
  assert.deepEqual(penPath({ geometry: "M2 3L12 9", viewBox: [0, 0, 0, 24] }, ctx)!.viewBox, [2, 3, 10, 6]);
  assert.equal(penPath({ geometry: "M 1 nope" }, ctx), null);
  assert.ok(warnings.includes(PEN_GEOMETRY_WARN.badPath));
  valid(p);
});

test("elipse: completa sigue siendo elipse; anillo, sector y sector de anillo son trazados exactos", () => {
  const { ctx } = ctxOf();
  assert.deepEqual(penEllipse({}, ctx), { type: "ellipse" });
  assert.deepEqual(penEllipse({ innerRadius: 0, sweepAngle: 360 }, ctx), { type: "ellipse" });
  // Anillo: dos círculos y evenodd.
  const ring = penEllipse({ innerRadius: 0.5 }, ctx);
  assert.deepEqual([ring.type, ring.viewBox, ring.fillRule, ring.paths!.length], ["path", [0, 0, 100, 100], "evenodd", 2]);
  onCircle([...ring.paths![1]!.points, ring.paths![1]!.points[0]!], 25);
  valid(ring);
  // Sector de 90° desde la derecha en sentido antihorario: centro, derecha y ARRIBA (Y de pantalla hacia abajo).
  const [q] = ellipseArcPaths(0, 0, 90) as [SubPath];
  assert.deepEqual(q.points.map((p) => [p.x, p.y]), [[50, 50], [100, 50], [50, 0]]);
  onCircle(q.points.slice(1), 50);
  // Negativo = horario: hacia ABAJO.
  assert.deepEqual(ellipseArcPaths(0, 0, -90)[0]!.points.map((p) => [p.x, p.y]).at(-1), [50, 100]);
  // Sector de anillo de 270° empezando arriba: arco exterior en tramos de 90° y el interior de vuelta.
  const [s] = ellipseArcPaths(0.6, 90, 270) as [SubPath];
  assert.equal(s.closed, true);
  assert.deepEqual([s.points[0]!.x, s.points[0]!.y], [50, 0]);
  assert.deepEqual([s.points[3]!.x, s.points[3]!.y], [100, 50]);
  onCircle(s.points.slice(0, 4), 50);
  onCircle(s.points.slice(4), 30);
  const arc = penEllipse({ startAngle: 90, sweepAngle: 270, innerRadius: 0.6, strokeLinecap: "round" }, ctx);
  assert.equal(arc.strokeCap, "round");
  valid(arc);
  // Barrido 0: nada visible, pero un trazado válido.
  valid(penEllipse({ sweepAngle: 0 }, ctx));
});

test("polígono: lados y radio de esquina a polygon de Jav (con topes)", () => {
  const { ctx } = ctxOf();
  assert.deepEqual(penPolygon({ polygonCount: 6, cornerRadius: 4, strokeLinejoin: "round" }, ctx), { type: "polygon", pointCount: 6, radius: 4, strokeJoin: "round" });
  assert.deepEqual(penPolygon({ polygonCount: 500 }, ctx), { type: "polygon", pointCount: 60 });
  assert.deepEqual(penPolygon({ polygonCount: 1 }, ctx), { type: "polygon", pointCount: 3 });
  assert.deepEqual(penPolygon({}, ctx), { type: "polygon" });
  valid(penPolygon({ polygonCount: 5, cornerRadius: 3 }, ctx)!);
});

test("iconos: familias de Pen → Jav, Feather como Lucide, estilos y grosores que Jav no tiene con aviso", () => {
  assert.deepEqual(
    ["lucide", "feather", "Material Symbols Outlined", "Material Symbols Rounded", "Material Symbols Sharp", "phosphor", "otra", undefined].map(penIconSet),
    ["lucide", "lucide", "material", "material", "material", "phosphor", null, "lucide"],
  );
  const { ctx, warnings } = ctxOf();
  assert.deepEqual(penIcon({ library: "feather", icon: "check", fill: "#112233" }, ctx), { type: "icon", icon: "check", color: "#112233" });
  assert.equal(warnings.length, 0);
  assert.equal(penIcon({ library: "Material Symbols Rounded", icon: "home", weight: 400 }, ctx).iconSet, "material");
  assert.ok(warnings.includes(PEN_GEOMETRY_WARN.iconStyle) && !warnings.includes(PEN_GEOMETRY_WARN.iconWeight));
  assert.equal(penIcon({ library: "phosphor", icon: "house", weight: 700 }, ctx).iconSet, "phosphor");
  assert.ok(warnings.includes(PEN_GEOMETRY_WARN.iconWeight));
  penIcon({ library: "otra", icon: "x" }, ctx);
  assert.ok(warnings.includes(PEN_GEOMETRY_WARN.iconFamily));
});

test("rotación: antihoraria sobre la esquina superior izquierda (Pen) = horaria sobre el centro (Jav) con x/y corregidos", () => {
  const { ctx } = ctxOf();
  const box = { x: 10, y: 20, w: 40, h: 20 };
  for (const theta of [90, 30, -45, 180, 270]) {
    const t = penTransform({ rotation: theta }, box, ctx);
    // La esquina superior izquierda de la caja de Jav, girada desde su centro, cae donde Pen la deja: en (x, y).
    const m = nodeMatrix({ rotation: t.rotation });
    const corner = apply(m, { x: -box.w / 2, y: -box.h / 2 });
    close(t.x! + box.w / 2 + corner.x, box.x, 0.01);
    close(t.y! + box.h / 2 + corner.y, box.y, 0.01);
    // Y la esquina derecha de arriba va en la dirección antihoraria de θ (Y de pantalla hacia abajo).
    const right = apply(m, { x: box.w, y: 0 });
    const rad = (theta * Math.PI) / 180;
    close(right.x, box.w * Math.cos(rad));
    close(right.y, -box.w * Math.sin(rad));
  }
  assert.deepEqual(penTransform({ rotation: 90 }, box, ctx), { rotation: -90, x: 0, y: -10 });
  assert.deepEqual(penTransform({ rotation: 90 }, null, ctx), { rotation: -90 });
  assert.deepEqual(penTransform({ flipX: true, flipY: false }, box, ctx), { flipX: true, x: -30, y: 20 });
  const flipped = penTransform({ flipX: true, rotation: 180 }, box, ctx);
  assert.deepEqual([flipped.x, flipped.y], [10, 0]);
  assert.deepEqual(penTransform({ rotation: 360 }, box, ctx), {});
  valid({ type: "rect", ...penTransform({ rotation: 30, flipY: true }, box, ctx) });
});

test("path hostil: coordenadas fuera del rango de Jav se omiten con aviso (no tumban el pegado)", () => {
  const { ctx, warnings } = ctxOf();
  assert.equal(penPath({ geometry: "M0 0 L1e308 1e308 L0 5" }, ctx), null);
  assert.equal(penPath({ geometry: "M0 0 L200000 0 L0 5" }, ctx), null);
  assert.equal(penPath({ geometry: "M0 0 L10 10", viewBox: [0, 0, 1e9, 10] }, ctx), null);
  assert.equal(warnings.filter((w) => w === PEN_GEOMETRY_WARN.badPath).length, 3);
  assert.ok(penPath({ geometry: "M0 0 L99999 10" }, ctx));
});

test("icono con nombre que el servidor no aceptaría: genérico con aviso, sin catálogo cargado", () => {
  const { ctx, warnings } = ctxOf();
  for (const icon of ["../x", "a.b", "<svg>", "x".repeat(80)]) {
    const out = penIcon({ icon }, ctx);
    assert.notEqual(out.icon, icon);
    valid({ width: 24, height: 24, ...out });
  }
  assert.ok(warnings.some((w) => /no existe/.test(w)));
});
