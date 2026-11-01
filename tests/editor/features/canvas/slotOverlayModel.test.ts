import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import { applyOps } from "../../../../src/core/operations/ops.ts";
import {
  SLOT_MARK_CAP,
  slotIdOf,
  slotMarks,
  slotNameOf,
  type SlotMeasure,
} from "../../../../src/editor/features/canvas/slotOverlayModel.ts";

const idle = { selection: [] as string[], hover: null, interact: false };
const m = (over: Partial<SlotMeasure>): SlotMeasure => ({ id: "c1/body", name: "Cuerpo", empty: true, w: 200, h: 100, inside: false, ...over });

test("slot vacío: caja con etiqueta a ≥ 72 × 24, solo caja hasta 24 × 16, nada más pequeño", () => {
  assert.deepEqual(slotMarks([m({})], idle), [{ id: "c1/body", kind: "empty", label: "Cuerpo", labelMax: 192 }]);
  assert.deepEqual(slotMarks([m({ w: 72, h: 24 })], idle), [{ id: "c1/body", kind: "empty", label: "Cuerpo", labelMax: 64 }]);
  assert.deepEqual(slotMarks([m({ w: 71.5, h: 40 })], idle), [{ id: "c1/body", kind: "empty", label: null, labelMax: 0 }]);
  assert.deepEqual(slotMarks([m({ w: 200, h: 23 })], idle), [{ id: "c1/body", kind: "empty", label: null, labelMax: 0 }]);
  assert.deepEqual(slotMarks([m({ w: 24, h: 16 })], idle), [{ id: "c1/body", kind: "empty", label: null, labelMax: 0 }]);
  assert.deepEqual(slotMarks([m({ w: 23, h: 40 })], idle), []);
  assert.deepEqual(slotMarks([m({ w: 40, h: 15 })], idle), []);
});

test("slot con contenido: contorno solo con la instancia o lo de dentro activo", () => {
  const full = m({ empty: false });
  assert.deepEqual(slotMarks([full], idle), []);
  assert.deepEqual(slotMarks([full], { ...idle, selection: ["c1"] }), [{ id: "c1/body", kind: "outline" }]);
  assert.deepEqual(slotMarks([full], { ...idle, hover: "c1" }), [{ id: "c1/body", kind: "outline" }]);
  assert.deepEqual(slotMarks([full], { ...idle, selection: ["c1/body"] }), [{ id: "c1/body", kind: "outline" }]);
  assert.deepEqual(slotMarks([{ ...full, inside: true }], idle), [{ id: "c1/body", kind: "outline" }]);
  // Otra instancia cuyo id empieza igual no cuenta.
  assert.deepEqual(slotMarks([full], { ...idle, selection: ["c"] }), []);
  assert.deepEqual(slotMarks([full], { ...idle, selection: ["c10"] }), []);
  // Instancia anidada expandida: la de fuera también la contiene.
  const nested = m({ id: "outer/inner/body", empty: false });
  assert.deepEqual(slotMarks([nested], { ...idle, selection: ["outer"] }), [{ id: "outer/inner/body", kind: "outline" }]);
});

test("Interactuar: nada; y como mucho 200 slots", () => {
  assert.deepEqual(slotMarks([m({}), m({ id: "c1/x", empty: false, inside: true })], { ...idle, interact: true }), []);
  const many = Array.from({ length: SLOT_MARK_CAP + 50 }, (_, i) => m({ id: `c${i}/body` }));
  assert.equal(SLOT_MARK_CAP, 200);
  assert.equal(slotMarks(many, idle).length, 200);
});

test("slotIdOf y slotNameOf: id del slot en su componente y su nombre", () => {
  const doc = applyOps(blankDocument("Slots"), [
    {
      op: "insert",
      node: {
        type: "frame",
        id: "card",
        name: "Tarjeta",
        reusable: true,
        width: 200,
        height: 200,
        children: [
          { type: "frame", id: "card-body", name: "Cuerpo\nlargo", width: 200, height: 100, slot: {} },
          { type: "frame", id: "card-anon", width: 200, height: 100, slot: {} },
        ],
      },
    },
    { op: "insert", node: { type: "instance", id: "c1", ref: "card", x: 400, y: 0 } },
  ]).doc;
  assert.equal(slotIdOf("card-body"), "card-body");
  assert.equal(slotIdOf("c1/card-body"), "card-body");
  assert.equal(slotIdOf("a/b/card-body"), "card-body");
  assert.equal(slotNameOf(doc, "card-body"), "Cuerpo largo");
  assert.equal(slotNameOf(doc, "c1/card-body"), "Cuerpo largo");
  assert.equal(slotNameOf(doc, "c1/card-anon"), "card-anon");
  assert.equal(slotNameOf(doc, "c1/perdido"), "perdido");
});
