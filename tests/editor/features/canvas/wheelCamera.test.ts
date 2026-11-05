import assert from "node:assert/strict";
import { test } from "node:test";
import { wheelCamera, wheelPlan, wheelZoomFactor, type WheelInput } from "../../../../src/editor/features/canvas/wheelModel.ts";

const camera = { x: 100, y: 50, zoom: 1 };
const free = (z: number) => z;
const clamp = (z: number) => Math.min(Math.max(z, 0.1), 4);
const at = { px: 400, py: 300 };

/** Punto del mundo bajo el cursor: debe quedarse quieto al hacer zoom. */
const worldUnder = (c: { x: number; y: number; zoom: number }) => ({ x: (at.px - c.x) / c.zoom, y: (at.py - c.y) / c.zoom });

test("wheelZoomFactor: rueda hacia abajo aleja; invertido, acerca con la misma magnitud", () => {
  assert.ok(wheelZoomFactor(100, false) < 1);
  assert.ok(wheelZoomFactor(-100, false) > 1);
  assert.ok(wheelZoomFactor(100, true) > 1);
  assert.equal(wheelZoomFactor(100, true), wheelZoomFactor(-100, false));
  assert.equal(wheelZoomFactor(0, true), 1);
});

test("zoom normal e invertido: mismo punto bajo el cursor", () => {
  for (const invertZoom of [false, true]) {
    const next = wheelCamera(camera, { kind: "zoom" }, { ...at, deltaY: 120, invertZoom }, free)!;
    const before = worldUnder(camera);
    const after = worldUnder(next);
    assert.ok(Math.abs(before.x - after.x) < 1e-9 && Math.abs(before.y - after.y) < 1e-9, `ancla con invertZoom=${invertZoom}`);
  }
  const normal = wheelCamera(camera, { kind: "zoom" }, { ...at, deltaY: 120, invertZoom: false }, free)!;
  const inverted = wheelCamera(camera, { kind: "zoom" }, { ...at, deltaY: 120, invertZoom: true }, free)!;
  assert.ok(normal.zoom < 1 && inverted.zoom > 1);
});

test("zoom invertido respeta los límites de clampZoom y sigue anclado", () => {
  const near = { x: 0, y: 0, zoom: 3.9 };
  const next = wheelCamera(near, { kind: "zoom" }, { ...at, deltaY: 500, invertZoom: true }, clamp)!;
  assert.equal(next.zoom, 4);
  const b = worldUnder(near);
  const a = worldUnder(next);
  assert.ok(Math.abs(b.x - a.x) < 1e-9 && Math.abs(b.y - a.y) < 1e-9);
  const far = wheelCamera({ x: 0, y: 0, zoom: 0.11 }, { kind: "zoom" }, { ...at, deltaY: -500, invertZoom: true }, clamp)!;
  assert.equal(far.zoom, 0.1);
});

test("pan: la dirección no cambia con invertZoom", () => {
  const base: WheelInput = { mode: "design", zoomKey: false, alt: false, shift: false, dx: 12, dy: 40, zoom: 1, chain: [], latch: null, now: 0 };
  const { plan } = wheelPlan(base);
  assert.deepEqual(plan, { kind: "pan", dx: 12, dy: 40 });
  const normal = wheelCamera(camera, plan, { ...at, deltaY: 40, invertZoom: false }, free);
  const inverted = wheelCamera(camera, plan, { ...at, deltaY: 40, invertZoom: true }, free);
  assert.deepEqual(normal, { x: 88, y: 10, zoom: 1 });
  assert.deepEqual(inverted, normal);
});

test("scroll de frame y «nada» no mueven la cámara", () => {
  assert.equal(wheelCamera(camera, { kind: "scroll", id: "lista", left: 0, top: 40 }, { ...at, deltaY: 40, invertZoom: true }, free), null);
  assert.equal(wheelCamera(camera, { kind: "none" }, { ...at, deltaY: 40, invertZoom: true }, free), null);
});
