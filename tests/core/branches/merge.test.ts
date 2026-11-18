import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { cloneDocumentData } from "../../../src/core/model/clone.ts";
import { mergeBranch } from "../../../src/core/branches/merge.ts";

function fixture() {
  const base = blankDocument("Original");
  base.pages[0]!.children = [{ id: "a", type: "rect", name: "A", x: 0, y: 0, width: 100, height: 100, fill: "#ffffff" }, { id: "b", type: "rect", name: "B", x: 0, y: 0, width: 100, height: 100 }];
  return { base, source: cloneDocumentData(base), branch: cloneDocumentData(base) };
}
test("merges distinct properties without changing original name or inputs", () => {
  const { base, source, branch } = fixture();
  source.pages[0]!.children[0]!.x = 40;
  branch.pages[0]!.children[0]!.fill = "#ff0000";
  branch.name = "Branch";
  const r = mergeBranch(base, source, branch);
  assert.deepEqual(r.conflicts, []);
  assert.equal(r.document!.name, "Original");
  assert.equal(r.document!.pages[0]!.children[0]!.x, 40);
  assert.equal(r.document!.pages[0]!.children[0]!.fill, "#ff0000");
  assert.equal(base.pages[0]!.children[0]!.x, 0);
  assert.equal(source.pages[0]!.children[0]!.fill, "#ffffff");
});
test("same-property divergence is explicit and produces no document", () => {
  const { base, source, branch } = fixture();
  source.pages[0]!.children[0]!.x = 20;
  branch.pages[0]!.children[0]!.x = 30;
  const r = mergeBranch(base, source, branch);
  assert.equal(r.document, null); assert.deepEqual(r.conflicts, ["nodes.a.x"]);
});
test("deletion versus modification conflicts", () => {
  const { base, source, branch } = fixture();
  source.pages[0]!.children.shift(); branch.pages[0]!.children[0]!.x = 20;
  const r = mergeBranch(base, source, branch);
  assert.equal(r.document, null); assert.ok(r.conflicts.includes("nodes.a"));
});
test("incompatible sibling order is not silently guessed", () => {
  const { base, source, branch } = fixture();
  source.pages[0]!.children.reverse();
  branch.pages[0]!.children.push({ id: "c", type: "rect", name: "C", width: 10, height: 10 });
  const r = mergeBranch(base, source, branch);
  assert.equal(r.document, null); assert.ok(r.conflicts.some((c) => c.endsWith("children")));
});
test("new dangling component reference blocks merge", () => {
  const { base, source, branch } = fixture();
  base.pages[0]!.children[0]!.reusable = true;
  source.pages[0]!.children = [source.pages[0]!.children[1]!];
  branch.pages[0]!.children[0]!.reusable = true;
  branch.pages[0]!.children[1] = { id: "b", type: "instance", name: "Instance", ref: "a" };
  const r = mergeBranch(base, source, branch);
  assert.equal(r.document, null);
  assert.ok(r.conflicts.length);
});
test("independent edits to different pages merge by identity", () => {
  const { base } = fixture();
  base.pages.push({ id: "other", name: "Other", children: [] });
  const source = cloneDocumentData(base), branch = cloneDocumentData(base);
  source.pages[0]!.name = "Source page"; branch.pages[1]!.name = "Branch page";
  const r = mergeBranch(base, source, branch);
  assert.deepEqual(r.document!.pages.map((p) => p.name), ["Source page", "Branch page"]);
});
test("brand metadata and style tokens cannot merge partially across writers", () => {
  const { base, source, branch } = fixture();
  base.variables["brand.guide.encoding"] = { type: "string", value: "base" };
  source.variables["brand.guide.encoding"] = { type: "string", value: "changed" };
  branch.variables["brand.guide.encoding"] = { type: "string", value: "base" };
  branch.variables["style.primary"] = { type: "color", value: "#ff0000" };
  const r = mergeBranch(base, source, branch);
  assert.equal(r.document, null);
  assert.deepEqual(r.conflicts, ["guía de marca, tokens de estilo y eje Modo"]);
});
