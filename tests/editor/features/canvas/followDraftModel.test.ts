import assert from "node:assert/strict";
import { test } from "node:test";
import { draftCamera } from "../../../../src/editor/features/canvas/followDraftModel.ts";

const view = { w: 1000, h: 800 };
const place = (cam: { x: number; y: number; zoom: number }, r: { x: number; y: number; w: number; h: number }) =>
  ({ x: r.x * cam.zoom + cam.x, y: r.y * cam.zoom + cam.y, w: r.w * cam.zoom, h: r.h * cam.zoom });

test("followDraft: encuadra a lo ancho una pieza fuera de la vista y luego se queda quieta", () => {
  const cam = { x: 0, y: 0, zoom: 1 };
  const root = { x: 900, y: 40, w: 1440, h: 500 };
  const next = draftCamera(cam, view, place(cam, root), place(cam, root))!;
  const seen = place(next, root);
  assert.ok(seen.x >= 0 && seen.x + seen.w <= view.w && seen.y >= 0 && seen.y + seen.h <= view.h);
  assert.equal(draftCamera(next, view, seen, seen), null);
});

test("followDraft: una sección más alta que la vista enseña su final", () => {
  const cam = { x: 64, y: 64, zoom: 0.6 };
  const root = { x: 0, y: 0, w: 1440, h: 4000 };
  const next = draftCamera(cam, view, place(cam, root), place(cam, { x: 0, y: 1000, w: 1440, h: 3000 }))!;
  const end = root.h * next.zoom + next.y;
  assert.ok(end <= view.h && end > view.h / 2);
});
