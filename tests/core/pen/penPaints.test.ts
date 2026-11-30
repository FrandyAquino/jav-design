import assert from "node:assert/strict";
import { test } from "node:test";
import { PEN_IMAGE_PLACEHOLDER, PEN_PAINT_WARN, penFill, penPaintProps, penSolid } from "../../../src/core/pen/penPaints.ts";
import { PEN_GEOMETRY_WARN } from "../../../src/core/pen/penGeometry.ts";
import { createPenCtx, type PenImages } from "../../../src/core/pen/penShared.ts";
import type { GradientPaint, GradientStop } from "../../../src/core/model/types.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import type { NodeInput } from "../../../src/core/model/schema.ts";

/** Datos sintéticos: ningún valor viene de un documento real. */
function ctxWith(images?: Record<string, { src: string; width: number; height: number }>, chars = 1e6) {
  const warnings: string[] = [];
  const imgs: PenImages | null = images ? { get: (url) => images[url] ?? null, budget: { chars } } : null;
  return { ctx: createPenCtx((m) => warnings.push(m), { images: imgs }), warnings };
}
const bw = [{ color: "#000000", position: 0 }, { color: "#FFFFFF", position: 1 }];
const grad = (extra: Record<string, unknown>) => ({ type: "gradient", colors: bw, ...extra });
const one = (v: unknown, box?: { w: number; h: number }) => {
  const { ctx, warnings } = ctxWith();
  const f = penFill(v, ctx, box);
  return { paint: (Array.isArray(f) ? f[0] : f) as GradientPaint, warnings };
};
const positions = (p: GradientPaint) => (p.stops as GradientStop[]).map((s) => s.position);

/** Comprueba que Jav acepta las props (el esquema de `applyOps`). */
function valid(node: NodeInput) {
  assert.ok(applyOps(starterDocument(), [{ op: "insert", parent: null, node: { id: "n", x: 0, y: 0, ...node } }]).doc);
}

test("rellenos: orden de Pen (el último arriba) → índice 0 arriba; opacidad y fusión por capa", () => {
  const { ctx, warnings } = ctxWith();
  const fill = penFill(["#FF0000", { type: "color", color: "#00FF00", blendMode: "multiply" }, grad({ opacity: 0.5 }), { type: "color", color: "#0000FF", enabled: false }], ctx);
  assert.ok(Array.isArray(fill));
  assert.deepEqual(fill[1], { type: "solid", color: "#00FF00", blendMode: "multiply" });
  assert.equal(fill[2], "#FF0000");
  assert.equal((fill[0] as GradientPaint).opacity, 0.5);
  assert.equal(fill.length, 3);
  // linearBurn/linearDodge no existen en Jav: el más parecido y aviso; `light` es lighten.
  assert.deepEqual(penFill({ type: "color", color: "#123456", blendMode: "linearBurn" }, ctx), [{ type: "solid", color: "#123456", blendMode: "multiply" }]);
  assert.deepEqual(penFill({ type: "color", color: "#123456", blendMode: "light" }, ctx), [{ type: "solid", color: "#123456", blendMode: "lighten" }]);
  assert.ok(warnings.includes(PEN_PAINT_WARN.blend));
  valid({ type: "rect", width: 10, height: 10, fill: fill as unknown as string });
});

test("lineal: rotación antihoraria de Pen (0° arriba, 90° izquierda) → ángulo CSS de Jav", () => {
  for (const [rot, css] of [[0, 0], [90, 270], [180, 180], [270, 90], [45, 315], [-90, 90]] as const) {
    const { paint } = one(grad({ rotation: rot }));
    assert.equal(paint.angle ?? 180, css, `rotation ${rot}`);
    // En diagonal, la longitud 1 de Pen es más corta que la línea de CSS (√2): la banda no llega a las esquinas.
    assert.deepEqual(positions(paint), rot === 45 ? [0.1464, 0.8536] : [0, 1]);
  }
});

test("lineal: center y size.height (longitud) mueven y acortan la banda; fuera de 0–1 se recorta con el color exacto", () => {
  assert.deepEqual(positions(one(grad({ size: { height: 0.5 } })).paint), [0.25, 0.75]);
  // Centro arriba: el primer color en y = 0.75, el último en y = −0.25; arriba del todo vale 0.75 (gris BF).
  const off = one(grad({ center: { x: 0.5, y: 0.25 } })).paint;
  assert.deepEqual(off.stops, [{ color: "#000000", position: 0.25 }, { color: "#BFBFBF", position: 1 }]);
  // En una caja 200×100, 45° en la caja normalizada va de esquina a esquina: ángulo de la normal en px.
  const wide = one(grad({ rotation: 45 }), { w: 200, h: 100 }).paint;
  assert.equal(wide.angle, 333.43);
  assert.deepEqual(positions(wide), [0.1464, 0.8536]);
});

test("radial y angular: diámetros → radios, giro de la elipse, centro; angular antihorario → `from` horario", () => {
  const r = one(grad({ gradientType: "radial", size: { width: 0.8, height: 0.4 }, center: { x: 0.25, y: 0.75 } })).paint;
  assert.deepEqual([r.type, r.size, r.center], ["radial", [0.4, 0.2], [0.25, 0.75]]);
  assert.deepEqual(one(grad({ gradientType: "radial", size: { width: 0.8, height: 0.4 }, rotation: 90 })).paint.size, [0.2, 0.4]);
  assert.ok(one(grad({ gradientType: "radial", size: { width: 0.8, height: 0.4 }, rotation: 30 })).warnings.includes(PEN_PAINT_WARN.radialRotation));
  // Un círculo no cambia al girar: sin aviso; diámetro 1 = radio 0.5 (el valor por defecto de Jav).
  const c = one(grad({ gradientType: "radial", rotation: 30 }));
  assert.equal(c.warnings.length, 0);
  assert.equal(c.paint.size, undefined);
  assert.equal(one(grad({ gradientType: "angular", rotation: 90 })).paint.angle, 270);
  assert.equal(one(grad({ gradientType: "angular" })).paint.angle, undefined);
  // Una sola parada es un color plano; malla = promedio con aviso; shader se omite con aviso.
  assert.equal(one({ type: "gradient", colors: [{ color: "#ABCDEF", position: 0.3 }] }).paint as unknown, "#ABCDEF");
  const mesh = one({ type: "mesh_gradient", colors: ["#000000", "#FFFFFF", "#000000", "#FFFFFF"] });
  assert.equal(mesh.paint as unknown, "#808080");
  assert.ok(mesh.warnings.includes(PEN_PAINT_WARN.mesh));
  const sh = one({ type: "shader", url: "./x.glsl" });
  assert.equal(sh.paint, undefined);
  assert.ok(sh.warnings.includes(PEN_PAINT_WARN.shader));
});

test("imágenes: de la carpeta (con presupuesto y src seguro) o marcador con aviso", () => {
  const src = "data:image/png;base64,AAAA";
  const none = ctxWith();
  assert.equal(penFill({ type: "image", url: "./a.png" }, none.ctx), PEN_IMAGE_PLACEHOLDER);
  assert.ok(none.warnings.some((w) => /imágenes/.test(w)));
  const { ctx, warnings } = ctxWith({ "./a.png": { src, width: 10, height: 10 }, "./bad.png": { src: "javascript:alert(1)", width: 1, height: 1 } }, src.length + 3);
  assert.deepEqual(penFill({ type: "image", url: "./a.png", mode: "contain", opacity: 0.5, blendMode: "screen" }, ctx), [{ type: "image", src, fit: "contain", opacity: 0.5, blendMode: "screen" }]);
  assert.equal(penFill({ type: "image", url: "./a.png" }, ctx), PEN_IMAGE_PLACEHOLDER, "sin presupuesto");
  assert.equal(penFill({ type: "image", url: "./bad.png" }, ctx), PEN_IMAGE_PLACEHOLDER);
  assert.equal(penFill({ type: "image", url: "./otra.png" }, ctx), PEN_IMAGE_PLACEHOLDER);
  assert.ok(warnings.includes(PEN_PAINT_WARN.imageBudget) && warnings.includes(PEN_PAINT_WARN.imageMissing));
  // Texto e iconos piden un color: no gastan presupuesto de imagen.
  const t = ctxWith({ "./a.png": { src, width: 1, height: 1 } }, 10);
  assert.equal(penSolid([grad({}), { type: "image", url: "./a.png" }], t.ctx), "#808080");
  assert.equal(penSolid([{ type: "image", url: "./a.png" }, grad({})], t.ctx), "#808080");
  assert.equal(t.ctx.images!.budget.chars, 10);
});

test("imagen recortada (transform) en un rectángulo → nodo image con crop según el modo", () => {
  const src = "data:image/png;base64,AAAA";
  const imgs = { "./w.png": { src, width: 200, height: 100 }, "./s.png": { src, width: 100, height: 100 } };
  const rect = (fill: unknown, w = 100, h = 100) => ({ type: "rectangle", width: w, height: h, cornerRadius: 8, fill });
  const img = (url: string, mode: string, transform: number[]) => ({ type: "image", url, mode, transform });
  const { ctx, warnings } = ctxWith(imgs);
  // stretch: la mitad derecha, tal cual.
  const a = penPaintProps(rect(img("./s.png", "stretch", [2, 0, 0, 1, -1, 0])), ctx);
  assert.deepEqual([a.type, a.src, a.crop, a.radius, a.fill], ["image", src, { x: 0.5, y: 0, w: 0.5, h: 1 }, 8, undefined]);
  valid(a as NodeInput);
  // contain con la proporción de la caja: exacto (el logo cuadrado de una imagen 2:1).
  const b = penPaintProps(rect(["#FFFFFF", img("./w.png", "contain", [2, 0, 0, 1, 0, 0])]), ctx);
  assert.deepEqual([b.crop, b.fill], [{ x: 0, y: 0, w: 0.5, h: 1 }, "#FFFFFF"]);
  assert.equal(warnings.length, 0);
  // cover con otra proporción: la parte central del recorte.
  assert.deepEqual(penPaintProps(rect(img("./s.png", "cover", [1, 0, 0, 2, 0, 0])), ctx).crop, { x: 0.25, y: 0, w: 0.5, h: 0.5 });
  // Sin la imagen, el mismo tipo (para que llegue luego) con el marcador; girada o en un frame, sin recorte y con aviso.
  const missing = penPaintProps(rect(img("./no.png", "cover", [2, 0, 0, 1, 0, 0])), ctx);
  assert.deepEqual([missing.type, missing.src, missing.fill, missing.radius], ["image", undefined, PEN_IMAGE_PLACEHOLDER, 8]);
  valid(missing as NodeInput);
  const rotated = penPaintProps(rect(img("./s.png", "cover", [0, 1, -1, 0, 1, 0])), ctx);
  assert.equal(rotated.type, undefined);
  assert.ok(warnings.includes(PEN_GEOMETRY_WARN.imageCrop));
  assert.equal(penPaintProps({ ...rect(img("./s.png", "cover", [2, 0, 0, 1, 0, 0])), type: "frame" }, ctx).type, undefined);
});

test("degradado lineal girado: usa la caja resuelta por el orquestador; sin ella, aviso de aproximado", () => {
  // Botón de 400 × 50 con `fill_container`: la caja real cambia el ángulo CSS (en una caja 1 × 1 serían 315°).
  const raw = { type: "rectangle", width: "fill_container", height: 50, fill: grad({ rotation: 45 }) };
  const known = ctxWith();
  const withBox = penPaintProps(raw, known.ctx, { w: 400, h: 50 }).fill as unknown as GradientPaint[] | GradientPaint;
  const lin = (Array.isArray(withBox) ? withBox[0] : withBox) as GradientPaint & { angle: number };
  assert.ok(Math.abs(lin.angle - 352.87) < 0.5, `ángulo ${lin.angle}`);
  assert.equal(known.warnings.length, 0);
  const unknown = ctxWith();
  penPaintProps(raw, unknown.ctx, { w: "fill", h: 50 });
  assert.ok(unknown.warnings.includes(PEN_PAINT_WARN.gradientBox));
  // Un giro recto no depende de la caja: sin aviso.
  const straight = ctxWith();
  penPaintProps({ ...raw, fill: grad({ rotation: 90 }) }, straight.ctx, { w: "fill", h: 50 });
  assert.equal(straight.warnings.length, 0);
});
