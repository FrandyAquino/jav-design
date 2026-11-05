import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_SPACING_PEERS, nearestPeers, smartMove, spacingSnapAxis } from "../../../../src/editor/features/canvas/spacingModel.ts";
import { SNAP_PX, guideSnapTargets, mergeTargets, snapMove, snapTargetsFrom, type WorldRect } from "../../../../src/editor/features/canvas/snap.ts";

const r = (x: number, y: number, w = 20, h = 20): WorldRect => ({ x, y, w, h });

test("entre dos vecinos: centra la caja con la misma separación a cada lado", () => {
  const peers = [r(0, 0), r(100, 0)];
  const s = spacingSnapAxis(r(51, 0), peers, "x", 3)!;
  assert.equal(s.delta, -1);
  assert.deepEqual(s.gaps.map((g) => [g.from, g.to]), [[20, 50], [70, 100]]);
  assert.ok(s.gaps.every((g) => g.axis === "x" && g.cross === 10));
});

test("detrás o delante de un par: repite la separación del par", () => {
  const peers = [r(0, 0), r(40, 0)];
  const after = spacingSnapAxis(r(82, 0), peers, "x", 3)!;
  assert.equal(after.delta, -2);
  assert.equal(after.gaps.length, 2);
  const before = spacingSnapAxis(r(-38, 0), peers, "x", 3)!;
  assert.equal(before.delta, -2);
});

test("en vertical funciona igual (columna)", () => {
  const s = spacingSnapAxis(r(0, 79), [r(0, 0), r(0, 40)], "y", 3)!;
  assert.equal(s.delta, 1);
  assert.ok(s.gaps.every((g) => g.axis === "y"));
});

test("umbral en px de pantalla: SNAP_PX / zoom", () => {
  const peers = [r(0, 0), r(100, 0)];
  // A zoom 2 el umbral es 3 px del mundo: 4 px de distancia no imantan; 2 sí.
  assert.equal(spacingSnapAxis(r(54, 0), peers, "x", SNAP_PX / 2), null);
  assert.ok(spacingSnapAxis(r(52, 0), peers, "x", SNAP_PX / 2));
  // A zoom 0,5 el umbral es 12 px del mundo.
  assert.ok(spacingSnapAxis(r(61, 0), peers, "x", SNAP_PX / 0.5));
});

test("sin falsos positivos: fuera de la fila, un solo vecino o sin sitio", () => {
  assert.equal(spacingSnapAxis(r(51, 100), [r(0, 0), r(100, 0)], "x", 3), null, "otra fila");
  assert.equal(spacingSnapAxis(r(51, 0), [r(0, 0)], "x", 3), null, "un solo vecino");
  assert.equal(spacingSnapAxis(r(15, 0, 90), [r(0, 0), r(100, 0)], "x", 50), null, "no cabe entre los dos sin pisarlos");
  // Detrás de un par, pero con otro hermano ocupando el sitio: no se coloca encima.
  assert.equal(spacingSnapAxis(r(82, 0), [r(0, 0), r(40, 0), r(85, 0)], "x", 3)?.delta ?? null, null);
});

test("determinista: el orden de los hermanos no cambia el resultado", () => {
  const peers = [r(0, 0), r(40, 0), r(160, 0), r(200, 0)];
  const a = spacingSnapAxis(r(99, 0), peers, "x", 3);
  const b = spacingSnapAxis(r(99, 0), [...peers].reverse(), "x", 3);
  assert.deepEqual(a, b);
  assert.equal(a!.delta, 1);
});

test("dibuja las separaciones iguales de toda la fila", () => {
  const s = spacingSnapAxis(r(121, 0), [r(0, 0), r(40, 0), r(80, 0)], "x", 3)!;
  assert.equal(s.delta, -1);
  assert.equal(s.gaps.length, 3);
});

test("smartMove: gana el imán que menos corrige; a igualdad, la alineación", () => {
  const peers = [r(0, 0), r(100, 0)];
  // Arrastre de una selección (su caja común) entre dos hermanos: el espaciado lo centra.
  const box = r(10, 0);
  const m = smartMove(box, 41, 0, snapTargetsFrom(peers), peers, 3);
  assert.equal(m.dx, 40);
  assert.equal(m.gaps.length, 2);
  // La alineación con el borde de un hermano en y se conserva junto al espaciado en x.
  assert.equal(m.dy, 0);
  // Sin hermanos en la fila solo actúa la alineación.
  const only = smartMove(r(0, 200), 98, 0, snapTargetsFrom(peers), [], 3);
  assert.equal(only.dx, 100);
  assert.deepEqual(only.gaps, []);
});

test("smartMove: sin ajuste a píxeles conserva decimales", () => {
  const m = smartMove(r(0, 500), 10.37, 0, null, [], 3, (v) => Math.round(v * 100) / 100);
  assert.equal(m.dx, 10.37);
  assert.equal(snapMove(r(0, 0), 1.26, 0, { xs: [], ys: [] }, 1, (v) => v).dx, 1.26);
});

test("guías manuales como objetivos de imán", () => {
  const t = mergeTargets(null, guideSnapTargets([{ axis: "x", at: 50 }, { axis: "y", at: 70 }]))!;
  const s = snapMove(r(0, 0), 32, 48, t, 3);
  assert.equal(s.dx, 30, "el borde derecho (20 + 30) cae en la guía x = 50");
  assert.equal(s.dy, 50, "el borde inferior cae en y = 70");
  assert.equal(mergeTargets(null, undefined), null);
});

test("nearestPeers acota y es estable", () => {
  const many = Array.from({ length: MAX_SPACING_PEERS + 20 }, (_, i) => r(i * 30, 0));
  const near = nearestPeers(r(0, 0), many);
  assert.equal(near.length, MAX_SPACING_PEERS);
  assert.equal(near[0], many[0]);
});
