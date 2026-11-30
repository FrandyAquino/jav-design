import assert from "node:assert/strict";
import { test } from "node:test";
import { createPenCtx } from "../../../src/core/pen/penShared.ts";
import { parsePenSizing, penBoxSize, penFrameLayout, penPadding, penPlacement, penSize } from "../../../src/core/pen/penLayout.ts";
import { penToPasteNode } from "../../../src/core/pen/penConvert.ts";

const ctx = createPenCtx(() => {});

test("penLayout: tamaños y respaldos", () => {
  assert.deepEqual(parsePenSizing("fill_container(540)", ctx), { kind: "fill_container", fallback: 540 });
  assert.deepEqual(parsePenSizing(" fit_content ( 80 ) ", ctx), { kind: "fit_content", fallback: 80 });
  assert.deepEqual(parsePenSizing(-5, ctx), { kind: "fixed", value: 0 });
  assert.deepEqual(parsePenSizing(1e12, ctx), { kind: "fixed", value: 100_000 });
  assert.equal(parsePenSizing("fill_container(abc", ctx)?.kind, "fill_container");
  assert.equal(parsePenSizing("auto", ctx), undefined);
  assert.equal(parsePenSizing("x".repeat(100), ctx), undefined);
  assert.equal(penSize("fill_container", true, ctx), "fill");
  assert.equal(penSize("fill_container(120)", false, ctx), 120);
  assert.equal(penSize("fill_container", false, ctx), undefined);
  assert.equal(penSize("fit_content(50)", true, ctx), "hug");
  // Un absoluto dentro de un layout no llena: usa el respaldo.
  assert.deepEqual(penBoxSize({ width: "fill_container(200)", height: "fill_container", layoutPosition: "absolute" }, "vertical", ctx), { w: 200, h: undefined });
  assert.deepEqual(penBoxSize({ width: "fill_container(200)" }, "vertical", ctx), { w: "fill", h: undefined });
});

test("penLayout: posición solo para libres y absolutos", () => {
  assert.deepEqual(penPlacement({ x: 5, y: 6 }, "horizontal", ctx), {});
  assert.deepEqual(penPlacement({ x: 5, y: 6, layoutPosition: "absolute" }, "vertical", ctx), { absolute: true, x: 5, y: 6 });
  assert.deepEqual(penPlacement({ x: 5 }, "none", ctx), { x: 5, y: 0 });
  assert.deepEqual(penPlacement({ y: 2 }, null, ctx), { x: 0, y: 2 });
});

test("penLayout: padding 1/2/4, negativos a 0, formas inválidas fuera", () => {
  assert.equal(penPadding(8, ctx), 8);
  assert.deepEqual(penPadding([4, 8], ctx), [4, 8]);
  assert.deepEqual(penPadding([1, 2, 3, -4], ctx), [1, 2, 3, 0]);
  assert.equal(penPadding([1, 2, 3], ctx), undefined);
  assert.equal(penPadding("x", ctx), undefined);
});

test("penLayout: defaults de Pen explícitos (horizontal, fit, start) y alineaciones", () => {
  const d = penFrameLayout({}, undefined, undefined, ctx);
  assert.deepEqual(d, { layout: "horizontal", width: 0, height: 0 });
  const f = penFrameLayout({ layout: "vertical", gap: 6, padding: [8, 12], alignItems: "center", justifyContent: "space_around", clip: true, children: [{ type: "text", content: "a" }] }, undefined, undefined, ctx);
  assert.deepEqual(f, { layout: "vertical", padding: [8, 12], gap: 6, align: "center", justify: "around", width: "hug", height: "hug", clip: true });
  const sb = penFrameLayout({ justifyContent: "space_between", alignItems: "start", children: [{ type: "text", content: "a" }] }, 300, undefined, ctx);
  assert.deepEqual([sb.justify, sb.align, sb.width], ["between", undefined, 300]);
  assert.equal(penFrameLayout({ clip: "$nada" }, 10, 10, ctx).clip, undefined);
});

test("penLayout: fit_content no cuenta ocultos, absolutos ni fill; respaldo si nadie cuenta", () => {
  const kids = [
    { type: "rectangle", width: 10, height: 20 },
    { type: "rectangle", width: 30, height: 5 },
    { type: "rectangle", width: 500, height: 500, enabled: false },
    { type: "rectangle", width: 400, height: 400, layoutPosition: "absolute" },
    { type: "frame", width: "fill_container", height: 1 },
  ];
  // Hay un hijo fill en el ancho: Pen no lo cuenta, así que se calcula (suma + gaps + padding); el alto abraza.
  const h = penFrameLayout({ gap: 4, padding: [2, 3], children: kids }, undefined, undefined, ctx);
  assert.deepEqual([h.width, h.height], [10 + 30 + 4 * 2 + 6, "hug"]);
  const v = penFrameLayout({ layout: "vertical", children: kids }, undefined, undefined, ctx);
  assert.deepEqual([v.width, v.height], [30, "hug"]);
  // Sin hijos que cuenten: el respaldo, o el padding.
  const empty = penFrameLayout({ width: "fit_content(80)", padding: 6, children: [kids[2], kids[3]] }, "hug", "hug", ctx);
  assert.deepEqual([empty.width, empty.height], [80, 12]);
  // Frame libre: fit_content(N) o la caja de los hijos.
  const free = penFrameLayout({ layout: "none", children: [{ type: "rectangle", x: 4, y: 6, width: 10, height: 10 }] }, undefined, undefined, ctx);
  assert.deepEqual([free.width, free.height], [14, 16]);
  assert.equal(penFrameLayout({ layout: "none", width: "fit_content(90)" }, "hug", undefined, ctx).width, 90);
  // Textos y frames de contenido desconocido: abraza.
  assert.equal(penFrameLayout({ children: [{ type: "text", content: "a" }, { type: "frame", width: "fill_container" }] }, undefined, undefined, ctx).width, "hug");
});

test("penLayout: árbol completo con opacidad, enabled, absolutos y tema", () => {
  const { node } = penToPasteNode([{
    type: "frame", width: 400, height: 300, opacity: 0.5, theme: { mode: "dark" }, children: [
      { type: "frame", layoutPosition: "absolute", x: 10, y: 20, width: "fill_container(50)", children: [] },
      { type: "text", content: "oculto", enabled: false, x: 99 },
      { type: "frame", layout: "none", children: [{ type: "rectangle", x: 3, y: 4, width: 5, height: 6 }] },
    ],
  }], { x: 0, y: 0 });
  assert.deepEqual([node.layout, node.opacity], ["horizontal", 0.5]);
  const [abs, hidden, free] = node.children!;
  assert.deepEqual([abs!.absolute, abs!.x, abs!.y, abs!.width, abs!.height], [true, 10, 20, 50, 0]);
  assert.deepEqual([hidden!.visible, hidden!.x], [false, undefined]);
  assert.deepEqual([free!.layout, free!.width, free!.height, free!.children![0]!.x], ["none", 8, 10, 3]);
});
