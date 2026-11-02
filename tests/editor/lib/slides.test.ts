import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { moveSlideOp, slideIndexOf, slidesOf, startSlide, stepSlide } from "../../../src/editor/lib/slides.ts";

function deck() {
  const base = blankDocument("Deck");
  const page = base.pages[0]!.id;
  const doc = applyOps(base, [
    { op: "insert", node: { type: "frame", id: "s1", name: "Portada", x: 0, y: 0, width: 1920, height: 1080, children: [{ type: "frame", id: "s1-box", width: 100, height: 100, children: [{ type: "text", id: "s1-title", text: "Hola" }] }] } },
    { op: "insert", node: { type: "rect", id: "loose", x: 0, y: 2000, width: 50, height: 50 } },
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

test("startSlide: la diapositiva seleccionada, la que contiene la selección o la primera", () => {
  const { doc, page } = deck();
  const slides = slidesOf(doc, page);
  assert.equal(startSlide(doc, slides, []), 0);
  assert.equal(startSlide(doc, slides, ["s3"]), 2);
  assert.equal(startSlide(doc, slides, ["s1-title"]), 0);
  assert.equal(startSlide(doc, slides, ["loose", "s2"]), 1);
  assert.equal(startSlide(doc, slides, ["hidden"]), 0);
  assert.equal(startSlide(doc, slides, ["fantasma"]), 0);
  // Id dentro de una instancia: cuenta la instancia (y su raíz).
  const withInst = applyOps(doc, [
    { op: "insert", node: { type: "frame", id: "cmp", reusable: true, x: 9000, width: 10, height: 10, children: [{ type: "rect", id: "cmp-r", width: 5, height: 5 }] } },
    { op: "insert", parent: "s3", node: { type: "instance", id: "i1", ref: "cmp" } },
  ]).doc;
  const slides2 = slidesOf(withInst, page);
  assert.equal(startSlide(withInst, slides2, ["i1/cmp-r"]), 2);
  assert.equal(slideIndexOf(withInst, slides2, "i1/cmp-r"), 2);
  assert.equal(slideIndexOf(withInst, slides2, "loose"), -1);
});

test("stepSlide: acotado a [0, count-1], sin dar la vuelta", () => {
  assert.equal(stepSlide(0, 1, 3), 1);
  assert.equal(stepSlide(2, 1, 3), 2);
  assert.equal(stepSlide(0, -1, 3), 0);
  assert.equal(stepSlide(1, 10, 3), 2);
  assert.equal(stepSlide(1, -10, 3), 0);
  assert.equal(stepSlide(5, 0, 0), 0);
});

test("moveSlideOp: reordena entre diapositivas con un move válido para applyOps", () => {
  const { doc, page } = deck();
  const slides = slidesOf(doc, page);
  assert.equal(moveSlideOp(doc, page, slides, 1, 1), null);
  assert.equal(moveSlideOp(doc, page, slides, 0, 9), null);
  const order = (from: number, to: number) => {
    const op = moveSlideOp(doc, page, slides, from, to);
    assert.ok(op);
    return slidesOf(applyOps(doc, [op]).doc, page).map((s) => s.id);
  };
  assert.deepEqual(order(0, 2), ["s2", "s3", "s1"]);
  assert.deepEqual(order(2, 0), ["s3", "s1", "s2"]);
  assert.deepEqual(order(0, 1), ["s2", "s1", "s3"]);
  assert.deepEqual(order(2, 1), ["s1", "s3", "s2"]);
});
