import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SNAP_PX,
  snapMove,
  snapResize,
  snapTargetsFrom,
  type SnapTargets,
  type WorldGuide,
  type WorldRect,
} from "../../../../src/editor/features/canvas/snap.ts";

/**
 * Copia literal del imán de mover de `Canvas.tsx` (antes de la spec 014), con la cámara inyectada:
 * la referencia contra la que `snapMove` no debe cambiar.
 */
function legacySnap(box: WorldRect, dx: number, dy: number, targets: SnapTargets, cam: { x: number; y: number; zoom: number }) {
  const zoom = cam.zoom;
  const toScreen = (p: { x: number; y: number }) => ({ x: p.x * zoom + cam.x, y: p.y * zoom + cam.y });
  const limit = SNAP_PX / zoom;
  const moved = { x: box.x + dx, y: box.y + dy, w: box.w, h: box.h };
  const best = (features: number[], cands: { v: number; r: WorldRect }[]) => {
    let hit: { delta: number; v: number; r: WorldRect } | null = null;
    for (const f of features) for (const c of cands) {
      const delta = c.v - f;
      if (Math.abs(delta) <= limit && (!hit || Math.abs(delta) < Math.abs(hit.delta))) hit = { delta, v: c.v, r: c.r };
    }
    return hit;
  };
  const hx = best([moved.x, moved.x + moved.w / 2, moved.x + moved.w], targets.xs);
  const hy = best([moved.y, moved.y + moved.h / 2, moved.y + moved.h], targets.ys);
  const ndx = dx + (hx?.delta ?? 0);
  const ndy = dy + (hy?.delta ?? 0);
  const final = { x: box.x + ndx, y: box.y + ndy, w: box.w, h: box.h };
  const out: WorldRect[] = [];
  if (hx) {
    const top = Math.min(final.y, hx.r.y);
    const bottom = Math.max(final.y + final.h, hx.r.y + hx.r.h);
    const a = toScreen({ x: hx.v, y: top });
    out.push({ x: a.x, y: a.y, w: 0, h: (bottom - top) * zoom });
  }
  if (hy) {
    const left = Math.min(final.x, hy.r.x);
    const right = Math.max(final.x + final.w, hy.r.x + hy.r.w);
    const a = toScreen({ x: left, y: hy.v });
    out.push({ x: a.x, y: a.y, w: (right - left) * zoom, h: 0 });
  }
  return { dx: Math.round(ndx), dy: Math.round(ndy), guides: out };
}

/** Como hará `Canvas`: guía del mundo → pantalla. */
const toScreenGuide = (g: WorldGuide, cam: { x: number; y: number; zoom: number }): WorldRect => ({
  x: g.x * cam.zoom + cam.x,
  y: g.y * cam.zoom + cam.y,
  w: g.w * cam.zoom,
  h: g.h * cam.zoom,
});

const parent: WorldRect = { x: 0, y: 0, w: 1000, h: 800 };
const a: WorldRect = { x: 100, y: 100, w: 200, h: 100 };
const b: WorldRect = { x: 500, y: 333, w: 120.5, h: 61 };

test("snapTargetsFrom: bordes y centros por eje", () => {
  const t = snapTargetsFrom([a]);
  assert.deepEqual(t.xs.map((c) => c.v), [100, 200, 300]);
  assert.deepEqual(t.ys.map((c) => c.v), [100, 150, 200]);
  assert.ok(t.xs.every((c) => c.r === a));
});

test("snapMove: idéntico al imán de mover de Canvas en una tabla de casos", () => {
  const targets = snapTargetsFrom([a, b, parent]);
  const box: WorldRect = { x: 400, y: 500, w: 80, h: 40 };
  const cams = [
    { x: 0, y: 0, zoom: 1 },
    { x: 37, y: -12, zoom: 2 },
    { x: -200, y: 90, zoom: 0.25 },
    { x: 5, y: 5, zoom: 0.5 },
  ];
  const deltas: [number, number][] = [
    [0, 0], [-98, -398], [-103, -402], [-180, -360], [21, -170], [120, -170], [100, 300], [-400, -500],
    [-395, -497], [140, -140], [41, -146], [600, 300], [-2, 3], [1000, 1000], [-110, -330], [62, -178],
  ];
  let snapped = 0;
  for (const cam of cams) for (const [dx, dy] of deltas) {
    const want = legacySnap(box, dx, dy, targets, cam);
    const got = snapMove(box, dx, dy, targets, SNAP_PX / cam.zoom);
    assert.equal(got.dx, want.dx, `dx ${dx},${dy} @${cam.zoom}`);
    assert.equal(got.dy, want.dy, `dy ${dx},${dy} @${cam.zoom}`);
    assert.deepEqual(got.guides.map((g) => toScreenGuide(g, cam)), want.guides, `guías ${dx},${dy} @${cam.zoom}`);
    if (want.guides.length) snapped++;
  }
  // La tabla ejercita de verdad los imanes, no solo el caso sin objetivo.
  assert.ok(snapped >= 10, `casos con imán: ${snapped}`);
});

test("snapMove: alinea el borde izquierdo y da la guía vertical en el mundo", () => {
  const targets = snapTargetsFrom([a]);
  const r = snapMove({ x: 0, y: 300, w: 50, h: 20 }, 97, 0, targets, 6);
  assert.equal(r.dx, 100);
  assert.equal(r.dy, 0);
  assert.deepEqual(r.guides, [{ x: 100, y: 100, w: 0, h: 220 }]);
});

test("snapResize: solo imanta el borde movido", () => {
  const targets = snapTargetsFrom([{ x: 300, y: 0, w: 50, h: 50 }]);
  // Borde derecho a 297: se imanta a 300; el izquierdo (en 200, centro del objetivo no cerca) no cuenta.
  const r = snapResize({ x: 100, y: 10, w: 197, h: 30 }, { x: "max" }, targets, 6);
  assert.deepEqual(r.box, { x: 100, y: 10, w: 200, h: 30 });
  assert.deepEqual(r.guides, [{ x: 300, y: 0, w: 0, h: 50 }]);
  // El borde izquierdo está a 2 px de 300, pero solo se mueve el derecho (lejos de todo): nada.
  const s = snapResize({ x: 298, y: 10, w: 150, h: 30 }, { x: "max" }, targets, 6);
  assert.deepEqual(s.box, { x: 298, y: 10, w: 150, h: 30 });
  assert.deepEqual(s.guides, []);
  // Ese mismo caso con el borde izquierdo como borde movido: se imanta y el derecho queda fijo.
  const t = snapResize({ x: 298, y: 10, w: 150, h: 30 }, { x: "min" }, targets, 6);
  assert.deepEqual(t.box, { x: 300, y: 10, w: 148, h: 30 });
});

test("snapResize: respeta el umbral (inclusive)", () => {
  const targets = snapTargetsFrom([{ x: 300, y: 0, w: 50, h: 50 }]);
  assert.equal(snapResize({ x: 100, y: 10, w: 194, h: 30 }, { x: "max" }, targets, 6).box.w, 200);
  assert.equal(snapResize({ x: 100, y: 10, w: 193, h: 30 }, { x: "max" }, targets, 6).box.w, 193);
  assert.equal(snapResize({ x: 100, y: 10, w: 193, h: 30 }, { x: "max" }, targets, 3.5).box.w, 193);
});

test("snapResize: elige el objetivo más cercano", () => {
  const targets = snapTargetsFrom([{ x: 296, y: 0, w: 100, h: 50 }, { x: 0, y: 0, w: 301, h: 50 }]);
  const r = snapResize({ x: 100, y: 10, w: 199, h: 30 }, { x: "max" }, targets, 6);
  assert.equal(r.box.w, 201);
  assert.equal(r.guides[0].x, 301);
});

test("snapResize: esquina nw imanta izquierdo y superior, con dos guías", () => {
  const targets = snapTargetsFrom([{ x: 50, y: 40, w: 20, h: 20 }]);
  const r = snapResize({ x: 48, y: 43, w: 100, h: 100 }, { x: "min", y: "min" }, targets, 6);
  assert.deepEqual(r.box, { x: 50, y: 40, w: 98, h: 103 });
  assert.deepEqual(r.guides, [
    { x: 50, y: 40, w: 0, h: 103 },
    { x: 50, y: 40, w: 98, h: 0 },
  ]);
});

test("snapResize: con mirror el borde opuesto refleja el ajuste (centro fijo)", () => {
  const targets = snapTargetsFrom([{ x: 300, y: 0, w: 50, h: 50 }]);
  const box = { x: 100, y: 10, w: 197, h: 30 };
  const r = snapResize(box, { x: "max" }, targets, 6, true);
  assert.deepEqual(r.box, { x: 97, y: 10, w: 203, h: 30 });
  assert.equal(r.box.x + r.box.w / 2, box.x + box.w / 2);
  const t = snapResize({ x: 302, y: 10, w: 100, h: 30 }, { x: "min" }, targets, 6, true);
  assert.deepEqual(t.box, { x: 300, y: 10, w: 104, h: 30 });
  // Vertical, borde inferior.
  const v = snapResize({ x: 0, y: 0, w: 10, h: 48 }, { y: "max" }, snapTargetsFrom([{ x: 0, y: 50, w: 10, h: 10 }]), 6, true);
  assert.deepEqual(v.box, { x: 0, y: -2, w: 10, h: 52 });
});

test("snapResize: sin objetivos o sin bordes, la caja no cambia", () => {
  const box = { x: 1, y: 2, w: 3, h: 4 };
  assert.deepEqual(snapResize(box, { x: "max", y: "max" }, { xs: [], ys: [] }, 6), { box, guides: [] });
  assert.deepEqual(snapResize(box, {}, snapTargetsFrom([box]), 6), { box, guides: [] });
});

test("snapResize: no deja la caja por debajo de 1 px", () => {
  const targets = snapTargetsFrom([{ x: 100, y: 0, w: 10, h: 10 }]);
  assert.deepEqual(snapResize({ x: 103, y: 0, w: 4, h: 4 }, { x: "max" }, snapTargetsFrom([{ x: 103, y: 0, w: 0, h: 0 }]), 6).box.w, 4);
  assert.equal(snapResize({ x: 98, y: 0, w: 5, h: 4 }, { x: "min" }, targets, 6).box.w, 3);
});
