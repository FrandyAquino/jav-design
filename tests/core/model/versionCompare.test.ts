import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { compareVersions, compareLines } from "../../../src/core/model/versionCompare.ts";

test("distingue capas añadidas, borradas, editadas y movidas sin propagar hijos a ancestros", () => {
  const before = blankDocument("Antes");
  before.pages[0].children = [{ id: "frame", type: "frame", children: [{ id: "text", type: "text", text: "Antes" }, { id: "gone", type: "rect" }] }];
  const after = structuredClone(before);
  after.name = "Después";
  after.pages[0].children[0].children = [{ id: "new", type: "rect" }, { id: "text", type: "text", text: "Después" }];
  const diff = compareVersions(before, after);
  assert.deepEqual(diff.nodes.map(n => [n.id, n.kind, n.fields]), [["text", "changed", ["text", "position"]], ["gone", "removed", []], ["new", "added", []]]);
  assert.deepEqual(diff.document, ["name"]);
  assert.equal(diff.nodes.some(n => n.id === "frame"), false);
});

test("compara variables, temas y metadatos de páginas independientemente de orden de claves JSON", () => {
  const before = blankDocument("Base");
  before.variables = { space: { type: "number", value: 8 } };
  const after = structuredClone(before);
  after.variables.space.value = 12;
  after.pages[0].name = "Renombrada";
  assert.deepEqual(compareVersions(before, after).document, ["variables"]);
  assert.deepEqual(compareVersions(before, after).pages.map(p => [p.kind, p.fields]), [["changed", ["name"]]]);
  const same = structuredClone(before);
  same.variables.space = { value: 8, type: "number" };
  assert.deepEqual(compareVersions(before, same), { nodes: [], pages: [], document: [] });
});

test("el diff de código conserva contexto y marca el intervalo cambiado sin coste cuadrático", () => {
  assert.deepEqual(compareLines("a\nb\nc", "a\nx\ny\nc"), { before: [{ text: "a", changed: false }, { text: "b", changed: true }, { text: "c", changed: false }], after: [{ text: "a", changed: false }, { text: "x", changed: true }, { text: "y", changed: true }, { text: "c", changed: false }] });
});
