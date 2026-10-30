import assert from "node:assert/strict";
import { test } from "node:test";
import { nodeMatrix, type Mat2 } from "../../../../src/core/model/transform.ts";
import {
  handlePosition,
  pointerAngle,
  resizeCursor,
  rotateCursor,
  rotateZonePosition,
  rotationFromDrag,
} from "../../../../src/editor/features/canvas/handleModel.ts";

const I: Mat2 = [1, 0, 0, 1];
const cursors = (m: Mat2) => (["nw", "ne", "sw", "se"] as const).map((c) => resizeCursor(c, m));

test("resizeCursor: sin transformación, los cursores de siempre", () => {
  assert.deepEqual(cursors(I), ["nwse-resize", "nesw-resize", "nesw-resize", "nwse-resize"]);
});

test("resizeCursor: por octantes al girar", () => {
  // 45°: la diagonal nw–se queda vertical y la ne–sw horizontal.
  assert.deepEqual(cursors(nodeMatrix({ rotation: 45 })), ["ns-resize", "ew-resize", "ew-resize", "ns-resize"]);
  // 90°: las diagonales se intercambian.
  assert.deepEqual(cursors(nodeMatrix({ rotation: 90 })), ["nesw-resize", "nwse-resize", "nwse-resize", "nesw-resize"]);
  assert.deepEqual(cursors(nodeMatrix({ rotation: -45 })), ["ew-resize", "ns-resize", "ns-resize", "ew-resize"]);
});

test("resizeCursor: volteado en horizontal, la esquina local nw se ve en ne", () => {
  assert.deepEqual(cursors(nodeMatrix({ flipX: true })), ["nesw-resize", "nwse-resize", "nwse-resize", "nesw-resize"]);
});

test("rotateCursor: data-URL con reserva crosshair; gira con la esquina y el ángulo", () => {
  const ne = rotateCursor("ne", I);
  assert.match(ne, /^url\("data:image\/svg\+xml,[^"]+"\) 10 10, crosshair$/);
  // Cuatro esquinas, cuatro variantes distintas.
  assert.equal(new Set((["nw", "ne", "sw", "se"] as const).map((c) => rotateCursor(c, I))).size, 4);
  // Girar 90° lleva ne a donde estaba se.
  assert.equal(rotateCursor("ne", nodeMatrix({ rotation: 90 })), rotateCursor("se", I));
  assert.equal(rotateCursor("nw", nodeMatrix({ flipX: true })), ne);
});

test("handlePosition: centrado en la esquina local (8 px)", () => {
  assert.deepEqual(handlePosition("nw", 200, 100), { left: -4, top: -4 });
  assert.deepEqual(handlePosition("ne", 200, 100), { left: 196, top: -4 });
  assert.deepEqual(handlePosition("sw", 200, 100), { left: -4, top: 96 });
  assert.deepEqual(handlePosition("se", 200, 100), { left: 196, top: 96 });
});

test("rotateZonePosition: 16 px fuera de la esquina, a 2 px", () => {
  assert.deepEqual(rotateZonePosition("nw", 200, 100), { left: -18, top: -18, size: 16 });
  assert.deepEqual(rotateZonePosition("se", 200, 100), { left: 202, top: 102, size: 16 });
  assert.deepEqual(rotateZonePosition("ne", 200, 100), { left: 202, top: -18, size: 16 });
});

test("pointerAngle: grados de pantalla, positivo = horario", () => {
  assert.equal(pointerAngle({ x: 0, y: 0 }, { x: 10, y: 0 }), 0);
  assert.equal(pointerAngle({ x: 0, y: 0 }, { x: 0, y: 10 }), 90);
});

test("rotationFromDrag: grados enteros, Mayús en pasos de 15°, normalizado", () => {
  assert.equal(rotationFromDrag(0, 0, 22.4, false, false), 22);
  assert.equal(rotationFromDrag(0, 0, 22.4, false, true), 15);
  assert.equal(rotationFromDrag(10, -45, 0, false, true), 60);
  // Mayús redondea el valor absoluto, no el delta: 7° + 30° → 37° → 30°.
  assert.equal(rotationFromDrag(7, 0, 30, false, true), 30);
  // Cruzar ±180 da la vuelta.
  assert.equal(rotationFromDrag(170, 0, 30, false, false), -160);
  assert.equal(rotationFromDrag(0, 170, -170, false, false), 20);
});

test("rotationFromDrag: con el padre volteado, el giro va al revés", () => {
  assert.equal(rotationFromDrag(0, 0, 30, true, false), -30);
  assert.equal(rotationFromDrag(20, 0, 22, true, true), 0);
});
