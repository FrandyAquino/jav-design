import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSvgColor, parseSvgCss, toHex } from "../../../src/core/operations/svgStyle.ts";
import { svgToNode } from "../../../src/core/operations/svgImport.ts";

test("los iconos de trazo conservan los colores CSS lab D50 y su alfa", () => {
  for (const [css, hex] of [
    ["lab(2.75381% 0 0)", "#0A0A0A"],
    ["lab(48.496% 0 0)", "#737373"],
    ["lab(7.78201% -.0000149012 0)", "#171717"],
    ["lab(50% 0 0)", "#777777"],
    ["lab(54.2917 80.8125 69.8851 / 50%)", "#FF000080"],
    ["lab(54.2917% 64.65% 55.90808%)", "#FF0000"],
  ] as const) assert.equal(toHex(parseSvgColor(css)!, 1), hex);
  const result = svgToNode('<svg viewBox="0 0 24 24" fill="none" stroke="lab(50% 0 0)"><path d="M2 2L22 22"/></svg>');
  assert.deepEqual(result.warnings, []);
  assert.equal((result.node.children?.[0]?.stroke as { color: string }).color, "#777777");
});

test("el límite de reglas también cuenta los selectores de una lista", () => {
  const counters = { styleRules: false };
  const selectors = Array.from({ length: 600 }, (_, i) => `.clase${i}`).join(",");
  const rules = parseSvgCss(`${selectors} { fill: red }`, counters);
  assert.equal(rules.length, 500);
  assert.equal(counters.styleRules, true);
});

test("colores modernos de getComputedStyle (oklch/oklab/color(srgb)) se entienden: el trazo de un icono no se pierde", () => {
  const near = (c: readonly number[] | null, want: readonly number[]) => {
    assert.ok(c);
    want.forEach((w, i) => assert.ok(Math.abs(c[i]! - w) < 1.5, `canal ${i}: ${c[i]} ≠ ${w}`));
  };
  near(parseSvgColor("oklch(64% 0 0)"), [140, 140, 140, 1]);
  near(parseSvgColor("oklch(1 0 0 / 50%)"), [255, 255, 255, 0.5]);
  near(parseSvgColor("oklab(0 0 0)"), [0, 0, 0, 1]);
  near(parseSvgColor("color(srgb 1 0 0)"), [255, 0, 0, 1]);
  assert.equal(parseSvgColor("oklch(nope)"), null);
  assert.equal(parseSvgColor("color(display-p3 1 0 0)"), null);
  // Icono tipo Lucide copiado de una web con tokens en oklch: el trazo llega computado así.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="oklch(0.7 0.02 285)" stroke-width="2"><path d="m6 9 6 6 6-6" fill="none" stroke="oklch(0.7 0.02 285)" stroke-width="2px"/></svg>`;
  const r = svgToNode(svg);
  assert.deepEqual(r.warnings, []);
  const path = (r.node as { children: { stroke?: { color: string } }[] }).children[0]!;
  assert.match(path.stroke?.color ?? "", /^#[0-9A-F]{6}$/);
});
