import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../src/core/library/starter.ts";
import { applyOps } from "../../src/core/operations/ops.ts";
import { colorVariableName, mergeSwatches, pageColors, pageFonts, replaceColorOps } from "../../src/editor/lib/pageStyles.ts";

function doc() {
  const start = blankDocument("Estilos");
  start.variables["ink"] = { type: "color", value: "#14131A" };
  return applyOps(start, [
    { op: "insert", node: { id: "card", type: "frame", fill: "#F4F3EF", stroke: { color: "#F4F3EF", width: 1 }, children: [
      { id: "t1", type: "text", text: "Hola", color: "$ink", fontSize: 24, fontWeight: 700 },
      { id: "t2", type: "text", text: "Adiós", color: "$ink" },
      { id: "t3", type: "text", text: "Otra", color: "$ink" },
    ] } },
  ]).doc;
}

test("colores de la página: sueltos primero, con sus usos por propiedad; luego variables resueltas", () => {
  const d = doc();
  const colors = pageColors(d, d.pages[0]!);
  assert.deepEqual(colors.map((c) => c.value), ["#F4F3EF", "$ink"]);
  assert.equal(colors[1]!.resolved, "#14131A");
  assert.deepEqual(colors[0]!.uses, [{ id: "card", prop: "fill" }, { id: "card", prop: "stroke" }]);
});

test("tipografía de la página agrupa familia, tamaño y peso con valores por defecto", () => {
  const d = doc();
  const fonts = pageFonts(d, d.pages[0]!);
  assert.deepEqual(fonts.map((f) => [f.family, f.size, f.weight, f.ids.length]), [["Inter", 16, 400, 2], ["Inter", 24, 700, 1]]);
});

test("crear variable desde un color suelto: nombre libre y ops que conservan el borde", () => {
  const d = doc();
  const literal = pageColors(d, d.pages[0]!)[0]!;
  const name = colorVariableName(d, "#F4F3EF");
  assert.equal(name, "color.f4f3ef");
  d.variables[name] = { type: "color", value: "#F4F3EF" };
  assert.equal(colorVariableName(d, "#F4F3EF"), "color.f4f3ef-2");
  const ops = replaceColorOps(d, literal, name);
  assert.deepEqual(ops, [{ op: "update", id: "card", props: { fill: "$color.f4f3ef", stroke: { color: "$color.f4f3ef", width: 1 } } }]);
  const after = applyOps(d, ops).doc;
  assert.deepEqual(pageColors(after, after.pages[0]!).map((c) => c.value), ["$ink", "$color.f4f3ef"]);
});

test("mergeSwatches une el mismo color escrito distinto y no ofrece hex para transparentes", () => {
  const d = blankDocument("Hex");
  const after = applyOps(d, [
    { op: "insert", node: { id: "a", type: "rect", fill: "#fff" } },
    { op: "insert", node: { id: "b", type: "rect", fill: "#FFFFFF" } },
    { op: "insert", node: { id: "c", type: "rect", fill: "transparent" } },
  ]).doc;
  const hexOf = (css: string) => (css.toLowerCase() === "#fff" || css === "#FFFFFF" ? "#FFFFFF" : null);
  const merged = mergeSwatches(pageColors(after, after.pages[0]!), hexOf);
  assert.deepEqual(merged.map((m) => [m.hex, m.uses.map((u) => u.id)]), [["#FFFFFF", ["a", "b"]], [null, ["c"]]]);
});
