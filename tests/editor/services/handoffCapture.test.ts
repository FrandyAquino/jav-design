import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { handoffRoot } from "../../../src/editor/services/handoffCapture.ts";

test("la referencia conserva la caja de un hijo y el perfil sin modificar la escena", () => {
  const doc = blankDocument("Vista");
  const page = doc.pages[0]!;
  page.children = [
    {
      id: "root",
      type: "frame",
      responsive: { enabled: true },
      width: 1280,
      height: "hug",
      children: [{ type: "frame", id: "card", width: 200, breakpoints: { tablet: { width: 140 }, mobile: { width: 80 } } }],
    },
    { id: "aside", type: "frame", width: 444 },
  ];
  const before = JSON.stringify(doc);
  for (const [w, expected] of [
    [390, 80],
    [767, 80],
    [768, 140],
    [820, 140],
    [1023, 140],
    [1024, 200],
    [1280, 200],
  ] as const) {
    const projected = handoffRoot(doc, page.id, "card", w);
    assert.equal(projected.width, w);
    assert.equal(projected.children![0]!.width, expected);
  }
  assert.equal(handoffRoot(doc, page.id, "aside", 444).width, 444);
  assert.throws(() => handoffRoot(doc, page.id, "aside", 390), /fijo/);
  assert.throws(() => handoffRoot(doc, page.id, "inexistente", 390));
  assert.equal(JSON.stringify(doc), before);
});
