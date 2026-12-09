import assert from "node:assert/strict";
import { test } from "node:test";
import { boxShadows, effectCss, fillCss, gradientCss, outlineCss, paintLayerCss, paintPreviewCss } from "../../../src/core/render/paint.ts";
import { expandInstance } from "../../../src/core/render/resolve.ts";
import { nodeLayers, nodeStyle } from "../../../src/core/render/style.ts";
import type { JavDocument, JavNode, PaintProps, ThemeAxis } from "../../../src/core/model/types.ts";

const MODO: ThemeAxis = { id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] };
const IMG = "data:image/png;base64,iVBORw0KGgo=";

function doc(children: JavNode[] = []): JavDocument {
  return {
    format: "jav",
    version: 2,
    name: "t",
    themes: [MODO],
    variables: {
      violet: { type: "color", value: "#7c5cff", axis: "modo", values: { oscuro: "#a08bff" } },
      hair: { type: "number", value: 2 },
      glass: { type: "number", value: 24 },
    },
    pages: [{ id: "p", name: "P", children }],
    meta: { createdWith: "Jav Design", createdAt: "x", updatedAt: "x" },
  };
}

/** Nodo con la forma ancha de fill/stroke/shadow (NodeProps aún declara la heredada). */
const node = (n: Omit<JavNode, "fill" | "stroke" | "shadow"> & PaintProps) => n as unknown as JavNode;
const id = (v: string) => v;
const d = doc();

test("sólida con opacidad: color-mix exacto como capa", () => {
  const s = nodeStyle(d, node({ id: "a", type: "rect", fill: { type: "solid", color: "#ff0000", opacity: 0.5 } }), "root");
  assert.equal(s.background, "linear-gradient(color-mix(in srgb, #ff0000 50%, transparent), color-mix(in srgb, #ff0000 50%, transparent))");
});

test("degradados: lineal, radial con centro y tamaño, angular con from", () => {
  assert.equal(gradientCss({ type: "linear", angle: 135, stops: ["#000", "#fff"] }, id), "linear-gradient(135deg, #000 0%, #fff 100%)");
  assert.equal(gradientCss({ type: "linear", stops: ["#000", "#fff"] }, id), "linear-gradient(180deg, #000 0%, #fff 100%)");
  assert.equal(gradientCss({ type: "linear", angle: -90, stops: ["#000", "#fff"] }, id), "linear-gradient(270deg, #000 0%, #fff 100%)");
  assert.equal(
    gradientCss({ type: "radial", center: [0.5, 0.3], size: [0.6, 1.25], stops: [{ color: "#fff", position: 1 }, { color: "#000", position: 0.25 }] }, id),
    "radial-gradient(60% 125% at 50% 30%, #000 25%, #fff 100%)",
  );
  assert.equal(gradientCss({ type: "angular", angle: 45, center: [0.25, 0.75], stops: ["#000", "#888", "#fff"] }, id), "conic-gradient(from 45deg at 25% 75%, #000 0%, #888 50%, #fff 100%)");
  assert.equal(gradientCss({ type: "linear", stops: ["#000", "#fff"] }, id, 0.4), "linear-gradient(180deg, color-mix(in srgb, #000 40%, transparent) 0%, color-mix(in srgb, #fff 40%, transparent) 100%)");
});

test("el degradado en mosaico conserva tamaño e interpolación como capa del fondo", () => {
  const paint = { type: "radial", tile: [5, 5], size: [0.7, 0.7], colorSpace: "oklab", stops: [
    { color: "#0a0a0a1c", position: 0.2 }, { color: "#00000000", position: 0.23 },
  ] } as const;
  const n = node({ id: "tarjeta", type: "rect", fill: [
    { ...paint, tile: [...paint.tile], size: [...paint.size], stops: [...paint.stops] }, "#ffffff",
  ] });
  assert.equal(fillCss(d, n, undefined, id).background,
    "radial-gradient(70% 70% at 50% 50% in oklab, #0a0a0a1c 20%, #00000000 23%) 0 0 / 5px 5px repeat border-box, linear-gradient(#ffffff, #ffffff)");
});

test("imagen en los tres ajustes; src no válido se omite", () => {
  const ok = (s: string) => s;
  assert.equal(paintLayerCss({ type: "image", src: IMG }, id, ok), `url("${IMG}") center / cover no-repeat`);
  assert.equal(paintLayerCss({ type: "image", src: IMG, fit: "contain" }, id, ok), `url("${IMG}") center / contain no-repeat`);
  assert.equal(paintLayerCss({ type: "image", src: IMG, fit: "stretch" }, id, ok), `url("${IMG}") center / 100% 100% no-repeat`);
  assert.equal(paintLayerCss({ type: "image", src: "javascript:x" }, id, () => undefined), null);
});

test("varias capas en orden, background-blend-mode y capa oculta omitida", () => {
  const n = node({
    id: "a",
    type: "rect",
    fill: [
      { type: "solid", color: "#ff0000", blendMode: "multiply" },
      { type: "solid", color: "#00ff00", visible: false },
      { type: "linear", angle: 90, stops: ["#000", "#fff"] },
    ],
  });
  const f = fillCss(d, n, undefined, id);
  assert.equal(f.background, "linear-gradient(#ff0000, #ff0000), linear-gradient(90deg, #000 0%, #fff 100%)");
  assert.equal(f.backgroundBlendMode, "multiply, normal");
  assert.equal(nodeStyle(d, n, "root").backgroundBlendMode, "multiply, normal");
});

test("una sólida en lista que es un degradado CSS va tal cual (sin opacidad)", () => {
  const f = fillCss(d, node({ id: "a", type: "rect", fill: [{ type: "solid", color: "linear-gradient(#000, #fff)", opacity: 0.5 }, "#fff"] }), undefined, id);
  assert.equal(f.background, "linear-gradient(#000, #fff), linear-gradient(#fff, #fff)");
});

test("paradas $variable se resuelven con los modos del nodo (el tema oscuro cambia el color)", () => {
  const n = node({ id: "a", type: "rect", fill: { type: "linear", stops: ["$violet", "#fff"] } });
  assert.match(String(nodeStyle(d, n, "root").background), /#7c5cff 0%/);
  assert.match(String(nodeStyle(d, n, "root", { modo: "oscuro" }).background), /#a08bff 0%/);
  assert.match(String(nodeStyle(d, { ...n, theme: { modo: "oscuro" } }, "root").background), /#a08bff 0%/);
});

test("modo capas solo con una imagen de opacidad < 1, con isolation", () => {
  const plain = node({ id: "a", type: "rect", fill: [{ type: "image", src: IMG }, "#fff"] });
  assert.equal(nodeLayers(d, plain, "root"), null);
  const n = node({ id: "b", type: "rect", fill: [{ type: "image", src: IMG, opacity: 0.5, blendMode: "screen" }, { type: "solid", color: "#ff0000", opacity: 0.5 }] });
  const s = nodeStyle(d, n, "root");
  assert.equal(s.background, undefined);
  assert.equal(s.isolation, "isolate");
  const layers = nodeLayers(d, n, "root");
  assert.deepEqual(layers, [
    { position: "absolute", inset: 0, borderRadius: "inherit", pointerEvents: "none", zIndex: -1, background: "linear-gradient(color-mix(in srgb, #ff0000 50%, transparent), color-mix(in srgb, #ff0000 50%, transparent))" },
    { position: "absolute", inset: 0, borderRadius: "inherit", pointerEvents: "none", zIndex: -1, background: `url("${IMG}") center / cover no-repeat`, opacity: 0.5, mixBlendMode: "screen" },
  ]);
  assert.equal(nodeLayers(d, node({ id: "c", type: "rect", fill: "#fff" }), "root"), null);
});

test("nodo image: su src va arriba de los rellenos en capas", () => {
  const n = node({ id: "a", type: "image", src: IMG, fit: "contain", fill: [{ type: "solid", color: "#eee" }] });
  assert.equal(nodeStyle(d, n, "root").background, `url("${IMG}") center / contain no-repeat, linear-gradient(#eee, #eee)`);
  // Forma simple: como siempre, con «Estirar» como 100% 100%.
  assert.equal(nodeStyle(d, { id: "b", type: "image", src: IMG, fit: "stretch" }, "root").backgroundSize, "100% 100%");
});

test("bordes interior, centro y exterior, con y sin lados", () => {
  const sh = (stroke: PaintProps["stroke"]) => boxShadows(d, node({ id: "a", type: "rect", stroke }), undefined, id);
  assert.deepEqual(sh([{ color: "#000", width: 2 }]), ["inset 0 0 0 2px #000"]);
  assert.deepEqual(sh([{ color: "#000", width: 2, align: "outside" }]), ["0 0 0 2px #000"]);
  assert.deepEqual(sh([{ color: "#000", width: 2, align: "center" }]), ["inset 0 0 0 1px #000", "0 0 0 1px #000"]);
  assert.deepEqual(sh([{ color: "#000", width: 2, align: "outside", sides: ["top", "bottom", "left", "right"] }]), ["0 0 0 2px #000"]);
  assert.deepEqual(sh({ color: "#000", width: 2, align: "outside", sides: ["top", "left"] }), ["0 -2px 0 0 #000", "-2px 0 0 0 #000"]);
  assert.deepEqual(sh({ color: "#000", width: 2, align: "outside", sides: ["bottom", "right"] }), ["0 2px 0 0 #000", "2px 0 0 0 #000"]);
  assert.deepEqual(sh({ color: "#000", width: 4, align: "center", sides: ["top"] }), ["inset 0 2px 0 0 #000", "0 -2px 0 0 #000"]);
  assert.deepEqual(sh({ color: "#000", width: "$hair", align: "outside" }), ["0 0 0 2px #000"]);
  assert.deepEqual(sh([{ color: "#000", width: 0, align: "outside" }, { color: "#111", width: 1, visible: false }]), []);
});

test("bordes antes que sombras; sombra interior; ocultas fuera", () => {
  const n = node({
    id: "a",
    type: "frame",
    stroke: [{ color: "#000", width: 1, align: "outside" }],
    shadow: [{ x: 0, y: 1, blur: 2, color: "#111" }, { x: 1, y: 2, blur: 3, spread: -1, color: "#222", inset: true }, { x: 0, y: 0, blur: 0, color: "#333", visible: false }],
  });
  assert.deepEqual(boxShadows(d, n, undefined, id), ["0 0 0 1px #000", "0px 1px 2px 0px #111", "inset 1px 2px 3px -1px #222"]);
  assert.equal(nodeStyle(d, n, "root").boxShadow, "0 0 0 1px #000, 0px 1px 2px 0px #111, inset 1px 2px 3px -1px #222");
});

test("discontinuo → outline con offset −W, −W/2 y 0", () => {
  const o = (align?: "inside" | "center" | "outside", style: "dashed" | "dotted" = "dashed") =>
    outlineCss(d, node({ id: "a", type: "rect", stroke: [{ color: "#000", width: 2, style, align }, { color: "#fff", width: 1 }] }), undefined, id);
  assert.deepEqual(o(), { outline: "2px dashed #000", outlineOffset: "-2px" });
  assert.deepEqual(o("center"), { outline: "2px dashed #000", outlineOffset: "-1px" });
  assert.deepEqual(o("outside", "dotted"), { outline: "2px dotted #000", outlineOffset: "0px" });
  const n = node({ id: "a", type: "rect", stroke: [{ color: "#000", width: 2, style: "dashed" }, { color: "#fff", width: 1 }] });
  const s = nodeStyle(d, n, "root");
  assert.equal(s.boxShadow, "inset 0 0 0 1px #fff");
  assert.equal(s.outline, "2px dashed #000");
  assert.equal(s.outlineOffset, "-2px");
});

test("efectos: filter, backdrop-filter con -webkit-, mix-blend-mode; blur se ajusta a 250", () => {
  const n = node({ id: "a", type: "frame", blur: 300, backdropBlur: "$glass", blendMode: "multiply" });
  assert.deepEqual(effectCss(d, n), { filter: "blur(250px)", backdropFilter: "blur(24px)", WebkitBackdropFilter: "blur(24px)", mixBlendMode: "multiply" });
  const s = nodeStyle(d, n, "root");
  assert.equal(s.filter, "blur(250px)");
  assert.equal(s.WebkitBackdropFilter, "blur(24px)");
  assert.deepEqual(effectCss(d, node({ id: "b", type: "rect", blur: 0, blendMode: "normal" })), {});
  // Un modo de fusión manipulado no entra en el CSS.
  assert.deepEqual(effectCss(d, { id: "c", type: "rect", blendMode: "x;color:red" as never }), {});
});

test("texto con fill en lista no cambia de color; con fill string sigue de reserva", () => {
  const t = (fill: PaintProps["fill"]) => nodeStyle(d, node({ id: "t", type: "text", text: "a", fill }), "root");
  assert.equal(t(["#ff0000"]).color, "#111111");
  assert.equal(t(["#ff0000"]).background, undefined);
  assert.equal(t("#ff0000").color, "#ff0000");
  assert.equal(nodeStyle(d, node({ id: "i", type: "icon", icon: "star", fill: { type: "solid", color: "#f00" } }), "root").color, "currentColor");
});

test("muestra del Inspector: la capa aunque esté oculta, con $variable resuelta", () => {
  assert.equal(paintPreviewCss(d, { type: "solid", color: "$violet", visible: false }), "linear-gradient(#7c5cff, #7c5cff)");
  assert.equal(paintPreviewCss(d, { type: "solid", color: "$violet" }, { modo: "oscuro" }), "linear-gradient(#a08bff, #a08bff)");
  assert.equal(paintPreviewCss(d, { type: "image", src: "javascript:x" }), "transparent");
});

test("instancia: blendMode, blur y backdropBlur de la instancia pasan a la raíz expandida", () => {
  const comp: JavNode = { id: "card", type: "frame", reusable: true, children: [{ id: "lbl", type: "text", text: "a" }] };
  const inst = { id: "i1", type: "instance", ref: "card", blendMode: "multiply", blur: 4, backdropBlur: 12 } as JavNode;
  const dd = doc([comp, inst]);
  const root = expandInstance(dd, inst)!;
  assert.equal(root.blendMode, "multiply");
  assert.equal(root.blur, 4);
  assert.equal(root.backdropBlur, 12);
  assert.equal(nodeStyle(dd, root, "root").mixBlendMode, "multiply");
});

test("modo capas: las sombras interiores van en una capa encima del relleno, las exteriores en el nodo", () => {
  const n = node({
    id: "i",
    type: "rect",
    fill: [{ type: "image", src: IMG, opacity: 0.5 }],
    stroke: { color: "#000000", width: 2 },
    shadow: [{ x: 0, y: 4, blur: 8, color: "#000000" }, { x: 0, y: 1, blur: 2, color: "#ffffff", inset: true }],
  });
  const s = nodeStyle(d, n, "root");
  assert.equal(s.boxShadow, "0px 4px 8px 0px #000000");
  const layers = nodeLayers(d, n, "root")!;
  assert.deepEqual(layers.at(-1), { position: "absolute", inset: 0, borderRadius: "inherit", pointerEvents: "none", zIndex: -1, boxShadow: "inset 0 0 0 2px #000000, inset 0px 1px 2px 0px #ffffff" });
});
