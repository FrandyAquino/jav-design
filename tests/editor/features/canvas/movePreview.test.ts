import assert from "node:assert/strict";
import { test } from "node:test";
import { movePreview } from "../../../../src/editor/features/canvas/movePreview.ts";
import type { Mat2 } from "../../../../src/core/model/transform.ts";

const box = { x: 0, y: 0, w: 10, h: 10 };
const item = { id: "a", x: 0, y: 0, toParent: [1, 0, 0, 1] as Mat2 };
test("píxeles: conserva fracciones al desactivar y redondea solo ejes sin imán", () => {
  assert.deepEqual(movePreview([item], box, [], null, 12.3, 24.7, 1, false).patches.a, { x: 12.3, y: 24.7 });
  assert.deepEqual(movePreview([item], box, [], null, 12.3, 24.7, 1, true).patches.a, { x: 12, y: 25 });
  const targets = { xs: [{ v: 12.25, r: box }], ys: [] };
  assert.deepEqual(movePreview([item], box, [], targets, 12.3, 24.7, 1, true).patches.a, { x: 12.25, y: 25 });
});
test("movimiento dentro de padre girado: vector local y prioridades de pantalla", () => {
  const rotated = { ...item, toParent: [0, -1, 1, 0] as Mat2 };
  const targets = { xs: [{ v: 12.25, r: box }], ys: [] };
  assert.deepEqual(movePreview([rotated], box, [], targets, 12.3, 24.7, 1, true).patches.a, { x: 25, y: -12.25 });
  const angled = { ...item, toParent: [Math.SQRT1_2, -Math.SQRT1_2, Math.SQRT1_2, Math.SQRT1_2] as Mat2 };
  const result = movePreview([angled], box, [], targets, 12.3, 24.7, 1, true);
  assert.ok(Math.abs((result.patches.a.x! - result.patches.a.y!) * Math.SQRT1_2 - 12.25) < 1e-8);
});
