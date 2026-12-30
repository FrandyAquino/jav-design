import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import { siblingSelection } from "../../../../src/editor/features/canvas/selectionNav.ts";

test("Tab elige la hermana siguiente en el orden de Capas (la de encima primero), salta ocultas y bloqueadas y da la vuelta", () => {
  const doc = blankDocument("Tab");
  doc.pages[0]!.children = [{ id: "f", type: "frame", children: [
    { id: "a", type: "rect" }, { id: "b", type: "rect", visible: false }, { id: "c", type: "rect" }, { id: "d", type: "rect", locked: true }, { id: "e", type: "rect" },
  ] }];
  // Capas: e, d, c, b, a.
  assert.equal(siblingSelection(doc, ["e"], false), "c");
  assert.equal(siblingSelection(doc, ["c"], false), "a");
  assert.equal(siblingSelection(doc, ["a"], false), "e", "da la vuelta");
  assert.equal(siblingSelection(doc, ["e"], true), "a");
  assert.equal(siblingSelection(doc, ["a", "c"], false), null);
  assert.equal(siblingSelection(doc, ["btn/label"], false), null);
  assert.equal(siblingSelection(doc, ["f"], false), null, "sin hermanas");
});
