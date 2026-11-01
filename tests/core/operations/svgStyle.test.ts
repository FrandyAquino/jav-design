import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSvgCss } from "../../../src/core/operations/svgStyle.ts";

test("el límite de reglas también cuenta los selectores de una lista", () => {
  const counters = { styleRules: false };
  const selectors = Array.from({ length: 600 }, (_, i) => `.clase${i}`).join(",");
  const rules = parseSvgCss(`${selectors} { fill: red }`, counters);
  assert.equal(rules.length, 500);
  assert.equal(counters.styleRules, true);
});
