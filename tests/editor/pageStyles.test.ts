import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../src/core/library/starter.ts";
import { applyOps } from "../../src/core/operations/ops.ts";
import type { JavNode } from "../../src/core/model/types.ts";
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
  assert.deepEqual(colors[0]!.uses, [{ id: "card", prop: "fill", value: "#F4F3EF" }, { id: "card", prop: "stroke", value: "#F4F3EF" }]);
});

test('muchas capas del mismo color conservan usos y orden sin duplicar capas ni propiedades', () => {
  const d = blankDocument('Muchos colores');
  d.pages[0]!.children = Array.from({ length: 10000 }, (_, i): JavNode => ({ id: `same-${i}`, type: 'rect', fill: '#fff', stroke: { color: '#fff', width: 1 } }));
  // Incluso una entrada repetida con el mismo id conserva la semántica previa del deduplicado.
  d.pages[0]!.children.push(d.pages[0]!.children[0]!);
  const colors = pageColors(d, d.pages[0]!);
  assert.equal(colors.length, 1);
  assert.equal(colors[0]!.uses.length, 20000);
  assert.deepEqual(colors[0]!.uses.slice(0, 2), [{ id: 'same-0', prop: 'fill', value: '#fff' }, { id: 'same-0', prop: 'stroke', value: '#fff' }]);
  assert.equal(colors[0]!.uses.at(-1)!.id, 'same-9999');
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

test("012: colores de paradas, bordes en lista y sombras aparecen con sus usos", () => {
  const d = applyOps(blankDocument("Capas"), [
    { op: "insert", node: { id: "card", type: "frame",
      fill: ["#AA0000", { type: "linear", stops: ["#AA0000", { color: "#00BB00", position: 1 }] }, { type: "image", src: "data:image/png;base64,AAAA" }],
      stroke: [{ color: "#0000CC", width: 1 }, { color: "#AA0000", width: 2, align: "outside" }],
      shadow: [{ x: 0, y: 1, blur: 2, color: "#0000CC" }, { x: 0, y: 4, blur: 8, color: "rgba(0,0,0,0.2)", inset: true }] } },
  ]).doc;
  const colors = pageColors(d, d.pages[0]!);
  const uses = Object.fromEntries(colors.map((c) => [c.value, c.uses.map((u) => u.prop)]));
  assert.deepEqual(uses, { "#AA0000": ["fill", "stroke"], "#0000CC": ["stroke", "shadow"], "#00BB00": ["fill"], "rgba(0,0,0,0.2)": ["shadow"] });
});

test("012: reemplazar por variable reescribe solo ese literal en toda la prop", () => {
  const d = applyOps(blankDocument("Capas"), [
    { op: "insert", node: { id: "card", type: "frame",
      fill: ["#AA0000", { type: "linear", stops: ["#AA0000", "#00BB00"] }],
      stroke: [{ color: "#0000CC", width: 1 }, { color: "#AA0000", width: 2 }],
      shadow: { x: 0, y: 1, blur: 2, color: "#AA0000" } } },
  ]).doc;
  const red = pageColors(d, d.pages[0]!).find((c) => c.value === "#AA0000")!;
  const ops = replaceColorOps(d, red, "rojo");
  assert.deepEqual(ops, [{ op: "update", id: "card", props: {
    fill: ["$rojo", { type: "linear", stops: ["$rojo", "#00BB00"] }],
    stroke: [{ color: "#0000CC", width: 1 }, { color: "$rojo", width: 2 }],
    shadow: { x: 0, y: 1, blur: 2, color: "$rojo" },
  } }]);
  d.variables["rojo"] = { type: "color", value: "#AA0000" };
  applyOps(d, ops);
});

test("012: al unir muestras, cada uso reemplaza su propio literal", () => {
  const d = applyOps(blankDocument("Hex"), [
    { op: "insert", node: { id: "a", type: "rect", fill: "#fff", stroke: { color: "#FFFFFF", width: 1 } } },
  ]).doc;
  const merged = mergeSwatches(pageColors(d, d.pages[0]!), () => "#FFFFFF");
  assert.equal(merged.length, 1);
  assert.deepEqual(replaceColorOps(d, merged[0]!, "blanco"), [{ op: "update", id: "a", props: { fill: "$blanco", stroke: { color: "$blanco", width: 1 } } }]);
});
