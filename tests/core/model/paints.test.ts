import assert from "node:assert/strict";
import { test } from "node:test";
import {
  colorUses,
  compactFill,
  compactShadows,
  compactStrokes,
  isCssGradient,
  paintsOf,
  replaceColor,
  shadowsOf,
  stopsOf,
  strokesOf,
} from "../../../src/core/model/paints.ts";
import type { GradientPaint, Paint, PaintProps } from "../../../src/core/model/types.ts";

test("paintsOf: string, objeto, lista y ausente", () => {
  assert.deepEqual(paintsOf(undefined), []);
  assert.deepEqual(paintsOf("#fff"), [{ type: "solid", color: "#fff" }]);
  const lin: Paint = { type: "linear", stops: ["#000", "#fff"] };
  assert.deepEqual(paintsOf(lin), [lin]);
  assert.deepEqual(paintsOf(["$a", lin]), [{ type: "solid", color: "$a" }, lin]);
});

test("stopsOf reparte los strings y ordena estable por posición", () => {
  const p: GradientPaint = { type: "linear", stops: ["#a", "#b", "#c"] };
  assert.deepEqual(stopsOf(p), [
    { color: "#a", position: 0 },
    { color: "#b", position: 0.5 },
    { color: "#c", position: 1 },
  ]);
  const mixed: GradientPaint = { type: "radial", stops: [{ color: "#x", position: 0.8 }, { color: "#y", position: 0.2 }, { color: "#z", position: 0.2 }] };
  assert.deepEqual(stopsOf(mixed).map((s) => s.color), ["#y", "#z", "#x"]);
});

test("strokesOf y shadowsOf", () => {
  assert.deepEqual(strokesOf(undefined), []);
  assert.deepEqual(strokesOf({ color: "#000", width: 1 }), [{ color: "#000", width: 1 }]);
  assert.equal(strokesOf([{ color: "#000", width: 1 }, { color: "#fff", width: 2 }]).length, 2);
  assert.deepEqual(shadowsOf({ x: 0, y: 1, blur: 2, color: "#000" }), [{ x: 0, y: 1, blur: 2, color: "#000" }]);
  assert.deepEqual(shadowsOf(null), []);
});

test("compactFill: la forma más compacta y sin valores neutros", () => {
  assert.equal(compactFill([]), null);
  assert.equal(compactFill([{ type: "solid", color: "#fff", opacity: 1, blendMode: "normal", visible: true }]), "#fff");
  assert.deepEqual(compactFill([{ type: "solid", color: "#fff", opacity: 0.5 }]), [{ type: "solid", color: "#fff", opacity: 0.5 }]);
  assert.deepEqual(compactFill([{ type: "solid", color: "#fff", visible: false }]), [{ type: "solid", color: "#fff", visible: false }]);
  assert.deepEqual(
    compactFill([
      { type: "linear", angle: 180, center: [0.5, 0.5], stops: ["#000", "#fff"] },
      { type: "solid", color: "#111" },
      { type: "image", src: "a.png", fit: "cover" },
      { type: "angular", angle: 0, stops: ["#000", "#fff"] },
      { type: "radial", size: [0.5, 0.5], stops: ["#000", "#fff"] },
    ]),
    [
      { type: "linear", stops: ["#000", "#fff"] },
      "#111",
      { type: "image", src: "a.png" },
      { type: "angular", stops: ["#000", "#fff"] },
      { type: "radial", stops: ["#000", "#fff"] },
    ],
  );
  const input: Paint[] = [{ type: "solid", color: "#fff", opacity: 1 }];
  compactFill(input);
  assert.deepEqual(input, [{ type: "solid", color: "#fff", opacity: 1 }]);
});

test("compactStrokes y compactShadows", () => {
  assert.equal(compactStrokes([]), null);
  assert.deepEqual(compactStrokes([{ color: "#000", width: 1, align: "inside", style: "solid", visible: true }]), { color: "#000", width: 1 });
  assert.deepEqual(compactStrokes([{ color: "#000", width: 1 }, { color: "#fff", width: 2, align: "outside" }]), [
    { color: "#000", width: 1 },
    { color: "#fff", width: 2, align: "outside" },
  ]);
  assert.equal(compactShadows([]), null);
  assert.deepEqual(compactShadows([{ x: 0, y: 1, blur: 2, color: "#000", inset: false, visible: true }]), { x: 0, y: 1, blur: 2, color: "#000" });
  assert.equal((compactShadows([{ x: 0, y: 1, blur: 2, color: "#000" }, { x: 0, y: 1, blur: 2, color: "#000", inset: true }]) as unknown[]).length, 2);
});

test("isCssGradient", () => {
  assert.ok(isCssGradient("linear-gradient(#000, #fff)"));
  assert.ok(isCssGradient("Conic-Gradient(#000, #fff)"));
  assert.ok(!isCssGradient("#fff"));
});

const NODE: PaintProps & { color?: string } = {
  fill: ["#111", { type: "solid", color: "$a" }, { type: "linear", stops: ["#222", { color: "#333", position: 1 }] }, { type: "image", src: "x.png" }],
  stroke: [{ color: "#444", width: 1 }, { color: "#111", width: 2 }],
  shadow: { x: 0, y: 1, blur: 2, color: "#555" },
  color: "#666",
};

test("colorUses encuentra rellenos, paradas, bordes, sombras y color con su ruta", () => {
  assert.deepEqual(colorUses(NODE), [
    { prop: "fill", path: [0], value: "#111" },
    { prop: "fill", path: [1, "color"], value: "$a" },
    { prop: "fill", path: [2, "stops", 0], value: "#222" },
    { prop: "fill", path: [2, "stops", 1, "color"], value: "#333" },
    { prop: "stroke", path: [0, "color"], value: "#444" },
    { prop: "stroke", path: [1, "color"], value: "#111" },
    { prop: "shadow", path: ["color"], value: "#555" },
    { prop: "color", path: [], value: "#666" },
  ]);
  assert.deepEqual(colorUses({ fill: "#fff", stroke: { color: "#000", width: 1 } }), [
    { prop: "fill", path: [], value: "#fff" },
    { prop: "stroke", path: ["color"], value: "#000" },
  ]);
});

test("replaceColor cambia solo posiciones de color y no muta la entrada", () => {
  const before = structuredClone(NODE.fill);
  const out = replaceColor(NODE.fill, "#111", "$ink");
  assert.deepEqual(NODE.fill, before);
  assert.deepEqual(out, ["$ink", { type: "solid", color: "$a" }, { type: "linear", stops: ["#222", { color: "#333", position: 1 }] }, { type: "image", src: "x.png" }]);
  assert.deepEqual(replaceColor("#fff", "#fff", "$a"), "$a");
  // «color» también es un nombre CSS válido: blendMode y type no se tocan.
  assert.deepEqual(replaceColor({ type: "solid", color: "color", blendMode: "color" }, "color", "$a"), { type: "solid", color: "$a", blendMode: "color" });
  assert.deepEqual(replaceColor({ color: "top", width: 1, sides: ["top"] }, "top", "$a"), { color: "$a", width: 1, sides: ["top"] });
});
