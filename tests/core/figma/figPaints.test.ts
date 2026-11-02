import assert from "node:assert/strict";
import { test } from "node:test";
import {
  IMAGE_PLACEHOLDER, figBlend, figColor, figEffects, figFills, figPaintProps, figStrokeShape, figStrokes,
  type FigImages, type PaintContext,
} from "../../../src/core/figma/figPaints.ts";
import { Warnings, toFigNode, type FigNodeProps, type KiwiValue, type WarningKey } from "../../../src/core/figma/figTypes.ts";
import { isSafeColor } from "../../../src/core/model/safe.ts";
import type { GradientPaint, ImagePaint } from "../../../src/core/model/types.ts";

const RED = { r: 1, g: 0, b: 0, a: 1 };
const BLUE = { r: 0, g: 0, b: 1, a: 1 };
const SRC = "data:image/png;base64,iVBORw0KGgo=";
const HASH = new Uint8Array(20).fill(0xab);
const HASH_HEX = "ab".repeat(20);

function ctx(opts: { w?: number; h?: number; images?: Record<string, string>; chars?: number } = {}) {
  const warnings = new Warnings();
  const keys: WarningKey[] = [];
  const images: FigImages = { get: (h) => (opts.images?.[h] ? { src: opts.images[h]!, width: 10, height: 10 } : null) };
  const c: PaintContext = {
    w: opts.w ?? 100, h: opts.h ?? 100, images, budget: { chars: opts.chars ?? 16_000_000 },
    warn: (k, d) => { keys.push(k); warnings.add(k, d); },
  };
  return { c, keys, warnings };
}

type KiwiObj = { [key: string]: KiwiValue };
const solidP = (color: KiwiObj, extra: KiwiObj = {}): KiwiObj => ({ type: "SOLID", color, ...extra });
const grad = (type: string, transform?: KiwiObj, extra: KiwiObj = {}): KiwiObj => ({
  type, ...(transform ? { transform } : {}), stops: [{ color: RED, position: 0 }, { color: BLUE, position: 1 }], ...extra,
});

test("figColor: hex de 6 u 8 dígitos, opacidad multiplicada y valores acotados", () => {
  assert.equal(figColor(RED), "#ff0000");
  assert.equal(figColor({ r: 1, g: 0, b: 0, a: 0.5 }), "#ff000080");
  assert.equal(figColor(RED, 0.5), "#ff000080");
  assert.equal(figColor({ r: 0.5, g: 0.5, b: 0.5, a: 0.5 }, 0.5), "#80808040");
  assert.equal(figColor({ r: 2, g: -1, b: 0.2 }), "#ff0033");
  assert.equal(figColor({ r: NaN, g: 0, b: 0 }), null);
  assert.equal(figColor("red"), null);
  assert.equal(figColor(null), null);
  for (const c of [figColor(RED), figColor({ r: 0, g: 0, b: 0, a: 0 })]) assert.ok(isSafeColor(c!));
});

test("figFills: invierte el orden (Jav tiene la primera arriba) y la opacidad de la sólida va al color", () => {
  const { c } = ctx();
  const out = figFills([solidP(RED), solidP(BLUE, { opacity: 0.5 })], c);
  assert.deepEqual(out, [{ type: "solid", color: "#0000ff80" }, { type: "solid", color: "#ff0000" }]);
});

test("figFills: capa oculta, fusión y lista vacía o ilegible", () => {
  const { c, keys } = ctx();
  assert.deepEqual(figFills([solidP(RED, { visible: false, blendMode: "MULTIPLY" })], c), [
    { type: "solid", color: "#ff0000", blendMode: "multiply", visible: false },
  ]);
  assert.deepEqual(figFills(undefined, c), []);
  assert.deepEqual(figFills("nada", c), []);
  assert.deepEqual(figFills([{ type: "SOLID" }], c), []);
  assert.deepEqual(keys, []);
});

test("lineal horizontal (sin transform): 90° y paradas en su sitio", () => {
  const { c } = ctx({ w: 200, h: 50 });
  const [g] = figFills([grad("GRADIENT_LINEAR")], c) as GradientPaint[];
  assert.equal(g!.type, "linear");
  assert.equal(g!.angle, 90);
  assert.deepEqual(g!.stops, [{ color: "#ff0000", position: 0 }, { color: "#0000ff", position: 1 }]);
});

test("lineal vertical: de arriba abajo = 180°", () => {
  const { c } = ctx({ w: 100, h: 40 });
  const [g] = figFills([grad("GRADIENT_LINEAR", { m00: 0, m01: 1, m02: 0, m10: 1, m11: 0, m12: 0 })], c) as GradientPaint[];
  assert.equal(g!.angle, 180);
  assert.deepEqual(g!.stops.map((s) => (s as { position: number }).position), [0, 1]);
});

test("lineal a 45° en un cuadrado: de esquina a esquina = 135°, paradas en 0 y 1", () => {
  const { c } = ctx({ w: 100, h: 100 });
  const [g] = figFills([grad("GRADIENT_LINEAR", { m00: 0.5, m01: 0.5, m02: 0, m10: 0.5, m11: -0.5, m12: 0.5 })], c) as GradientPaint[];
  assert.equal(g!.angle, 135);
  assert.deepEqual(g!.stops.map((s) => (s as { position: number }).position), [0, 1]);
});

test("lineal que solo cubre la mitad central: las paradas se recolocan sobre la línea de CSS", () => {
  const { c } = ctx({ w: 100, h: 60 });
  const [g] = figFills([grad("GRADIENT_LINEAR", { m00: 2, m01: 0, m02: -0.5, m10: 0, m11: 1, m12: 0 })], c) as GradientPaint[];
  assert.equal(g!.angle, 90);
  assert.deepEqual(g!.stops.map((s) => (s as { position: number }).position), [0.25, 0.75]);
});

test("degradado con matriz no invertible o una sola parada → la primera parada como sólido", () => {
  const { c } = ctx();
  assert.deepEqual(figFills([grad("GRADIENT_LINEAR", { m00: 0, m01: 0, m02: 0, m10: 0, m11: 0, m12: 0 })], c), [
    { type: "solid", color: "#ff0000" },
  ]);
  assert.deepEqual(figFills([{ type: "GRADIENT_RADIAL", stops: [{ color: BLUE, position: 0.3 }], opacity: 0.5 }], c), [
    { type: "solid", color: "#0000ff80" },
  ]);
});

test("degradado: opacidad de la pintura en `opacity` y como mucho 16 paradas ordenadas", () => {
  const { c } = ctx();
  const stops = Array.from({ length: 20 }, (_, i) => ({ color: RED, position: 1 - i / 19 }));
  const [g] = figFills([{ type: "GRADIENT_LINEAR", stops, opacity: 0.4 }], c) as GradientPaint[];
  assert.equal(g!.opacity, 0.4);
  assert.equal(g!.stops.length, 16);
  const pos = g!.stops.map((s) => (s as { position: number }).position);
  assert.deepEqual(pos, [...pos].sort((a, b) => a - b));
});

test("radial descentrado y con radio en x de la mitad", () => {
  const { c } = ctx({ w: 200, h: 100 });
  const [g] = figFills([grad("GRADIENT_RADIAL", { m00: 2, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 })], c) as GradientPaint[];
  assert.equal(g!.type, "radial");
  assert.deepEqual(g!.center, [0.25, 0.5]);
  assert.deepEqual(g!.size, [0.25, 0.5]);
});

test("angular: centro y ángulo del eje; diamante → radial con aviso", () => {
  const { c, keys } = ctx();
  const [a] = figFills([grad("GRADIENT_ANGULAR")], c) as GradientPaint[];
  assert.equal(a!.type, "angular");
  assert.deepEqual(a!.center, [0.5, 0.5]);
  assert.equal(a!.angle, 90);
  assert.deepEqual(keys, []);
  const [d] = figFills([grad("GRADIENT_DIAMOND")], c) as GradientPaint[];
  assert.equal(d!.type, "radial");
  assert.deepEqual(keys, ["diamond"]);
});

test("imagen: cada imageScaleMode y TILE con aviso", () => {
  const { c, keys } = ctx({ images: { [HASH_HEX]: SRC } });
  const img = (mode?: string) => figFills([{ type: "IMAGE", image: { hash: HASH }, ...(mode ? { imageScaleMode: mode } : {}) }], c)[0] as ImagePaint;
  assert.deepEqual(img(), { type: "image", src: SRC });
  assert.deepEqual(img("FILL"), { type: "image", src: SRC });
  assert.equal(img("FIT").fit, "contain");
  assert.equal(img("STRETCH").fit, "stretch");
  assert.equal(img("TILE").fit, undefined);
  assert.deepEqual(keys, ["tile"]);
  // El hash también puede venir como lista de números.
  assert.equal((figFills([{ type: "IMAGE", image: { hash: Array.from(HASH) } }], c)[0] as ImagePaint).src, SRC);
});

test("imagen sin archivo → marcador gris con aviso; sin presupuesto → marcador con aviso y no se gasta", () => {
  const missing = ctx();
  assert.deepEqual(figFills([{ type: "IMAGE", image: { hash: HASH } }], missing.c), [{ type: "solid", color: IMAGE_PLACEHOLDER }]);
  assert.deepEqual(figFills([{ type: "IMAGE" }], missing.c), [{ type: "solid", color: IMAGE_PLACEHOLDER }]);
  assert.deepEqual(missing.keys, ["imageMissing", "imageMissing"]);

  const tight = ctx({ images: { [HASH_HEX]: SRC }, chars: SRC.length * 2 - 1 });
  const paint = { type: "IMAGE", image: { hash: HASH } };
  assert.equal(figFills([paint], tight.c)[0]!.type, "image");
  assert.equal(tight.c.budget.chars, SRC.length - 1);
  assert.deepEqual(figFills([paint], tight.c), [{ type: "solid", color: IMAGE_PLACEHOLDER }]);
  assert.equal(tight.c.budget.chars, SRC.length - 1);
  assert.deepEqual(tight.keys, ["imageBudget"]);
});

test("tope de 8 rellenos y 4 de imagen: se quitan los de más abajo, con aviso", () => {
  const { c, keys } = ctx({ images: { [HASH_HEX]: SRC } });
  const reds = Array.from({ length: 2 }, () => solidP(RED));
  const blues = Array.from({ length: 8 }, () => solidP(BLUE));
  const out = figFills([...reds, ...blues], c);
  assert.equal(out.length, 8);
  assert.ok(out.every((p) => p.type === "solid" && p.color === "#0000ff"));
  assert.deepEqual(keys, ["fillsCapped"]);

  const imgs = ctx({ images: { [HASH_HEX]: SRC } });
  const six = Array.from({ length: 6 }, () => ({ type: "IMAGE", image: { hash: HASH } }));
  const res = figFills([solidP(RED), ...six], imgs.c);
  assert.equal(res.filter((p) => p.type === "image").length, 4);
  assert.equal(res[res.length - 1]!.type, "solid");
  assert.deepEqual(imgs.keys, ["fillsCapped"]);
});

test("pinturas no admitidas → fuera con un aviso cada una", () => {
  const { c, keys } = ctx();
  const out = figFills([{ type: "VIDEO" }, { type: "EMOJI" }, { type: "NOISE" }, { type: "RARO" }, solidP(RED)], c);
  assert.deepEqual(out, [{ type: "solid", color: "#ff0000" }]);
  assert.deepEqual(keys, ["unsupportedPaint", "unsupportedPaint", "unsupportedPaint", "unsupportedPaint"]);
});

test("figBlend: nombres de Figma, PASS_THROUGH/NORMAL sin fusión y lineales → Normal con aviso", () => {
  const { c, keys } = ctx();
  assert.equal(figBlend("MULTIPLY", c.warn), "multiply");
  assert.equal(figBlend("COLOR_DODGE", c.warn), "color-dodge");
  assert.equal(figBlend("LUMINOSITY", c.warn), "luminosity");
  assert.equal(figBlend("PASS_THROUGH", c.warn), undefined);
  assert.equal(figBlend("NORMAL", c.warn), undefined);
  assert.equal(figBlend(undefined, c.warn), undefined);
  assert.equal(figBlend(7, c.warn), undefined);
  assert.deepEqual(keys, []);
  assert.equal(figBlend("LINEAR_BURN", c.warn), undefined);
  assert.equal(figBlend("LINEAR_DODGE", c.warn), undefined);
  assert.equal(figBlend("normal", c.warn), undefined);
  assert.deepEqual(keys, ["blend", "blend", "blend"]);
});

const node = (props: Record<string, KiwiValue>): FigNodeProps =>
  toFigNode({ guid: { sessionID: 1, localID: 1 }, type: "RECTANGLE", ...props })!;

test("figStrokes: color, grosor, alineación y discontinuo", () => {
  const { c } = ctx();
  assert.deepEqual(figStrokes(node({ strokePaints: [solidP(RED)], strokeWeight: 2 }), c), [{ color: "#ff0000", width: 2 }]);
  assert.deepEqual(figStrokes(node({ strokePaints: [solidP(RED)], strokeAlign: "CENTER" }), c), [{ color: "#ff0000", width: 1, align: "center" }]);
  assert.deepEqual(figStrokes(node({ strokePaints: [solidP(RED)], strokeAlign: "OUTSIDE", dashPattern: [4, 2] }), c), [
    { color: "#ff0000", width: 1, align: "outside", style: "dashed" },
  ]);
  assert.deepEqual(figStrokes(node({ strokePaints: [solidP(RED, { visible: false })], strokeWeight: 0 }), c), []);
  assert.deepEqual(figStrokes(node({ strokeWeight: 3 }), c), []);
  // Varios: invertidos y solo el de arriba discontinuo.
  assert.deepEqual(figStrokes(node({ strokePaints: [solidP(RED), solidP(BLUE, { visible: false })], dashPattern: [1] }), c), [
    { color: "#0000ff", width: 1, style: "dashed", visible: false },
    { color: "#ff0000", width: 1 },
  ]);
});

test("figStrokes: lados independientes, el mayor y aviso si difieren", () => {
  const { c, keys } = ctx();
  const out = figStrokes(node({
    strokePaints: [solidP(RED)], borderStrokeWeightsIndependent: true,
    borderTopWeight: 1, borderRightWeight: 0, borderBottomWeight: 3, borderLeftWeight: 0, dashPattern: [2],
  }), c);
  assert.deepEqual(out, [{ color: "#ff0000", width: 3, sides: ["top", "bottom"] }]);
  assert.deepEqual(keys, ["strokeSides"]);
  const same = ctx();
  assert.deepEqual(figStrokes(node({
    strokePaints: [solidP(RED)], strokeWeight: 2, borderStrokeWeightsIndependent: true,
    borderTopWeight: 2, borderRightWeight: 2, borderBottomWeight: 2, borderLeftWeight: 2,
  }), same.c), [{ color: "#ff0000", width: 2 }]);
  assert.deepEqual(same.keys, []);
});

test("figStrokes: degradado → su primer color con aviso; imagen → fuera con aviso; tope de 4", () => {
  const { c, keys } = ctx();
  assert.deepEqual(figStrokes(node({ strokePaints: [grad("GRADIENT_LINEAR"), { type: "IMAGE" }] }), c), [{ color: "#ff0000", width: 1 }]);
  assert.deepEqual(keys, ["strokeImage", "paintSimplified"]);
  const many = ctx();
  assert.equal(figStrokes(node({ strokePaints: Array.from({ length: 6 }, () => solidP(RED)) }), many.c).length, 4);
  assert.deepEqual(many.keys, ["fillsCapped"]);
});

test("figStrokeShape: remates, uniones y flechas", () => {
  assert.deepEqual(figStrokeShape(node({ strokeCap: "ROUND", strokeJoin: "BEVEL" })), { strokeCap: "round", strokeJoin: "bevel" });
  assert.deepEqual(figStrokeShape(node({ strokeCap: "NONE", strokeJoin: "MITER" })), {});
  assert.deepEqual(figStrokeShape(node({ strokeCap: "ARROW_LINES" })), { startArrow: "line", endArrow: "line" });
  assert.deepEqual(figStrokeShape(node({ strokeCap: "TRIANGLE_FILLED" })), { startArrow: "triangle", endArrow: "triangle" });
});

test("figEffects: sombras exterior e interior, invertidas, ocultas con visible:false", () => {
  const { c, keys } = ctx();
  const fx = figEffects([
    { type: "DROP_SHADOW", color: { r: 0, g: 0, b: 0, a: 0.25 }, offset: { x: 0, y: 4 }, radius: 8, spread: 2 },
    { type: "INNER_SHADOW", color: RED, offset: { x: 1, y: 1 }, radius: 0, visible: false },
  ], c.warn);
  assert.deepEqual(fx.shadows, [
    { x: 1, y: 1, blur: 0, color: "#ff0000", inset: true, visible: false },
    { x: 0, y: 4, blur: 8, spread: 2, color: "#00000040" },
  ]);
  assert.equal(fx.blur, undefined);
  assert.deepEqual(keys, []);
});

test("figEffects: desenfoques = radio / 2, acotados a 250, ocultos fuera; tope de 8 sombras", () => {
  const { c, keys } = ctx();
  assert.deepEqual(figEffects([{ type: "FOREGROUND_BLUR", radius: 10 }, { type: "BACKGROUND_BLUR", radius: 30 }], c.warn), {
    shadows: [], blur: 5, backdropBlur: 15,
  });
  assert.equal(figEffects([{ type: "FOREGROUND_BLUR", radius: 10_000 }], c.warn).blur, 250);
  assert.equal(figEffects([{ type: "FOREGROUND_BLUR", radius: 10, visible: false }], c.warn).blur, undefined);
  const ten = Array.from({ length: 10 }, (_, i) => ({ type: "DROP_SHADOW", color: RED, offset: { x: i, y: 0 }, radius: 600 }));
  const fx = figEffects(ten, c.warn);
  assert.equal(fx.shadows.length, 8);
  assert.equal(fx.shadows[0]!.x, 9);
  assert.ok(fx.shadows.every((s) => s.blur === 250));
  assert.deepEqual(keys, ["fillsCapped"]);
  figEffects([{ type: "NOISE" }], c.warn);
  assert.equal(keys[keys.length - 1], "unsupportedPaint");
});

test("figPaintProps: forma compacta (una sólida = su color) y sin claves vacías", () => {
  const { c } = ctx();
  assert.deepEqual(figPaintProps(node({ fillPaints: [solidP(RED)] }), c), { fill: "#ff0000" });
  assert.deepEqual(figPaintProps(node({}), c), {});
  const all = figPaintProps(node({
    fillPaints: [solidP(RED), solidP(BLUE, { opacity: 0.5 })], strokePaints: [solidP(RED)], strokeWeight: 2,
    effects: [{ type: "DROP_SHADOW", color: RED, offset: { x: 0, y: 1 }, radius: 2 }, { type: "FOREGROUND_BLUR", radius: 4 }],
    blendMode: "SCREEN",
  }), c);
  assert.deepEqual(all, {
    fill: ["#0000ff80", "#ff0000"], stroke: { color: "#ff0000", width: 2 }, shadow: { x: 0, y: 1, blur: 2, color: "#ff0000" },
    blur: 2, blendMode: "screen",
  });
});
