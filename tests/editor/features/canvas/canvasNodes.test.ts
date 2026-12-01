import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import { pick, pickForDrag } from "../../../../src/editor/features/canvas/canvasNodes.ts";

test("un frame raíz seleccionado se arrastra entero; un clic aún puede elegir su hijo", () => {
  const doc = blankDocument("Selección");
  doc.pages[0]!.children = [{ id: "frame", type: "frame", children: [{ id: "child", type: "rect" }] }];
  assert.equal(pick(doc, ["frame", "child"], ["frame"], false), "child");
  assert.deepEqual(pickForDrag(doc, ["frame", "child"], ["frame"], false, false), { id: "frame", clickTarget: "child" });
  assert.deepEqual(pickForDrag(doc, ["frame"], ["frame"], false, false), { id: "frame" });
  assert.deepEqual(pickForDrag(doc, ["frame", "child"], [], false, false), { id: "child" });
  assert.deepEqual(pickForDrag(doc, ["frame", "child"], ["frame"], true, false), { id: "child" });
  assert.deepEqual(pickForDrag(doc, ["frame", "child"], ["frame"], false, true), { id: "child" });
});
