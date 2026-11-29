import assert from "node:assert/strict";
import { test } from "node:test";
import { clipColumns } from "../../../../src/editor/features/canvas/columnClip.ts";
import { apply, invert, nodeMatrix } from "../../../../src/core/model/transform.ts";

test("columnas: recorte por eje y scrollports anidados rotados", () => {
  const screen = [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 300 }, { x: 0, y: 300 }];
  const box = { cx: 150, cy: 150, w: 100, h: 80, m: nodeMatrix({ rotation: 30 }) };
  const clipped = clipColumns(screen, box, true, true);
  assert.equal(clipped.length, 4);
  for (const p of clipped) {
    const local = apply(invert(box.m), { x: p.x - box.cx, y: p.y - box.cy });
    assert.ok(Math.abs(local.x) <= 50.000001 && Math.abs(local.y) <= 40.000001);
  }
  const narrow = clipColumns(clipped, { cx: 150, cy: 150, w: 40, h: 300, m: [1, 0, 0, 1] }, true, false);
  assert.ok(narrow.length >= 4 && narrow.every((p) => p.x >= 130 && p.x <= 170));
  assert.deepEqual(clipColumns(screen, { ...box, cx: 1000 }, true, true), []);
  assert.deepEqual(clipColumns(screen, { ...box, m: [1, 0, 0, 1] }, false, false), screen);
});
