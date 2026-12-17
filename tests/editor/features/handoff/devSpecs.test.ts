import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavNode } from "../../../../src/core/model/types.ts";
import { DEV_MAX_CHILDREN, devSpecs } from "../../../../src/editor/features/handoff/devSpecs.ts";

test("devSpecs lee medidas, gap, radio, relleno y borde del nodo", () => {
  const node: JavNode = {
    id: "row", type: "frame", width: 941, height: 34, gap: 10, padding: [0, 12], radius: 8, fill: "#ffffff", stroke: { color: "#e8e8e9", width: 1 },
    children: [{ id: "a", type: "frame" }, { id: "b", type: "text", text: "/" }],
  };
  assert.deepEqual(devSpecs(node), {
    size: "941 × 34", padding: "0 12", gap: "10", radius: "8", fill: "#ffffff", stroke: "1 #e8e8e9",
    children: [{ id: "a", text: false }, { id: "b", text: true }],
  });
});

test("devSpecs usa «—» sin gap, relleno ni borde, y nombra tamaños no numéricos", () => {
  const specs = devSpecs({ id: "t", type: "frame", width: "fill", height: "hug" } as JavNode);
  assert.equal(specs.size, "relleno × auto");
  assert.equal(specs.gap, "—");
  assert.equal(specs.radius, "0");
  assert.equal(specs.fill, "—");
  assert.equal(specs.stroke, "—");
});

test("devSpecs limita los hijos dibujados en la caja", () => {
  const children = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, type: "frame" as const }));
  assert.equal(devSpecs({ id: "p", type: "frame", children }).children.length, DEV_MAX_CHILDREN);
});

test("devSpecs conserva los tokens que no resuelve y nunca muestra 0 por un valor desconocido", () => {
  assert.equal(devSpecs({ id: "a", type: "frame", padding: "$space" }).padding, "$space");
  assert.equal(devSpecs({ id: "b", type: "frame", padding: [8, "$space"] }).padding, "8 $space");
  assert.equal(devSpecs({ id: "c", type: "frame", gap: "$gap", radius: "$r" }).gap, "$gap");
  assert.equal(devSpecs({ id: "d", type: "frame", radius: "$r" }).radius, "$r");
  assert.equal(devSpecs({ id: "e", type: "frame", padding: [1, 2, 3, {} as unknown as number] }).padding, "1 2 3 ?");
});

test("devSpecs resuelve tokens con el resolutor del documento (modos efectivos)", () => {
  const vars: Record<string, unknown> = { $space: 16, $gap: "12", $broken: undefined };
  const resolve = (v: unknown) => (typeof v === "string" ? vars[v] : v);
  const specs = devSpecs({ id: "a", type: "frame", padding: [8, "$space"], gap: "$gap", radius: "$broken", width: "$space" } as unknown as JavNode, resolve);
  assert.equal(specs.padding, "8 16");
  assert.equal(specs.gap, "12");
  assert.equal(specs.radius, "$broken");
  assert.equal(specs.size, "16 × auto");
});
