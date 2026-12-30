import assert from "node:assert/strict";
import { test } from "node:test";
import { glideEnded, glideOffset, releaseVelocity, trackPan, type PanSample } from "../../../../src/editor/features/canvas/panInertia.ts";

const drag = (pxPerMs: number, ms: number): PanSample[] => {
  let out: PanSample[] = [];
  for (let t = 0; t <= ms; t += 8) out = trackPan(out, { x: t * pxPerMs, y: 0, t });
  return out;
};

test("un arrastre rápido deja velocidad; uno lento, parado o de un clic, no", () => {
  const fast = drag(1, 200);
  assert.ok(Math.abs(releaseVelocity(fast, 204)!.x - 1) < 0.01);
  assert.equal(releaseVelocity(fast, 320), null);
  assert.equal(releaseVelocity(drag(0.1, 200), 204), null);
  assert.equal(releaseVelocity([{ x: 0, y: 0, t: 0 }], 1), null);
  assert.equal(releaseVelocity(drag(40, 200), 204)!.x, 4);
});

test("la inercia avanza siempre menos y termina", () => {
  assert.equal(glideOffset(1, 0), 0);
  assert.ok(glideOffset(1, 100) - glideOffset(1, 0) > glideOffset(1, 200) - glideOffset(1, 100));
  assert.equal(glideEnded(1, 100), false);
  assert.equal(glideEnded(4, 2000), true);
});
