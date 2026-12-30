import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, invert, nodeMatrix } from "../../../../src/core/model/transform.ts";
import { boxToLocal, drawnShape, penNode, toLocal } from "../../../../src/editor/features/canvas/penModel.ts";

// Frame de 200 × 100 girado 90° con el centro en (500, 300).
const m = nodeMatrix({ rotation: 90 });
const target = { parent: "f", origin: { x: 450, y: 200 }, flow: false, turn: { m: invert(m), center: { x: 500, y: 300 }, half: { x: 100, y: 50 } } };
const world = (x: number, y: number) => { const v = apply(m, { x: x - 100, y: y - 50 }); return { x: 500 + v.x, y: 300 + v.y }; };

test("dentro de un frame girado, lo dibujado cae bajo el puntero", () => {
  const p = toLocal(target, world(30, 40));
  assert.ok(Math.abs(p.x - 30) < 1e-9 && Math.abs(p.y - 40) < 1e-9);
  const c = world(60, 50), at = boxToLocal(target, { x: c.x - 10, y: c.y - 5, w: 20, h: 10 });
  assert.ok(Math.abs(at.x - 50) < 1e-9 && Math.abs(at.y - 45) < 1e-9);
});

test("el trazo de la pluma y sus manejadores usan la orientación del frame", () => {
  const node = penNode(null, [{ points: [{ ...world(10, 10), out: [0, 20] }, world(110, 10)] }], target) as { x: number; width: number; paths?: { points: { out?: [number, number] }[] }[] };
  assert.ok(Math.abs(node.x - 10) < 0.01 && Math.abs(node.width - 100) < 0.01, JSON.stringify(node));
  const out = node.paths![0]!.points[0]!.out!;
  assert.ok(Math.abs(out[0] - 20) < 1e-6 && Math.abs(out[1]) < 1e-6);
});

test("sin giro, una línea se coloca como siempre", () => {
  const line = drawnShape(null, { tool: "line", start: { x: 110, y: 220 }, current: { x: 210, y: 220 }, parent: "f", origin: { x: 100, y: 200 }, flow: false }, { shift: false, alt: false }, 1) as { x: number; y: number };
  assert.deepEqual([line.x, line.y], [10, 20]);
});
