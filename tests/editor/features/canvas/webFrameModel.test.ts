import assert from "node:assert/strict";
import { test } from "node:test";
import { BAR_SPACE, canShowLive, enterWebFrameCamera, fitWebFrameCamera, isTransformed, visualBox, frameOnScreen, HIDDEN, liveViewRect } from "../../../../src/editor/features/canvas/webFrameModel.ts";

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

test("fitWebFrameCamera: el frame y su barra llenan el hueco libre del lienzo y quedan centrados (sube y baja el zoom)", () => {
  const size = { w: 1200, h: 800 };
  const opts = { left: 64, inset: 16, bottom: 56, top: 0 };
  const minX = 64 + 16, maxX = 1200 - 16, minY = BAR_SPACE + 16, maxY = 800 - 56;
  for (const frame of [
    { x: 4633, y: 148, w: 1992, h: 1432 }, // grande y lejos: baja la escala
    { x: -50, y: 20, w: 390, h: 844 }, // móvil: manda el alto
    { x: 10, y: 10, w: 200, h: 100 }, // pequeño: sube la escala
  ]) {
    const cam = fitWebFrameCamera(frame, size, opts);
    const sx = cam.x + frame.x * cam.zoom, sy = cam.y + frame.y * cam.zoom, sw = frame.w * cam.zoom, sh = frame.h * cam.zoom;
    assert.ok(sx >= minX - 1e-6 && sx + sw <= maxX + 1e-6, `cabe en ancho ${JSON.stringify(frame)}`);
    assert.ok(sy >= minY - 1e-6 && sy + sh <= maxY + 1e-6, `cabe en alto (con la barra encima) ${JSON.stringify(frame)}`);
    assert.ok(Math.abs(sw - (maxX - minX)) < 1e-6 || Math.abs(sh - (maxY - minY)) < 1e-6, "llena un lado");
    assert.ok(Math.abs(sx - minX - (maxX - sx - sw)) < 1e-6 && Math.abs(sy - minY - (maxY - sy - sh)) < 1e-6, "centrado");
  }
  // No depende de la cámara previa ni del zoom actual: dos llamadas dan lo mismo.
  assert.deepEqual(fitWebFrameCamera({ x: 1, y: 2, w: 300, h: 200 }, size, opts), fitWebFrameCamera({ x: 1, y: 2, w: 300, h: 200 }, size, opts));
});

test("fitWebFrameCamera: respeta los límites de zoom del lienzo, las reglas y medidas degeneradas", () => {
  const size = { w: 1200, h: 800 };
  const tiny = fitWebFrameCamera({ x: 0, y: 0, w: 2, h: 2 }, size, { maxZoom: 8 });
  assert.equal(tiny.zoom, 8, "no pasa del zoom máximo");
  const huge = fitWebFrameCamera({ x: 0, y: 0, w: 1e7, h: 1e7 }, size, { minZoom: 0.05 });
  assert.equal(huge.zoom, 0.05, "no baja del zoom mínimo");
  // Al zoom mínimo no cabe: queda centrado igualmente.
  const cx = huge.x + 0.5e7 * huge.zoom;
  assert.ok(Math.abs(cx - (64 + 16 + (1200 - 16 - 64 - 16) / 2)) < 1e-6);
  const ruled = fitWebFrameCamera({ x: 0, y: 0, w: 1440, h: 900 }, size, { top: 20 });
  const plain = fitWebFrameCamera({ x: 0, y: 0, w: 1440, h: 900 }, size, { top: 0 });
  assert.ok(ruled.y + 0 >= plain.y, "las reglas empujan el frame hacia abajo");
  const zero = fitWebFrameCamera({ x: 0, y: 0, w: 0, h: 0 }, { w: 0, h: 0 });
  assert.ok(Number.isFinite(zero.x) && Number.isFinite(zero.y) && Number.isFinite(zero.zoom), "sin NaN con medidas nulas");
});
