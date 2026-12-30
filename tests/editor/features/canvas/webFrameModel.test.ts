import assert from "node:assert/strict";
import { test } from "node:test";
import { BAR_SPACE, canShowLive, enterWebFrameCamera, isTransformed, visualBox, frameOnScreen, HIDDEN, liveViewRect } from "../../../../src/editor/features/canvas/webFrameModel.ts";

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

test("enterWebFrameCamera conserva el zoom y solo desplaza lo justo para que quepan el frame y su barra", () => {
  const size = { w: 1000, h: 800 };
  const frame = { x: 0, y: 0, w: 390, h: 844 };
  // Al 25 % la barra sobresale 1 px por arriba: se desplaza, sin ampliar a «pantalla completa».
  const cam = { x: 300, y: BAR_SPACE + 16 - 1, zoom: 0.25 };
  const next = enterWebFrameCamera(frame, cam, size);
  assert.equal(next.zoom, 0.25);
  assert.equal(next.x, 300);
  assert.equal(next.y, BAR_SPACE + 16);
  // Ya dentro: la cámara no cambia.
  assert.deepEqual(enterWebFrameCamera(frame, next, size), next);
});

test("enterWebFrameCamera sube el zoom solo hasta el mínimo usable y lo baja solo hasta que quepa", () => {
  const size = { w: 1000, h: 800 };
  const small = enterWebFrameCamera({ x: 0, y: 0, w: 390, h: 844 }, { x: 400, y: 200, zoom: 0.1 }, size);
  assert.ok(Math.abs(small.zoom - 40.01 / 390) < 1e-9);
  const big = enterWebFrameCamera({ x: 0, y: 0, w: 1440, h: 900 }, { x: 0, y: 0, zoom: 2 }, size);
  assert.ok(big.zoom < 1 && big.zoom > 0.5);
  const s = frameOnScreen({ x: 0, y: 0, w: 1440, h: 900 }, big, { x: 0, y: 0, w: 1000, h: 800 });
  assert.ok(s.x >= 64 && s.y >= BAR_SPACE && s.x + s.w <= 1000 && s.y + s.h <= 800);
});

test("isTransformed detecta giro o volteo; visualBox envuelve el frame girado sobre su centro", () => {
  assert.equal(isTransformed(undefined), false);
  assert.equal(isTransformed(0), false);
  assert.equal(isTransformed(360), false);
  assert.equal(isTransformed(-90), true);
  assert.equal(isTransformed(0, true), true);
  const b = visualBox({ x: 0, y: 0, w: 400, h: 200 }, 90);
  assert.ok(Math.abs(b.w - 200) < 1e-9 && Math.abs(b.h - 400) < 1e-9);
  assert.ok(Math.abs(b.x - 100) < 1e-9 && Math.abs(b.y + 100) < 1e-9);
  assert.deepEqual(visualBox({ x: 5, y: 6, w: 10, h: 20 }, 0), { x: 5, y: 6, w: 10, h: 20 });
});

test("enterWebFrameCamera respeta el lado mínimo en px, los límites de zoom y el ancho de la barra", () => {
  const size = { w: 1000, h: 800 };
  const odd = enterWebFrameCamera({ x: 0, y: 0, w: 77, h: 100 }, { x: 300, y: 300, zoom: 0.1 }, size);
  assert.ok(77 * odd.zoom >= 40);
  const tiny = enterWebFrameCamera({ x: 0, y: 0, w: 4, h: 4 }, { x: 300, y: 300, zoom: 1 }, size, { maxZoom: 8 });
  assert.equal(tiny.zoom, 8);
  assert.equal(canShowLive({ x: 0, y: 0, w: 4, h: 4 }, 8), false);
  assert.equal(canShowLive({ x: 0, y: 0, w: 5, h: 5 }, 8), true);
  // Frame móvil al 25 % que cabe, pero su barra (≥ 500 px) se saldría por la derecha: se desplaza lo justo.
  const frame = { x: 0, y: 0, w: 390, h: 844 };
  const cam = enterWebFrameCamera(frame, { x: 800, y: 100, zoom: 0.25 }, size, { barMin: 500 });
  assert.equal(cam.zoom, 0.25);
  assert.ok(cam.x + 500 <= 1000 - 16 + 1e-9);
});
