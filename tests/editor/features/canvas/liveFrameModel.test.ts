import assert from "node:assert/strict";
import { test } from "node:test";
import { LIVE_INSETS, liveEntry, liveExitCamera, passesLiveKey, scrollOwner } from "../../../../src/editor/features/canvas/liveFrameModel.ts";

const k = (key: string, over: Partial<{ code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) =>
  ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...over });

test("un frame que cabe se vuelve vivo entero, sin mover la cámara", () => {
  const cam = { x: 10, y: 20, zoom: 0.5 };
  const e = liveEntry({ x: 0, y: 0, w: 390, h: 844 }, cam, 900);
  assert.equal(e.windowH, 844);
  assert.equal(e.scrollTop, 0);
  assert.equal(e.camera, cam);
});

test("una landing alta se vuelve una ventana del alto visible; el contenido que se veía arriba sigue arriba", () => {
  const vh = 900;
  const avail = vh - LIVE_INSETS.top - LIVE_INSETS.bottom;
  // Zoom 1, la cámara muestra la landing desde y = 1200 del mundo en el borde superior útil.
  const cam = { x: 0, y: LIVE_INSETS.top - 1200, zoom: 1 };
  const e = liveEntry({ x: 0, y: 0, w: 1440, h: 6000 }, cam, vh);
  assert.equal(e.windowH, avail);
  assert.equal(e.scrollTop, 1200);
  // La ventana empieza en el borde superior útil, y su contenido en y = 1200: no salta.
  assert.equal(e.camera.y + (0 + 0) * 1, LIVE_INSETS.top);
  assert.equal(e.camera.y + (0 - e.scrollTop) * 1 + 1200, LIVE_INSETS.top);
  // Al salir se deshace el desplazamiento con lo que se haya desplazado.
  assert.deepEqual(liveExitCamera(e.camera, 1500), { x: 0, y: e.camera.y - 1500, zoom: 1 });
});

test("con el principio de la landing a la vista, la ventana se encuadra entera sin pasar del borde inferior", () => {
  const vh = 900;
  const e = liveEntry({ x: 0, y: 100, w: 1440, h: 6000 }, { x: 0, y: 300, zoom: 1 }, vh);
  assert.equal(e.scrollTop, 0);
  const bottom = e.camera.y + (100 + e.windowH);
  assert.ok(bottom <= vh - LIVE_INSETS.bottom + 1e-9);
  assert.ok(e.camera.y + 100 >= LIVE_INSETS.top - 1e-9);
});

test("al final de la landing el desplazamiento se acota y la ventana sigue en pantalla", () => {
  const vh = 900;
  const e = liveEntry({ x: 0, y: 0, w: 1440, h: 3000 }, { x: 0, y: -2900, zoom: 1 }, vh);
  assert.equal(e.scrollTop, 3000 - e.windowH);
  assert.ok(Math.abs(e.camera.y + 0 - LIVE_INSETS.top) < 1e-9);
});

test("la rueda va al contenedor más interior que pueda moverse en ese sentido; ninguno → -1 (vuelve al lienzo)", () => {
  const inner = { left: 0, top: 0, maxLeft: 0, maxTop: 0 };
  const outer = { left: 0, top: 50, maxLeft: 0, maxTop: 100 };
  assert.equal(scrollOwner([inner, outer], 0, 10), 1);
  assert.equal(scrollOwner([{ ...inner, maxTop: 30 }, outer], 0, 10), 0);
  assert.equal(scrollOwner([inner, { ...outer, top: 100 }], 0, 10), -1);
  assert.equal(scrollOwner([inner, { ...outer, top: 0 }], 0, -10), -1);
});

test("con un frame vivo solo pasan al editor zoom, paleta, paneles, presentar, ⇧I y ?", () => {
  for (const e of [k("=", { metaKey: true }), k("-", { ctrlKey: true }), k("0", { metaKey: true }), k("k", { metaKey: true }), k("\\", { metaKey: true, code: "Backslash" }), k("Enter", { metaKey: true }), k("Enter", { metaKey: true, altKey: true }), k("!", { shiftKey: true, code: "Digit1" }), k("I", { shiftKey: true, code: "KeyI" }), k("?")]) {
    assert.equal(passesLiveKey(e), true, JSON.stringify(e));
  }
  for (const e of [k("ArrowDown"), k(" "), k("Backspace"), k("v"), k("z", { metaKey: true }), k("d", { metaKey: true }), k("Tab")]) {
    assert.equal(passesLiveKey(e), false, JSON.stringify(e));
  }
});
