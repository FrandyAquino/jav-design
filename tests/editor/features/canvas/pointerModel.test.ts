import assert from "node:assert/strict";
import { test } from "node:test";
import { DRAG_SLOP, NO_HOLD, SNAP_RELEASE, cornerGrabPad, dragSlop, holdSnap, lockAxis, lockedAxis, pastDragSlop } from "../../../../src/editor/features/canvas/pointerModel.ts";

test("umbral de arrastre en px de pantalla, mayor con dedo y lápiz", () => {
  assert.equal(dragSlop("mouse"), DRAG_SLOP.mouse);
  assert.equal(dragSlop(undefined), DRAG_SLOP.mouse);
  assert.equal(dragSlop("pen"), DRAG_SLOP.pen);
  assert.equal(dragSlop("touch"), DRAG_SLOP.touch);
  assert.ok(DRAG_SLOP.mouse >= 3 && DRAG_SLOP.mouse <= 4);
  assert.equal(pastDragSlop({ x: 0, y: 0 }, { x: 2, y: 2 }, "mouse"), false, "2,8 px es un clic");
  assert.equal(pastDragSlop({ x: 0, y: 0 }, { x: 3, y: 0 }, "mouse"), true, "3 px justos ya arrastran");
  assert.equal(pastDragSlop({ x: 0, y: 0 }, { x: 4, y: 0 }, "mouse"), true);
  assert.equal(pastDragSlop({ x: 0, y: 0 }, { x: 6, y: 0 }, "touch"), false);
  assert.equal(pastDragSlop({ x: 0, y: 0 }, { x: 9, y: 0 }, "touch"), true);
});

test("Mayús bloquea el eje dominante", () => {
  assert.deepEqual(lockAxis(10, 3, false), { dx: 10, dy: 3 });
  assert.deepEqual(lockAxis(10, 3, true), { dx: 10, dy: 0 });
  assert.deepEqual(lockAxis(-2, -30, true), { dx: 0, dy: -30 });
  assert.deepEqual(lockAxis(5, 5, true), { dx: 5, dy: 0 });
});

test("histéresis: un imán enganchado se conserva hasta alejarse el umbral de salida, y luego se suelta", () => {
  const guide = { x: 100, y: 0, w: 0, h: 50 };
  const limit = 6;
  // Entra al imán: el desplazamiento sin imán 97 se corrige a 100.
  let r = holdSnap(NO_HOLD, { dx: 97, dy: 0 }, { dx: 100, dy: 0, guides: [guide], gaps: [] }, limit);
  assert.equal(r.dx, 100);
  assert.deepEqual(r.guides, [guide]);
  // Sigue más allá del umbral de entrada (107 → ya no imanta) pero dentro del de salida: se queda en 100 con su guía.
  r = holdSnap(r.hold, { dx: 107, dy: 0 }, { dx: 107, dy: 0, guides: [], gaps: [] }, limit);
  assert.equal(r.dx, 100);
  assert.deepEqual(r.guides, [guide]);
  // Fuera del umbral de salida: se suelta.
  r = holdSnap(r.hold, { dx: 100 + limit * SNAP_RELEASE + 1, dy: 0 }, { dx: 100 + limit * SNAP_RELEASE + 1, dy: 0, guides: [], gaps: [] }, limit);
  assert.equal(r.dx, 100 + limit * SNAP_RELEASE + 1);
  assert.deepEqual(r.guides, []);
  assert.equal(r.hold.x, null);
  // Cada eje es independiente.
  const h = { x: 0, y: 40, w: 50, h: 0 };
  r = holdSnap(NO_HOLD, { dx: 3, dy: 38 }, { dx: 3, dy: 40, guides: [h], gaps: [] }, limit);
  assert.deepEqual([r.dx, r.dy], [3, 40]);
  assert.equal(r.hold.x, null);
});

test("zona de agarre de las esquinas: mayor en cajas grandes, nula en las diminutas", () => {
  assert.equal(cornerGrabPad(200, 200), 4);
  assert.equal(cornerGrabPad(30, 200), 2);
  assert.equal(cornerGrabPad(12, 200), 0);
});

test("Mayús suelta el imán que ya tenía el eje quieto: la línea es recta", () => {
  const h = { x: 0, y: 3, w: 50, h: 0 };
  const held = holdSnap(NO_HOLD, { dx: 20, dy: 1 }, { dx: 20, dy: 3, guides: [h], gaps: [] }, 6);
  assert.equal(held.dy, 3);
  assert.equal(lockedAxis(20, 1, true), "y");
  const r = holdSnap(held.hold, { dx: 20, dy: 0 }, { dx: 20, dy: 3, guides: [h], gaps: [] }, 6, "y");
  assert.deepEqual([r.dx, r.dy, r.guides, r.hold.y], [20, 0, [], null]);
});
