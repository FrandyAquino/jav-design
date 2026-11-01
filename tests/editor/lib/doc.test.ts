import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { isAbsolute, positionWithin } from "../../../src/editor/lib/doc.ts";

test("positionWithin: relativo al contenedor, dividido por zoom y redondeado", () => {
  assert.deepEqual(positionWithin({ left: 150, top: 80 }, { left: 100, top: 100 }, 0.5), { x: 100, y: -40 });
  assert.deepEqual(positionWithin({ left: 10.4, top: 0 }, { left: 0, top: 0 }, 0), { x: 10, y: 0 });
});

test("isAbsolute: el contenido de un slot mira el layout de su frame slot (spec 030)", () => {
  const doc = applyOps(blankDocument("Slots"), [
    {
      op: "insert",
      node: {
        type: "frame",
        id: "card",
        reusable: true,
        width: 240,
        height: 300,
        layout: "vertical",
        children: [
          { type: "frame", id: "body", width: 240, height: 120, layout: "vertical", slot: {} },
          { type: "frame", id: "free", width: 240, height: 120, slot: {} },
        ],
      },
    },
    { op: "insert", node: { type: "frame", id: "screen", x: 600, y: 0, width: 400, height: 800, layout: "vertical", children: [{ type: "instance", id: "c1", ref: "card" }] } },
    { op: "insert", parent: "c1/body", node: { type: "rect", id: "flow", width: 10, height: 10 } },
    { op: "insert", parent: "c1/body", node: { type: "rect", id: "abs", width: 10, height: 10, absolute: true, x: 2, y: 2 } },
    { op: "insert", parent: "c1/free", node: { type: "rect", id: "loose", width: 10, height: 10, x: 4, y: 4 } },
  ]).doc;
  // Slot con auto layout: en flujo, salvo `absolute`; slot libre: X/Y (aunque la instancia esté en un auto layout).
  assert.equal(isAbsolute(doc, "flow"), false);
  assert.equal(isAbsolute(doc, "abs"), true);
  assert.equal(isAbsolute(doc, "loose"), true);
  // Lo de siempre: la instancia en un auto layout, en flujo; internos de instancia, nunca; la raíz, libre.
  assert.equal(isAbsolute(doc, "c1"), false);
  assert.equal(isAbsolute(doc, "c1/body"), false);
  assert.equal(isAbsolute(doc, "screen"), true);
  assert.equal(isAbsolute(doc, "nada"), false);
});
