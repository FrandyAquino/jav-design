import assert from "node:assert/strict";
import { test } from "node:test";
import { matchSlideLayers, interpolateSlide } from "../../../src/core/render/slideTransition.ts";
import type { JavNode } from "../../../src/core/model/types.ts";
const node = (id: string, name: string, props: Partial<JavNode> = {}): JavNode => ({ id, name, type: "rect", x: 0, width: 100, height: 100, ...props });
const root = (id: string, children: JavNode[]): JavNode => node(id, id, { type: "frame", children });
test("matching único: id, ruta y nombre; ambiguos e incompatibles no se emparejan", () => {
  const a = root("a", [node("same", "Antes"), node("a1", "Título"), node("a2", "Duplicado"), node("a3", "Duplicado"), node("a4", "Tipo")]);
  const b = root("b", [node("same", "Después"), node("b1", "Título"), node("b2", "Duplicado"), node("b3", "Tipo", { type: "text" })]);
  assert.deepEqual([...matchSlideLayers(a, b)], [["a", "b"], ["same", "same"], ["a1", "b1"]]);
});
test("Smart interpola geometría y pintura sin mutar ni cambiar contenido incompatible", () => {
  const a = root("a", [node("x", "Caja", { x: 20, fill: "#000000" })]);
  const b = root("b", [node("y", "Caja", { x: 100, fill: "#ffffff", width: 200 })]);
  const before = JSON.stringify([a, b]);
  const mid = interpolateSlide(b, a, matchSlideLayers(b, a), .5);
  assert.equal(mid.children?.[0]?.x, 60);
  assert.equal(mid.children?.[0]?.width, 150);
  assert.equal(mid.children?.[0]?.fill, "#808080");
  assert.equal(JSON.stringify([a, b]), before);
  assert.deepEqual(interpolateSlide(b, a, matchSlideLayers(b, a), 1), b);
});

test("rutas únicas desambiguan nombres repetidos y no inventan identidad sin nombre", () => {
  const a = root("a", [node("g1", "Uno", { type: "frame", children: [node("a1", "Label")] }), node("g2", "Dos", { type: "frame", children: [node("a2", "Label")] }), node("unnamed1", "")]);
  const b = root("b", [node("g3", "Dos", { type: "frame", children: [node("b2", "Label")] }), node("g4", "Uno", { type: "frame", children: [node("b1", "Label")] }), node("unnamed2", "")]);
  const pairs = matchSlideLayers(a, b);
  assert.equal(pairs.get("a1"), "b1");
  assert.equal(pairs.get("a2"), "b2");
  assert.equal(pairs.has("unnamed1"), false);
});

test("layout incompatible conserva el subárbol completo para fundirlo", () => {
  const a = root("a", [node("a1", "Caja", { x: 0 })]);
  const b = root("b", [node("b1", "Caja", { x: 100 })]);
  a.layout = "horizontal"; b.layout = "vertical";
  assert.deepEqual(interpolateSlide(b, a, matchSlideLayers(b, a), .5), b);
});

test("bordes sólidos y opacidad se interpolan; contenido y trazados no se inventan", () => {
  const a = root("a", [node("x", "Texto", { type: "text", text: "Antes", opacity: .2, stroke: { color: "#000", width: 2 } })]);
  const b = root("b", [node("y", "Texto", { type: "text", text: "Después", opacity: .8, stroke: { color: "#fff", width: 6 } })]);
  const out = interpolateSlide(b, a, matchSlideLayers(b, a), .5).children![0]!;
  assert.equal(out.text, "Después");
  assert.equal(out.opacity, .5);
  assert.deepEqual(out.stroke, { color: "#808080", width: 4 });
});

test("no interpola hijos al cambiar su padre o el layout del padre", () => {
  const a = root("a", [node("g1", "Grupo", { type: "frame", layout: "horizontal", children: [node("same", "Caja")] })]);
  const b = root("b", [node("g2", "Grupo", { type: "frame", layout: "vertical", children: [node("same", "Caja", { x: 100 })] })]);
  assert.equal(matchSlideLayers(a, b).has("same"), false);
});

test("auto layout conserva el renderer e interpola gap/padding; reordenar se funde", () => {
  const a = root("a", [node("a1", "Uno"), node("a2", "Dos")]);
  const b = root("b", [node("b1", "Uno"), node("b2", "Dos")]);
  a.layout = b.layout = "horizontal";
  a.gap = 10; b.gap = 30; a.padding = 0; b.padding = 40;
  const pairs = matchSlideLayers(b, a);
  const mid = interpolateSlide(b, a, pairs, .5);
  assert.equal(mid.gap, 20); assert.equal(mid.padding, 20);
  b.children!.reverse();
  assert.equal(matchSlideLayers(a, b).size, 0);
});
