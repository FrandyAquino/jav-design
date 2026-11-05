import assert from "node:assert/strict";
import { test } from "node:test";
import {
  apply,
  composeTransform,
  type Corner,
  flipPatch,
  type GroupItem,
  groupResizeRect,
  type Handle,
  HANDLES,
  invert,
  isFlipped,
  localAxisScale,
  type Mat2,
  multiply,
  nodeMatrix,
  normalizeRotation,
  resizeRotated,
  resizeAnchor,
  resizeBox,
  ROTATION_SNAP,
  rotatedAabb,
  snapRotation,
  type TransformProps,
  transformCss,
} from "../../../src/core/model/transform.ts";

const close = (a: number, b: number, eps = 1e-9, msg?: string) => assert.ok(Math.abs(a - b) <= eps, msg ?? `${a} ≈ ${b}`);
const closeMat = (m: Mat2, n: Mat2, eps = 1e-9) => m.forEach((v, i) => close(v, n[i]!, eps, `${JSON.stringify(m)} ≈ ${JSON.stringify(n)}`));

test("normalizeRotation: intervalo (−180, 180], 2 decimales y −0 → 0", () => {
  assert.equal(normalizeRotation(190), -170);
  assert.equal(normalizeRotation(-180), 180);
  assert.equal(normalizeRotation(180), 180);
  assert.equal(normalizeRotation(360), 0);
  assert.equal(normalizeRotation(-360), 0);
  assert.equal(normalizeRotation(400), 40);
  assert.equal(normalizeRotation(-190), 170);
  assert.equal(normalizeRotation(12.345), 12.35);
  assert.equal(normalizeRotation(-179.999), 180);
  assert.ok(Object.is(normalizeRotation(-0), 0));
  assert.ok(Object.is(normalizeRotation(-0.001), 0));
  assert.equal(normalizeRotation(Number.NaN), 0);
  assert.equal(normalizeRotation(Number.POSITIVE_INFINITY), 0);
});

test("snapRotation: 1° sin Mayús, 15° con Mayús, normalizado", () => {
  assert.equal(ROTATION_SNAP, 15);
  assert.equal(snapRotation(22, true), 15);
  assert.equal(snapRotation(23, true), 30);
  assert.equal(snapRotation(22.4, false), 22);
  assert.equal(snapRotation(22.6, false), 23);
  assert.equal(snapRotation(-22, true), -15);
  assert.equal(snapRotation(185, true), 180);
  assert.equal(snapRotation(200, false), -160);
  assert.ok(Object.is(snapRotation(-0.3, false), 0));
});

test("nodeMatrix: identidad, rotación exacta en 90° y volteos", () => {
  assert.deepEqual(nodeMatrix({}), [1, 0, 0, 1]);
  assert.deepEqual(nodeMatrix({ rotation: 90 }), [0, 1, -1, 0]);
  assert.deepEqual(nodeMatrix({ rotation: 180 }), [-1, 0, 0, -1]);
  assert.deepEqual(nodeMatrix({ rotation: -90 }), [0, -1, 1, 0]);
  assert.deepEqual(nodeMatrix({ flipX: true }), [-1, 0, 0, 1]);
  assert.deepEqual(nodeMatrix({ flipY: true }), [1, 0, 0, -1]);
  const c = Math.cos(Math.PI / 6);
  closeMat(nodeMatrix({ rotation: 30 }), [c, 0.5, -0.5, c]);
  // M = R · S: la columna x sale volteada.
  closeMat(nodeMatrix({ rotation: 30, flipX: true }), [-c, -0.5, -0.5, c]);
  assert.deepEqual(nodeMatrix({ rotation: Number.NaN }), [1, 0, 0, 1]);
});

test("multiply, invert, apply e isFlipped", () => {
  const r = nodeMatrix({ rotation: 30 });
  const s = nodeMatrix({ flipX: true });
  closeMat(multiply(r, s), nodeMatrix({ rotation: 30, flipX: true }));
  closeMat(multiply(r, invert(r)), [1, 0, 0, 1]);
  closeMat(multiply(invert(r), r), [1, 0, 0, 1]);
  const m = nodeMatrix({ rotation: 47, flipY: true });
  const p = apply(m, { x: 3, y: -7 });
  const back = apply(invert(m), p);
  close(back.x, 3);
  close(back.y, -7);
  assert.deepEqual(apply(nodeMatrix({ rotation: 90 }), { x: 1, y: 0 }), { x: 0, y: 1 });
  // multiply(m, n) aplica primero n.
  const q = apply(multiply(r, s), { x: 2, y: 5 });
  const q2 = apply(r, apply(s, { x: 2, y: 5 }));
  close(q.x, q2.x);
  close(q.y, q2.y);
  assert.equal(isFlipped(nodeMatrix({})), false);
  assert.equal(isFlipped(nodeMatrix({ flipX: true })), true);
  assert.equal(isFlipped(nodeMatrix({ flipY: true, rotation: 33 })), true);
  assert.equal(isFlipped(nodeMatrix({ flipX: true, flipY: true })), false);
});

test("transformCss: cada combinación y undefined sin nada", () => {
  assert.equal(transformCss({}), undefined);
  assert.equal(transformCss({ rotation: 0 }), undefined);
  assert.equal(transformCss({ rotation: 360 }), undefined);
  assert.equal(transformCss({ rotation: -360, flipX: false, flipY: false }), undefined);
  assert.equal(transformCss({ rotation: Number.NaN }), undefined);
  assert.equal(transformCss({ rotation: 30 }), "rotate(30deg)");
  assert.equal(transformCss({ rotation: -12.5 }), "rotate(-12.5deg)");
  assert.equal(transformCss({ rotation: 300 }), "rotate(300deg)");
  assert.equal(transformCss({ flipX: true }), "scale(-1, 1)");
  assert.equal(transformCss({ flipY: true }), "scale(1, -1)");
  assert.equal(transformCss({ flipX: true, flipY: true }), "scale(-1, -1)");
  assert.equal(transformCss({ rotation: -12.5, flipY: true }), "rotate(-12.5deg) scale(1, -1)");
  assert.equal(transformCss({ rotation: -12.5, flipX: true, flipY: true }), "rotate(-12.5deg) scale(-1, -1)");
  assert.equal(transformCss({ rotation: 1e-7 }), undefined);
  assert.equal(transformCss({ rotation: 33.333333333 }), "rotate(33.3333deg)");
});

test("rotatedAabb", () => {
  assert.deepEqual(rotatedAabb(100, 50, 0), { w: 100, h: 50 });
  assert.deepEqual(rotatedAabb(100, 50, 90), { w: 50, h: 100 });
  assert.deepEqual(rotatedAabb(100, 50, -90), { w: 50, h: 100 });
  assert.deepEqual(rotatedAabb(100, 50, 180), { w: 100, h: 50 });
  const r = rotatedAabb(100, 50, 45);
  close(r.w, 106.066017, 1e-5);
  close(r.h, 106.066017, 1e-5);
  assert.deepEqual(rotatedAabb(100, 400, 90), { w: 400, h: 100 });
});

test("flipPatch: alterna el volteo y cambia el signo de la rotación", () => {
  assert.deepEqual(flipPatch({ rotation: 30 }, "x"), { rotation: -30, flipX: true });
  assert.deepEqual(flipPatch({ flipX: true }, "x"), { rotation: null, flipX: null });
  assert.deepEqual(flipPatch({}, "y"), { rotation: null, flipY: true });
  assert.deepEqual(flipPatch({ rotation: -45, flipY: true }, "y"), { rotation: 45, flipY: null });
  assert.deepEqual(flipPatch({ rotation: 300, flipX: true }, "y"), { rotation: 60, flipY: true });
  assert.deepEqual(flipPatch({ rotation: 180 }, "x"), { rotation: 180, flipX: true });
  // Voltear dos veces vuelve exactamente al original (aplicando el parche).
  const start: TransformProps = { rotation: 25 };
  const p1 = flipPatch(start, "x");
  const mid: TransformProps = { rotation: p1.rotation ?? undefined, flipX: p1.flipX ?? undefined };
  const p2 = flipPatch(mid, "x");
  assert.deepEqual(p2, { rotation: 25, flipX: null });
  // Equivale a voltear en ejes de pantalla: S(−1,1)·M.
  for (const t of [{ rotation: 37 }, { rotation: -120, flipY: true }, { rotation: 10, flipX: true }] as TransformProps[]) {
    for (const axis of ["x", "y"] as const) {
      const p = flipPatch(t, axis);
      const after: TransformProps = {
        rotation: p.rotation ?? undefined,
        flipX: axis === "x" ? p.flipX === true : t.flipX,
        flipY: axis === "y" ? p.flipY === true : t.flipY,
      };
      const screen: Mat2 = axis === "x" ? [-1, 0, 0, 1] : [1, 0, 0, -1];
      closeMat(nodeMatrix(after), multiply(screen, nodeMatrix(t)));
    }
  }
});

test("composeTransform: forma canónica e igual a Mp·Mh", () => {
  assert.deepEqual(composeTransform({ rotation: 30 }, { rotation: 10 }), { rotation: 40 });
  assert.deepEqual(composeTransform({ flipX: true }, { rotation: 10 }), { rotation: -10, flipX: true });
  assert.deepEqual(composeTransform({ flipX: true }, { flipX: true }), {});
  assert.deepEqual(composeTransform({}, {}), {});
  assert.deepEqual(composeTransform({ rotation: 90 }, {}), { rotation: 90 });
  assert.deepEqual(composeTransform({ rotation: 170 }, { rotation: 20 }), { rotation: -170 });
  const cases: TransformProps[] = [{}, { rotation: 30 }, { flipX: true }, { flipY: true, rotation: -70 }, { flipX: true, flipY: true, rotation: 15 }];
  for (const p of cases) {
    for (const c of cases) {
      closeMat(nodeMatrix(composeTransform(p, c)), multiply(nodeMatrix(p), nodeMatrix(c)), 1e-9);
    }
  }
});

/** Fórmula de redimensionado de `Canvas.tsx` antes de la spec 013 (sin rotación). */
function legacyResize(d: { x: number; y: number; w: number; h: number }, handle: Corner, dx: number, dy: number, absolute: boolean) {
  const west = handle.includes("w");
  const north = handle.includes("n");
  const w = Math.max(1, Math.round(west ? d.w - dx : d.w + dx));
  const h = Math.max(1, Math.round(north ? d.h - dy : d.h + dy));
  const patch: { x?: number; y?: number; width: number; height: number } = { width: w, height: h };
  if (absolute) {
    if (west) patch.x = Math.round(d.x + d.w - w);
    if (north) patch.y = Math.round(d.y + d.h - h);
  }
  return patch;
}

const CORNERS: Corner[] = ["nw", "ne", "sw", "se"];

test("resizeRotated sin rotación ni volteo = la fórmula de siempre en las 4 esquinas", () => {
  const starts = [
    { x: 0, y: 0, w: 100, h: 50 },
    { x: 10.5, y: -20.25, w: 33.3, h: 7 },
    { x: -400, y: 1200, w: 1, h: 1 },
  ];
  const deltas = [
    { x: 0, y: 0 },
    { x: 12, y: -8 },
    { x: -0.4, y: 0.6 },
    { x: 37.7, y: 19.2 },
    { x: -500, y: -500 },
    { x: 500, y: 300 },
    { x: 0.5, y: -0.5 },
  ];
  for (const t of [{}, { rotation: 0 }, { rotation: 360, flipX: false }] as TransformProps[]) {
    for (const s of starts) {
      for (const corner of CORNERS) {
        for (const d of deltas) {
          for (const absolute of [true, false]) {
            assert.deepEqual(resizeRotated(s, t, corner, d, absolute), legacyResize(s, corner, d.x, d.y, absolute), JSON.stringify({ s, t, corner, d, absolute }));
          }
        }
      }
    }
  }
});

/** Esquina local `c` de una caja (en el padre), con su transformación desde el centro. */
function cornerPos(box: { x: number; y: number; width: number; height: number }, t: TransformProps, c: Corner) {
  const m = nodeMatrix(t);
  const lx = (c.includes("w") ? -1 : 1) * (box.width / 2);
  const ly = (c.includes("n") ? -1 : 1) * (box.height / 2);
  const p = apply(m, { x: lx, y: ly });
  return { x: box.x + box.width / 2 + p.x, y: box.y + box.height / 2 + p.y };
}

const OPPOSITE: Record<Corner, Corner> = { nw: "se", ne: "sw", sw: "ne", se: "nw" };

test("resizeRotated girado o volteado: la esquina opuesta queda fija", () => {
  const start = { x: 100, y: 200, w: 200, h: 100 };
  const transforms: TransformProps[] = [{ rotation: 90 }, { rotation: -90 }, { rotation: 30 }, { flipX: true }, { flipY: true }, { rotation: 45, flipX: true }, { rotation: 135, flipX: true, flipY: true }];
  for (const t of transforms) {
    for (const corner of CORNERS) {
      for (const d of [{ x: 40, y: 0 }, { x: 0, y: 40 }, { x: -25, y: 33 }]) {
        const r = resizeRotated(start, t, corner, d, true);
        assert.ok(r.x !== undefined && r.y !== undefined);
        const before = cornerPos({ x: start.x, y: start.y, width: start.w, height: start.h }, t, OPPOSITE[corner]);
        const after = cornerPos({ x: r.x, y: r.y, width: r.width, height: r.height }, t, OPPOSITE[corner]);
        // x/y se redondean a enteros: la esquina se mueve como mucho medio píxel por eje.
        close(after.x, before.x, 0.5 + 1e-9, `${JSON.stringify({ t, corner, d })} x`);
        close(after.y, before.y, 0.5 + 1e-9, `${JSON.stringify({ t, corner, d })} y`);
      }
    }
  }
});

test("resizeRotated a 90°: el delta en pantalla se convierte a ejes locales", () => {
  // Girado 90°, «abajo» en el padre es +x local: arrastrar se 40 hacia abajo ensancha.
  const r = resizeRotated({ x: 0, y: 0, w: 200, h: 100 }, { rotation: 90 }, "se", { x: 0, y: 40 }, true);
  assert.equal(r.width, 240);
  assert.equal(r.height, 100);
  // flipX: arrastrar la esquina local «se» (a la izquierda en pantalla) hacia la izquierda ensancha.
  const f = resizeRotated({ x: 0, y: 0, w: 200, h: 100 }, { flipX: true }, "se", { x: -30, y: 0 }, true);
  assert.deepEqual(f, { x: -30, y: 0, width: 230, height: 100 });
});

test("resizeRotated con absolute: false no devuelve x/y y respeta el mínimo de 1", () => {
  const r = resizeRotated({ x: 5, y: 5, w: 200, h: 100 }, { rotation: 30, flipY: true }, "nw", { x: 20, y: 10 }, false);
  assert.ok(!("x" in r) && !("y" in r));
  const tiny = resizeRotated({ x: 0, y: 0, w: 10, h: 10 }, { rotation: 90 }, "se", { x: 500, y: -500 }, false);
  assert.deepEqual(tiny, { width: 1, height: 1 });
});

// --- Spec 014: resizeBox, lados, Mayús, Alt y redimensionado de grupo ---

/** Punto local (en medias cajas desde el centro) de una caja en el padre, con su transformación. */
function localPoint(box: { x: number; y: number; width: number; height: number }, t: TransformProps, u: number, v: number) {
  const p = apply(nodeMatrix(t), { x: (u * box.width) / 2, y: (v * box.height) / 2 });
  return { x: box.x + box.width / 2 + p.x, y: box.y + box.height / 2 + p.y };
}

test("HANDLES y resizeAnchor", () => {
  assert.deepEqual([...HANDLES], ["nw", "n", "ne", "e", "se", "s", "sw", "w"]);
  assert.deepEqual(resizeAnchor("se", false), { x: -1, y: -1 });
  assert.deepEqual(resizeAnchor("nw", false), { x: 1, y: 1 });
  assert.deepEqual(resizeAnchor("e", false), { x: -1, y: 0 });
  assert.deepEqual(resizeAnchor("n", false), { x: 0, y: 1 });
  for (const h of HANDLES) assert.deepEqual(resizeAnchor(h, true), { x: 0, y: 0 });
});

test("resizeBox con esquina, sin modificadores ni rotación = resizeRotated = fórmula de siempre", () => {
  const starts = [
    { x: 0, y: 0, w: 100, h: 50 },
    { x: 10.5, y: -20.25, w: 33.3, h: 7 },
  ];
  const deltas = [
    { x: 0, y: 0 },
    { x: 12, y: -8 },
    { x: 37.7, y: 19.2 },
    { x: -500, y: -500 },
  ];
  for (const s of starts) {
    for (const corner of CORNERS) {
      for (const d of deltas) {
        for (const absolute of [true, false]) {
          assert.deepEqual(resizeBox(s, {}, corner, d, { absolute }), legacyResize(s, corner, d.x, d.y, absolute));
          assert.deepEqual(resizeBox(s, { rotation: 30 }, corner, d, { absolute }), resizeRotated(s, { rotation: 30 }, corner, d, absolute));
        }
      }
    }
  }
});

test("resizeBox: lados escriben solo su eje", () => {
  const s = { x: 10, y: 20, w: 200, h: 100 };
  assert.deepEqual(resizeBox(s, {}, "e", { x: 30, y: 99 }, { absolute: true }), { width: 230 });
  assert.deepEqual(resizeBox(s, {}, "w", { x: 30, y: 99 }, { absolute: true }), { width: 170, x: 40 });
  assert.deepEqual(resizeBox(s, {}, "w", { x: -30, y: 0 }, { absolute: true }), { width: 230, x: -20 });
  assert.deepEqual(resizeBox(s, {}, "n", { x: 99, y: -20 }, { absolute: true }), { height: 120, y: 0 });
  assert.deepEqual(resizeBox(s, {}, "s", { x: 99, y: 15 }, { absolute: true }), { height: 115 });
  assert.deepEqual(resizeBox(s, {}, "w", { x: 30, y: 0 }, { absolute: false }), { width: 170 });
});

test("resizeBox Mayús: proporción con el eje de mayor cambio relativo", () => {
  const s = { x: 0, y: 0, w: 200, h: 100 };
  // 100/200 = 0.5 > 10/100: manda el ancho.
  assert.deepEqual(resizeBox(s, {}, "se", { x: 100, y: 10 }, { absolute: true, keepRatio: true }), { width: 300, height: 150 });
  // 50/200 = 0.25 > 10/100.
  assert.deepEqual(resizeBox(s, {}, "se", { x: 50, y: 10 }, { absolute: true, keepRatio: true }), { width: 250, height: 125 });
  // 5/200 < 30/100: manda el alto.
  assert.deepEqual(resizeBox(s, {}, "se", { x: 5, y: 30 }, { absolute: true, keepRatio: true }), { width: 260, height: 130 });
  // nw: el ancla sigue siendo la esquina opuesta.
  assert.deepEqual(resizeBox(s, {}, "nw", { x: -100, y: 0 }, { absolute: true, keepRatio: true }), { width: 300, height: 150, x: -100, y: -50 });
  // Lado e: el alto crece centrado.
  assert.deepEqual(resizeBox(s, {}, "e", { x: 100, y: 0 }, { absolute: true, keepRatio: true }), { width: 300, height: 150, y: -25 });
  assert.deepEqual(resizeBox(s, {}, "s", { x: 0, y: 50 }, { absolute: true, keepRatio: true }), { width: 300, height: 150, x: -50 });
  // Sin relación (w < 1): se ignora.
  assert.deepEqual(resizeBox({ x: 0, y: 0, w: 0.5, h: 100 }, {}, "e", { x: 10, y: 0 }, { absolute: true, keepRatio: true }), { width: 11 });
});

test("resizeBox Alt: desde el centro; Mayús + Alt", () => {
  const s = { x: 0, y: 0, w: 200, h: 100 };
  assert.deepEqual(resizeBox(s, {}, "e", { x: 20, y: 0 }, { absolute: true, fromCenter: true }), { width: 240, x: -20 });
  assert.deepEqual(resizeBox(s, {}, "se", { x: 10, y: 5 }, { absolute: true, fromCenter: true }), { width: 220, height: 110, x: -10, y: -5 });
  assert.deepEqual(resizeBox(s, {}, "e", { x: 50, y: 0 }, { absolute: true, fromCenter: true, keepRatio: true }), { width: 300, height: 150, x: -50, y: -25 });
  assert.deepEqual(resizeBox(s, {}, "e", { x: 20, y: 0 }, { absolute: false, fromCenter: true }), { width: 240 });
  // Girado: el centro queda fijo.
  const t: TransformProps = { rotation: 30 };
  const r = resizeBox(s, t, "se", { x: 17, y: 23 }, { absolute: true, fromCenter: true });
  assert.ok(r.x !== undefined && r.y !== undefined && r.width !== undefined && r.height !== undefined);
  close(r.x + r.width / 2, 100, 0.5 + 1e-9);
  close(r.y + r.height / 2, 50, 0.5 + 1e-9);
});

test("resizeBox: mínimo 1 px sin cruzar el borde opuesto", () => {
  const s = { x: 0, y: 0, w: 20, h: 10 };
  assert.deepEqual(resizeBox(s, {}, "e", { x: -500, y: 0 }, { absolute: true }), { width: 1 });
  assert.deepEqual(resizeBox(s, {}, "w", { x: 500, y: 0 }, { absolute: true }), { width: 1, x: 19 });
  assert.deepEqual(resizeBox(s, {}, "se", { x: -500, y: -500 }, { absolute: true, keepRatio: true }), { width: 2, height: 1 });
});

test("resizeBox girado o volteado con lados: el lado opuesto queda fijo", () => {
  const start = { x: 100, y: 200, w: 200, h: 100 };
  // A 90°, +y en el padre es +x local: el lado e se arrastra hacia abajo.
  const r = resizeBox(start, { rotation: 90 }, "e", { x: 0, y: 40 }, { absolute: true });
  assert.equal(r.width, 240);
  assert.ok(!("height" in r));
  const sides: [Handle, number, number][] = [["e", -1, 0], ["w", 1, 0], ["n", 0, 1], ["s", 0, -1]];
  for (const t of [{ rotation: 90 }, { rotation: 30 }, { flipX: true }, { rotation: -60, flipY: true }] as TransformProps[]) {
    for (const [h, u, v] of sides) {
      const res = resizeBox(start, t, h, { x: 23, y: -17 }, { absolute: true });
      const box = { x: res.x!, y: res.y!, width: res.width ?? start.w, height: res.height ?? start.h };
      const before = localPoint({ x: start.x, y: start.y, width: start.w, height: start.h }, t, u, v);
      const after = localPoint(box, t, u, v);
      close(after.x, before.x, 0.5 + 1e-9, `${JSON.stringify({ t, h })} x`);
      close(after.y, before.y, 0.5 + 1e-9, `${JSON.stringify({ t, h })} y`);
    }
  }
  // flipX: el lado local «e» está a la izquierda en pantalla.
  assert.deepEqual(resizeBox({ x: 0, y: 0, w: 200, h: 100 }, { flipX: true }, "e", { x: -30, y: 0 }, { absolute: true }), { width: 230, x: -30, y: 0 });
  assert.deepEqual(resizeBox({ x: 0, y: 0, w: 200, h: 100 }, { rotation: 30 }, "e", { x: 10, y: 10 }, { absolute: false }).height, undefined);
});

const ID: Mat2 = [1, 0, 0, 1];
const item = (x: number, y: number, w: number, h: number, A: Mat2 = ID, absolute = true): GroupItem => ({
  box: { x, y, w, h },
  center: { x: x + w / 2, y: y + h / 2 },
  A,
  toParent: ID,
  absolute,
});

test("localAxisScale", () => {
  assert.deepEqual(localAxisScale(ID, 2, 3), { x: 2, y: 3 });
  assert.deepEqual(localAxisScale(nodeMatrix({ rotation: 90 }), 2, 3), { x: 3, y: 2 });
  const r = localAxisScale(nodeMatrix({ rotation: 45 }), 2, 1);
  close(r.x, Math.sqrt(2.5));
  close(r.y, Math.sqrt(2.5));
});

test("groupResizeRect: escala ×2 en x dentro de la caja común", () => {
  const g0 = { x: 0, y: 0, w: 200, h: 100 };
  const g1 = { x: 0, y: 0, w: 400, h: 100 };
  assert.deepEqual(groupResizeRect(item(0, 0, 50, 100), g0, g1), { width: 100, x: 0 });
  assert.deepEqual(groupResizeRect(item(150, 20, 50, 40), g0, g1), { width: 100, x: 300 });
  // Auto layout: solo tamaños.
  assert.deepEqual(groupResizeRect(item(150, 20, 50, 40, ID, false), g0, g1), { width: 100 });
  // Ancla al otro lado (w): la caja común crece hacia la izquierda.
  assert.deepEqual(groupResizeRect(item(150, 20, 50, 40), g0, { x: -200, y: 0, w: 400, h: 100 }), { width: 100, x: 100 });
  // Sin cambio: nada.
  assert.deepEqual(groupResizeRect(item(150, 20, 50, 40), g0, g0), {});
});

test("groupResizeRect: rotación conservada (90° intercambia, 45° usa localAxisScale)", () => {
  const g0 = { x: 0, y: 0, w: 200, h: 200 };
  const g1 = { x: 0, y: 0, w: 400, h: 200 };
  // Caja 100×40 girada 90° con centro en (100, 100): visualmente 40×100.
  const rot = item(50, 80, 100, 40, nodeMatrix({ rotation: 90 }));
  assert.deepEqual(groupResizeRect(rot, g0, g1), { height: 80, x: 150, y: 60 });
  const r45 = item(50, 80, 100, 40, nodeMatrix({ rotation: 45 }));
  const f = localAxisScale(nodeMatrix({ rotation: 45 }), 2, 1);
  const out = groupResizeRect(r45, g0, g1);
  assert.equal(out.width, Math.round(100 * f.x));
  assert.equal(out.height, Math.round(40 * f.y));
  // El centro (100,100) → (200,100).
  close(out.x! + out.width! / 2, 200, 0.5 + 1e-9);
  close(out.y! + out.height! / 2, 100, 0.5 + 1e-9);
  // toParent: un padre girado 90° convierte el desplazamiento del mundo a sus ejes.
  const child: GroupItem = { box: { x: 0, y: 0, w: 20, h: 20 }, center: { x: 110, y: 10 }, A: nodeMatrix({ rotation: 90 }), toParent: invert(nodeMatrix({ rotation: 90 })), absolute: true };
  const c = groupResizeRect(child, { x: 100, y: 0, w: 20, h: 20 }, { x: 100, y: 0, w: 40, h: 20 });
  // Δcentro mundo = (+10, 0) → padre (0, −10); alto local ×2.
  assert.deepEqual(c, { height: 40, y: -20 });
});

// --- Spec 015: límites en resizeBox ---

test("resizeBox con limits: máximo, mínimo sin mover el borde opuesto y Alt con límite", () => {
  const s = { x: 100, y: 20, w: 200, h: 100 };
  assert.deepEqual(resizeBox(s, {}, "e", { x: 100, y: 0 }, { absolute: true, limits: { maxW: 250 } }), { width: 250 });
  // Lado w con mínimo 150: el borde derecho (300) no se mueve.
  assert.deepEqual(resizeBox(s, {}, "w", { x: 80, y: 0 }, { absolute: true, limits: { minW: 150 } }), { width: 150, x: 150 });
  // Alt: el centro (200) se mantiene.
  const alt = resizeBox(s, {}, "e", { x: 100, y: 0 }, { absolute: true, fromCenter: true, limits: { maxW: 250 } });
  assert.deepEqual(alt, { width: 250, x: 75 });
  assert.equal(alt.x! + alt.width! / 2, s.x + s.w / 2);
  // Girado: el ancla (esquina nw) sigue fija en el padre.
  const t = { rotation: 30 };
  const r = resizeBox(s, t, "se", { x: 200, y: 200 }, { absolute: true, limits: { maxW: 220, maxH: 120 } });
  assert.equal(r.width, 220);
  assert.equal(r.height, 120);
  const before = localPoint({ x: s.x, y: s.y, width: s.w, height: s.h }, t, -1, -1);
  const after = localPoint({ x: r.x!, y: r.y!, width: r.width!, height: r.height! }, t, -1, -1);
  assert.ok(Math.abs(before.x - after.x) <= 1 && Math.abs(before.y - after.y) <= 1);
  // Sin limits o con límites vacíos, la salida no cambia.
  for (const h of HANDLES) {
    const d = { x: 37, y: -21 };
    assert.deepEqual(resizeBox(s, {}, h, d, { absolute: true, limits: {} }), resizeBox(s, {}, h, d, { absolute: true }));
  }
});

test("resizeBox: round opcional (Sprint 6 · ajuste a píxeles desactivado) conserva centésimas", async () => {
  const { resizeBox } = await import("../../../src/core/model/transform.ts");
  const start = { x: 0, y: 0, w: 100, h: 50 };
  const fine = (v: number) => Math.round(v * 100) / 100;
  assert.deepEqual(resizeBox(start, {}, "se", { x: 10.256, y: 0.5 }, { absolute: true, round: fine }), { width: 110.26, height: 50.5 });
  assert.deepEqual(resizeBox(start, {}, "se", { x: 10.256, y: 0.5 }, { absolute: true }), { width: 110, height: 51 });
  assert.deepEqual(resizeBox(start, {}, "w", { x: 0.25, y: 0 }, { absolute: true, round: fine }), { width: 99.75, x: 0.25 });
});
