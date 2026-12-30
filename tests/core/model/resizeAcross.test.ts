import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, HANDLES, nodeMatrix, resizeAcross, resizeBox, type Box, type Handle } from "../../../src/core/model/transform.ts";

const start: Box = { x: 100, y: 50, w: 80, h: 40 };
const free = { absolute: true, round: (v: number) => v };
const sign = (h: Handle) => ({ x: h.includes("w") ? -1 : h.includes("e") ? 1 : 0, y: h.includes("n") ? -1 : h.includes("s") ? 1 : 0 });

test("sin pasar del borde opuesto es `resizeBox`; en auto layout nunca cruza", () => {
  for (const h of HANDLES) assert.deepEqual(resizeAcross(start, {}, h, { x: 10, y: -5 }, free), { patch: resizeBox(start, {}, h, { x: 10, y: -5 }, free), crossed: { x: false, y: false } });
  assert.deepEqual(resizeAcross(start, {}, "e", { x: -200, y: 0 }, { absolute: false }), { patch: { width: 1 }, crossed: { x: false, y: false } });
});

test("al cruzar crece hacia el otro lado con el borde opuesto fijo", () => {
  assert.deepEqual(resizeAcross(start, {}, "e", { x: -110, y: 0 }, free), { patch: { x: 70, width: 30 }, crossed: { x: true, y: false } });
  assert.deepEqual(resizeAcross(start, {}, "w", { x: 110, y: 0 }, free), { patch: { x: 180, width: 30 }, crossed: { x: true, y: false } });
  assert.deepEqual(resizeAcross(start, {}, "se", { x: -100, y: -100 }, free), { patch: { x: 80, y: -10, width: 20, height: 60 }, crossed: { x: true, y: true } });
  assert.deepEqual(resizeAcross(start, {}, "e", { x: -90, y: 0 }, { ...free, fromCenter: true }), { patch: { x: 90, width: 100 }, crossed: { x: true, y: false } });
});

test("girada o volteada: la esquina arrastrada queda bajo el puntero y la opuesta no se mueve", () => {
  for (const t of [{ rotation: 30 }, { rotation: -75, flipX: true }, { flipY: true }]) {
    const m = nodeMatrix(t);
    const corner = (b: Box, sx: number, sy: number) => { const p = apply(m, { x: (sx * b.w) / 2, y: (sy * b.h) / 2 }); return [b.x + b.w / 2 + p.x, b.y + b.h / 2 + p.y]; };
    for (const h of ["nw", "ne", "se", "sw"] as const) {
      const s = sign(h), local = { x: -s.x * 130, y: -s.y * 90 };
      const { patch, crossed } = resizeAcross(start, t, h, apply(m, local), free);
      const box = { x: patch.x!, y: patch.y!, w: patch.width!, h: patch.height! };
      assert.deepEqual(crossed, { x: true, y: true });
      const near = (a: number[], b: number[]) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]!) < 1e-6, `${h} ${JSON.stringify(t)} ${a} ${b}`));
      // El ancla ahora es la esquina del lado del tirador; la que sigue al puntero, la contraria.
      near(corner(box, s.x, s.y), corner(start, -s.x, -s.y));
      const from = corner(start, s.x, s.y), moved = apply(m, local);
      near(corner(box, -s.x, -s.y), [from[0]! + moved.x, from[1]! + moved.y]);
    }
  }
});

test("con Mayús, cruzar una esquina no da un salto: manda el mismo eje antes y después", () => {
  const box: Box = { x: 0, y: 0, w: 100, h: 100 }, at = (x: number) => resizeAcross(box, {}, "se", { x, y: 75 }, { ...free, keepRatio: true }).patch;
  for (let x = -90; x >= -180; x--) {
    const a = at(x), b = at(x - 1);
    assert.ok(Math.abs(a.width! - b.width!) <= 1.001, `${x}: ${a.width} → ${b.width}`);
  }
});
