import assert from "node:assert/strict";
import { test } from "node:test";
import { EMPTY_FRAME_MARGIN, frameCamera } from "../../../../src/editor/features/canvas/emptyFrameCamera.ts";

const box = { x: -720, y: -450, width: 1440, height: 900 };

test("aleja lo justo para que el frame quepa con margen y lo centra", () => {
  const view = { w: 1416, h: 832 };
  const camera = frameCamera(box, view, 1);
  assert.equal(camera.zoom, Math.min((1416 - EMPTY_FRAME_MARGIN * 2) / 1440, (832 - EMPTY_FRAME_MARGIN * 2) / 900));
  assert.equal(camera.x, view.w / 2);
  assert.equal(camera.y, view.h / 2);
});

test("nunca acerca por encima del zoom actual", () => {
  assert.equal(frameCamera(box, { w: 4000, h: 3000 }, 0.5).zoom, 0.5);
});

test("un viewport diminuto no da zoom negativo: se queda en el mínimo", () => {
  assert.ok(frameCamera(box, { w: 100, h: 100 }, 1).zoom > 0);
});
