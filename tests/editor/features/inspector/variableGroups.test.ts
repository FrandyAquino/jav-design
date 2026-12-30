import assert from "node:assert/strict";
import { test } from "node:test";
import { barWidth, collectionsOf, formatNumber, groupMax, groupRows, groupSummary, scaleKind, unitOf, varPath, type Entry } from "../../../../src/editor/features/inspector/variableGroups.ts";

const num = (name: string, value: number): Entry => [name, { type: "number", value }];

test("varPath: colección, grupo y etiqueta como en Pen ha4WG · Estado 9", () => {
  assert.deepEqual(varPath("jav.text.size.h1"), { collection: "jav.text", group: "text.size", label: "size.h1" });
  assert.deepEqual(varPath("jav.text.size.h1.alt"), { collection: "jav.text", group: "text.size", label: "size.h1.alt" });
  assert.deepEqual(varPath("jav.brand.primary"), { collection: "jav.brand", group: "brand", label: "primary" });
  assert.deepEqual(varPath("radius.sm"), { collection: "radius", group: "radius", label: "sm" });
  assert.deepEqual(varPath("accent"), { collection: "", group: "", label: "accent" });
});

test("collectionsOf: recuento por colección, alfabético y «sin colección» al final", () => {
  const entries = [num("jav.text.size.h1", 40), num("accent", 1), num("jav.text.size.h2", 32), num("radius.sm", 4)];
  assert.deepEqual(collectionsOf(entries), [
    { name: "jav.text", count: 2 },
    { name: "radius", count: 1 },
    { name: "", count: 1 },
  ]);
});

test("groupRows: conserva el orden del documento (la escala de mayor a menor no se reordena)", () => {
  const rows = [num("jav.text.size.display", 56), num("jav.text.tracking.tight", -0.8), num("jav.text.size.h1", 40)];
  assert.deepEqual(
    groupRows(rows).map((g) => [g.key, g.rows.map(([n]) => n)]),
    [
      ["text.size", ["jav.text.size.display", "jav.text.size.h1"]],
      ["text.tracking", ["jav.text.tracking.tight"]],
    ],
  );
});

test("groupRows: el mismo grupo de dos colecciones no se mezcla y la cabecera dice de cuál es", () => {
  const rows = [num("jav.radius.sm", 4), num("radius.sm", 8), num("jav.radius.lg", 16), num("jav.space.sm", 4)];
  assert.deepEqual(
    groupRows(rows).map((g) => [g.title, g.key, g.rows.map(([n]) => n)]),
    [
      ["jav.radius", "radius", ["jav.radius.sm", "jav.radius.lg"]],
      ["radius", "radius", ["radius.sm"]],
      ["space", "space", ["jav.space.sm"]],
    ],
  );
});

test("barWidth: proporcional al mayor del grupo (56 → 38 px, 40 → 27, 12 → 8) y nunca menos de 2", () => {
  const max = groupMax([num("a", 56), num("b", 12)]);
  assert.equal(max, 56);
  assert.deepEqual([56, 40, 14, 12].map((v) => barWidth(v, max)), [38, 27, 10, 8]);
  assert.equal(barWidth(0, max), 2);
  assert.equal(barWidth(5, 0), 2);
});

test("groupSummary: abierto, el recuento; plegado y numérico, también el rango", () => {
  const weights = [400, 500, 600, 700, 800].map((v, i) => num(`w${i}`, v));
  assert.equal(groupSummary(weights, true), "5");
  assert.equal(groupSummary(weights, false), "5 · 400–800");
  assert.equal(groupSummary([num("l", 1.5)], false), "1");
  assert.equal(groupSummary([num("a", -0.8), num("b", 0.6)], false), "2 · -0,8–0,6");
  assert.equal(groupSummary([num("a", 1), ["b", { type: "string", value: "x" }]], false), "2");
});

test("formatNumber, unitOf y scaleKind", () => {
  assert.equal(formatNumber(-0.8), "-0,8");
  assert.equal(formatNumber(1440), "1440");
  assert.equal(unitOf("jav.text.size.h1"), "px");
  assert.equal(unitOf("jav.text.weight.bold"), "");
  assert.equal(unitOf("jav.text.leading.body"), "");
  assert.equal(scaleKind("text.tracking", "number"), "tracking");
  assert.equal(scaleKind("text.weight", "number"), "weight");
  assert.equal(scaleKind("text.size", "number"), "bar");
  assert.equal(scaleKind("text.size", "color"), "none");
});
