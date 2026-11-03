import assert from "node:assert/strict";
import { test } from "node:test";
import { parseNodeInput, parseUpdateProps, validateDocument } from "../../../src/core/model/schema.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { locate } from "../../../src/core/model/tree.ts";

test("iconSet: enum de tres familias con su mensaje", () => {
  for (const set of ["lucide", "material", "phosphor"]) assert.equal(parseNodeInput({ type: "icon", icon: "x", iconSet: set }).iconSet, set);
  assert.throws(() => parseNodeInput({ type: "icon", icon: "x", iconSet: "ph" }), /iconSet inválido: usa "lucide", "material" o "phosphor"/);
  assert.throws(() => parseNodeInput({ type: "icon", icon: "x", iconSet: 3 }), /iconSet inválido/);
  // null en un parche quita la clave (así el editor elige Lucide).
  assert.equal(parseUpdateProps({ iconSet: null }).iconSet, null);
});

test("iconSet vale en overrides de instancias", () => {
  const { doc } = applyOps(blankDocument("Ov"), [
    { op: "insert", node: { id: "c", type: "frame", reusable: true, children: [{ id: "glyph", type: "icon", icon: "house" }] } },
    { op: "insert", node: { id: "inst", type: "instance", ref: "c", overrides: { glyph: { icon: "house", iconSet: "phosphor" } } } },
  ]);
  assert.deepEqual(locate(doc, "inst")!.node.overrides, { glyph: { icon: "house", iconSet: "phosphor" } });
  assert.throws(
    () => applyOps(doc, [{ op: "update", id: "inst/glyph", props: { iconSet: "fa" } }]),
    /iconSet inválido/,
  );
  const cleared = applyOps(doc, [{ op: "update", id: "inst/glyph", props: { iconSet: null } }]).doc;
  assert.equal(Object.hasOwn(locate(cleared, "inst")!.node.overrides!.glyph, "iconSet"), false);
});

test("documento sin iconSet intacto", () => {
  const { doc } = applyOps(blankDocument("Legado"), [{ op: "insert", node: { id: "i", type: "icon", icon: "arrow-right" } }]);
  const node = locate(doc, "i")!.node;
  assert.equal(Object.hasOwn(node, "iconSet"), false);
  const valid = validateDocument(JSON.parse(JSON.stringify(doc)));
  assert.deepEqual(valid, doc);
});
