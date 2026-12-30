import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavNode } from "../../../../src/core/model/types.ts";
import { modelBox } from "../../../../src/editor/features/canvas/cullModel.ts";
import { centerOn, nearestOffscreen } from "../../../../src/editor/features/canvas/offscreenModel.ts";

const frame = (id: string, x: number, y: number, extra: Partial<JavNode> = {}) => ({ id, type: "frame", x, y, width: 100, height: 100, ...extra }) as JavNode;
const size = { w: 1000, h: 800 };
const home = { x: 0, y: 0, zoom: 1 };

test("elige la raíz más cercana solo si no se ve ninguna", () => {
  const roots = [frame("lejos", 9000, 0), frame("cerca", 2000, 0)];
  assert.equal(nearestOffscreen(roots, modelBox, home, size)?.id, "cerca");
  assert.equal(nearestOffscreen([...roots, frame("visible", 10, 10)], modelBox, home, size), null);
});

test("página vacía, capas ocultas, cajas sin medir o lienzo sin tamaño no avisan de más", () => {
  assert.equal(nearestOffscreen([], modelBox, home, size), null);
  assert.equal(nearestOffscreen([frame("oculta", 5000, 0, { visible: false })], modelBox, home, size), null);
  assert.equal(nearestOffscreen([frame("transparente", 5000, 0, { opacity: 0 })], modelBox, home, size), null);
  assert.equal(nearestOffscreen([frame("a", 5000, 0), frame("sin-medir", 5000, 0)], (n) => (n.id === "a" ? modelBox(n) : null), home, size), null);
  assert.equal(nearestOffscreen([frame("a", 5000, 0)], modelBox, home, { w: 0, h: 0 }), null);
});

test("centra sin cambiar el zoom; si no cabe o sería un punto, pide ajustar", () => {
  const box = { x: 2000, y: 0, w: 100, h: 100 };
  const camera = centerOn(box, home, size)!;
  assert.deepEqual(camera, { zoom: 1, x: 500 - 2050, y: 400 - 50 });
  assert.equal(centerOn({ ...box, w: 4000 }, home, size), null);
  assert.equal(centerOn(box, { ...home, zoom: 0.05 }, size), null);
});
