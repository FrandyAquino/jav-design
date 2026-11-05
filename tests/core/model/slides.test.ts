import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { slidesOf } from "../../../src/core/model/slides.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";

function deck() {
  const base = blankDocument("Deck");
  const page = base.pages[0]!.id;
  const doc = applyOps(base, [
    { op: "insert", node: { type: "frame", id: "s1", name: "Portada", x: 0, y: 0, width: 1920, height: 1080, children: [{ type: "frame", id: "s1-box", width: 100, height: 100, children: [{ type: "text", id: "s1-title", text: "Hola" }] }] } },
    { op: "insert", node: { type: "rect", id: "loose", x: 0, y: 2000, width: 50, height: 50 } },
    { op: "insert", node: { type: "frame", id: "planning-note", note: true, width: 200, height: 200 } },
    { op: "insert", node: { type: "frame", id: "hidden", x: 2000, y: 0, width: 800, height: 600, visible: false } },
    { op: "insert", node: { type: "frame", id: "s2", x: 4000, y: 0, layout: "vertical", width: 800 } },
    { op: "insert", node: { type: "frame", id: "s3", name: "  ", x: 6000, y: 0, width: 640, height: 480 } },
  ]).doc;
  return { doc, page };
}

test("slidesOf: raíces frame visibles en el orden de page.children, con nombre o id y tamaño numérico", () => {
  const { doc, page } = deck();
  const slides = slidesOf(doc, page);
  assert.deepEqual(
    slides.map((s) => [s.id, s.name, s.index, s.width, s.height]),
    [
      ["s1", "Portada", 0, 1920, 1080],
      ["s2", "s2", 1, 800, 720],
      ["s3", "s3", 2, 640, 480],
    ],
  );
  assert.deepEqual(slidesOf(doc, "no-existe"), []);
  assert.deepEqual(slidesOf(blankDocument("Vacío"), blankDocument("Vacío").pages[0]!.id), []);
});
