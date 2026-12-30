import assert from "node:assert/strict";
import { test } from "node:test";
import { BAR_SPACE, fitWebFrame, frameOnScreen, HIDDEN, liveViewRect } from "../../../../src/editor/features/canvas/webFrameModel.ts";

const viewport = { x: 240, y: 48, w: 1000, h: 800 };

test("frameOnScreen sigue la cámara y la caja del lienzo", () => {
  assert.deepEqual(frameOnScreen({ x: 100, y: 50, w: 390, h: 844 }, { x: 10, y: 20, zoom: 0.5 }, viewport), { x: 240 + 10 + 50, y: 48 + 20 + 25, w: 195, h: 422 });
});

test("liveViewRect nunca deja la vista nativa fuera del lienzo ni bajo capas", () => {
  const frame = { x: 300, y: 120, w: 400, h: 500 };
  assert.deepEqual(liveViewRect(frame, viewport, []), { rect: frame, hidden: null });
  assert.deepEqual(liveViewRect({ ...frame, x: 200 }, viewport, []), { rect: HIDDEN, hidden: "outside" });
  assert.deepEqual(liveViewRect({ ...frame, h: 900 }, viewport, []), { rect: HIDDEN, hidden: "outside" });
  assert.deepEqual(liveViewRect(frame, viewport, [{ x: 650, y: 100, w: 200, h: 200 }]), { rect: HIDDEN, hidden: "covered" });
  // Tocar el borde no cuenta como cruzar.
  assert.equal(liveViewRect(frame, viewport, [{ x: 700, y: 100, w: 50, h: 50 }]).hidden, null);
  assert.equal(liveViewRect({ ...frame, w: 20 }, viewport, []).hidden, "small");
});

test("fitWebFrame encuadra el frame entero con su barra, sin pasar de 100 %", () => {
  const cam = fitWebFrame({ x: 0, y: 0, w: 1440, h: 900 }, { w: 1000, h: 800 });
  const box = frameOnScreen({ x: 0, y: 0, w: 1440, h: 900 }, cam, { x: 0, y: 0, w: 1000, h: 800 });
  assert.ok(cam.zoom < 1);
  assert.ok(box.x >= 64 && box.x + box.w <= 1000 && box.y >= BAR_SPACE && box.y + box.h <= 800);
  assert.equal(fitWebFrame({ x: 0, y: 0, w: 200, h: 200 }, { w: 1000, h: 800 }).zoom, 1);
});
