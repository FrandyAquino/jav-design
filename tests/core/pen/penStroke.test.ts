import assert from "node:assert/strict";
import { test } from "node:test";
import { PEN_PAINT_WARN, penPaintProps } from "../../../src/core/pen/penPaints.ts";
import { PEN_STROKE_LIMITS, penEffects, penStrokes } from "../../../src/core/pen/penStroke.ts";
import { createPenCtx } from "../../../src/core/pen/penShared.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import type { NodeInput } from "../../../src/core/model/schema.ts";
import type { Shadow } from "../../../src/core/model/types.ts";

/** Datos sintéticos: ningún valor viene de un documento real. */
function ctxWith() {
  const warnings: string[] = [];
  return { ctx: createPenCtx((m) => warnings.push(m)), warnings };
}
const bw = [{ color: "#000000", position: 0 }, { color: "#FFFFFF", position: 1 }];
const grad = (extra: Record<string, unknown>) => ({ type: "gradient", colors: bw, ...extra });

/** Comprueba que Jav acepta las props (el esquema de `applyOps`). */
function valid(node: NodeInput) {
  assert.ok(applyOps(starterDocument(), [{ op: "insert", parent: null, node: { id: "n", x: 0, y: 0, ...node } }]).doc);
}

test("trazo: varios rellenos, alineación, ancho por lado y discontinuo", () => {
  const { ctx, warnings } = ctxWith();
  // Un trazo con dos rellenos = dos bordes del mismo ancho (el de arriba primero); sin alineación = centrado.
  assert.deepEqual(penStrokes({ stroke: ["#111111", "#22222280"], strokeWidth: 2 }, ctx), [
    { color: "#22222280", width: 2, align: "center" },
    { color: "#111111", width: 2, align: "center" },
  ]);
  assert.deepEqual(penStrokes({ stroke: "#111111", strokeAlignment: "inner" }, ctx), [{ color: "#111111", width: 1 }]);
  assert.deepEqual(penStrokes({ stroke: "#111111", strokeAlignment: "outer", strokeWidth: { top: 2, bottom: 2, left: 1 } }, ctx), [
    { color: "#111111", width: 2, sides: ["top", "bottom"], align: "outside" },
    { color: "#111111", width: 1, sides: ["left"], align: "outside" },
  ]);
  assert.equal(penStrokes({ stroke: "#111111", strokeWidth: { top: 0 } }, ctx), undefined);
  assert.equal(warnings.length, 0);
  assert.equal(penStrokes({ stroke: "#111111", strokeWidth: 2, strokeDash: [6, 4] }, ctx)![0]!.style, "dashed");
  assert.equal(warnings.length, 0, "3w 2w es el discontinuo de Jav");
  assert.equal(penStrokes({ stroke: "#111111", strokeWidth: 2, strokeDash: [0, 4], strokeLinecap: "round" }, ctx)![0]!.style, "dotted");
  assert.equal(warnings.length, 0);
  assert.equal(penStrokes({ stroke: ["#111111", "#222222"], strokeWidth: 2, strokeDash: [10, 1] }, ctx)!.length, 1);
  assert.ok(warnings.includes(PEN_PAINT_WARN.dash));
  assert.equal(penStrokes({ stroke: "#111111", strokeWidth: { top: 1, left: 2 }, strokeDash: [3, 2] }, ctx)![0]!.style, undefined);
  assert.ok(warnings.includes(PEN_PAINT_WARN.dashSides));
  // Degradado en el trazo: su color del medio; trazado con alineación interior: aviso.
  assert.deepEqual(penStrokes({ type: "path", stroke: grad({}), strokeAlignment: "inner" }, ctx), [{ color: "#808080", width: 1 }]);
  assert.ok(warnings.includes(PEN_PAINT_WARN.strokePaint) && warnings.includes(PEN_PAINT_WARN.vectorAlign));
  valid({ type: "rect", width: 10, height: 10, ...penPaintProps({ stroke: ["#111111", "#222222"], strokeWidth: { top: 1, left: 2, right: 3 } }, ctx) });
});

test("efectos: sombras en orden (la última arriba), interiores, fusión con aviso, desenfoques", () => {
  const { ctx, warnings } = ctxWith();
  const fx = penEffects({ effect: [
    { type: "shadow", color: "#00000033", offset: { x: 0, y: 1 }, blur: 2 },
    { type: "shadow", shadowType: "inner", color: "#FFFFFF", offset: { x: 1, y: 2 }, blur: 3, blendMode: "overlay" },
    { type: "shadow", enabled: false, color: "#FF0000" },
    { type: "blur", radius: 4 }, { type: "background_blur", radius: 900 }, { type: "blur", radius: 0 },
    { type: "shader", url: "./x.glsl" },
  ] }, ctx);
  assert.deepEqual(fx, {
    shadow: [{ x: 1, y: 2, blur: 3, color: "#FFFFFF", inset: true }, { x: 0, y: 1, blur: 2, color: "#00000033" }],
    blur: 4,
    backdropBlur: 250,
  });
  assert.ok(warnings.includes(PEN_PAINT_WARN.shadowBlend) && warnings.includes(PEN_PAINT_WARN.shader));
  valid({ type: "rect", width: 10, height: 10, ...fx });
});

test("trazo y sombras hostiles: grosor, desenfoque y desplazamientos acotados", () => {
  const { ctx } = ctxWith();
  assert.equal(penStrokes({ stroke: "#111111", strokeWidth: 1e9 }, ctx)![0]!.width, PEN_STROKE_LIMITS.maxWidth);
  assert.equal(penStrokes({ stroke: "#111111", strokeWidth: { top: 1e308, left: 2 } }, ctx)![0]!.width, PEN_STROKE_LIMITS.maxWidth);
  const fx = penEffects({ effect: { type: "shadow", color: "#000000", offset: { x: 1e12, y: -1e308 }, blur: 1e9 } }, ctx);
  assert.deepEqual(fx.shadow as Shadow, { x: PEN_STROKE_LIMITS.maxShadowOffset, y: -PEN_STROKE_LIMITS.maxShadowOffset, blur: PEN_STROKE_LIMITS.maxShadowBlur, color: "#000000" });
  valid({ type: "rect", width: 10, height: 10, ...fx, ...penPaintProps({ stroke: "#111111", strokeWidth: 1e9 }, ctx) });
});
