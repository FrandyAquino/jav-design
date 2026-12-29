import assert from "node:assert/strict";
import { test } from "node:test";
import { layerRowStateSuffix } from "../../../../src/editor/features/layers/layerRowLabel.ts";

const n = (p: Record<string, unknown>) => ({ id: "x", ...p }) as unknown as Parameters<typeof layerRowStateSuffix>[0];
const flags = { agent: false };

test("tipo de la capa", () => {
  assert.equal(layerRowStateSuffix(n({ type: "frame" }), flags), ", frame");
  assert.equal(layerRowStateSuffix(n({ type: "text" }), flags), ", texto");
  assert.equal(layerRowStateSuffix(n({ type: "instance", ref: "c" }), flags), ", instancia");
  assert.equal(layerRowStateSuffix(n({ type: "frame", reusable: true }), flags), ", componente");
});

test("máscara, oculta, bloqueada y editada por un agente", () => {
  assert.equal(layerRowStateSuffix(n({ type: "rect", mask: true }), flags), ", rectángulo, máscara");
  assert.equal(layerRowStateSuffix(n({ type: "rect", visible: false }), flags), ", rectángulo, oculta");
  assert.equal(layerRowStateSuffix(n({ type: "rect", locked: true }), flags), ", rectángulo, bloqueada");
  assert.equal(layerRowStateSuffix(n({ type: "ellipse" }), { agent: true }), ", elipse, editada por un agente");
});

test("combinaciones en orden fijo: tipo, máscara, oculta, bloqueada, agente", () => {
  assert.equal(
    layerRowStateSuffix(n({ type: "frame", mask: true, visible: false, locked: true }), { agent: true }),
    ", frame, máscara, oculta, bloqueada, editada por un agente",
  );
  assert.equal(layerRowStateSuffix(n({ type: "frame", reusable: true, locked: true }), flags), ", componente, bloqueada");
});

test("conjunto de variantes", () => {
  assert.equal(layerRowStateSuffix(n({ type: "frame", children: [], variantSet: { axes: [] } }), flags), ", conjunto de variantes");
});
