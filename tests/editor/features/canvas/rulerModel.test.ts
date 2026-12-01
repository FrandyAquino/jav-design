import assert from "node:assert/strict";
import { test } from "node:test";
import {
  RULER_LABEL_PX, RULER_SIZE, addGuide, dropRemovesGuide, formatRulerValue, guideLabel, guidesOp, moveGuide, removeGuide, rulerMinor, rulerStep, rulerTicks,
  screenToWorld, worldToScreen, planGuideEdit,
} from "../../../../src/editor/features/canvas/rulerModel.ts";
import { MAX_PAGE_GUIDES } from "../../../../src/core/model/canvasGuides.ts";

test("rulerStep: números a ≥ 60 px de pantalla en todo el rango de zoom", () => {
  for (const zoom of [0.05, 0.1, 0.33, 0.6, 1, 1.5, 2, 4, 8]) {
    const step = rulerStep(zoom);
    assert.ok(step * zoom >= RULER_LABEL_PX, `zoom ${zoom}`);
  }
  assert.equal(rulerStep(1), 100);
  assert.equal(rulerStep(8), 10);
  assert.equal(rulerStep(0.05), 2000);
  assert.equal(rulerStep(Number.NaN), 100);
});

test("rulerMinor subdivide sin bajar de 6 px y en enteros", () => {
  assert.equal(rulerMinor(100, 1), 10);
  assert.equal(rulerMinor(10, 8), 1);
  assert.equal(rulerMinor(25, 3), 5);
  assert.equal(rulerMinor(1, 100), 1);
});

test("rulerTicks: origen del mundo en la cámara, marcas mayores múltiplos del paso", () => {
  const ticks = rulerTicks(50, 1, 400);
  const zero = ticks.find((t) => t.value === 0)!;
  assert.equal(zero.pos, 50);
  assert.equal(zero.major, true);
  assert.ok(ticks.every((t) => t.pos >= 0 && t.pos <= 400));
  assert.ok(ticks.filter((t) => t.major).every((t) => t.value % 100 === 0));
  assert.ok(Object.is(ticks.find((t) => t.pos === 50)!.value, 0), "sin -0");
  // Desplazado y con zoom: la posición en pantalla es value · zoom + offset.
  for (const t of rulerTicks(-1234, 2.5, 800)) assert.ok(Math.abs(t.pos - (t.value * 2.5 - 1234)) < 1e-9);
  // Acotado por la longitud, no por el zoom.
  assert.ok(rulerTicks(0, 8, 1000).length <= 1000 / 6 + 2);
  assert.ok(rulerTicks(0, 0.05, 1000).length <= 1000 / 6 + 2);
  assert.deepEqual(rulerTicks(0, 0, 100), []);
});

test("formatRulerValue: miles, decimales y negativos", () => {
  assert.equal(formatRulerValue(1200), "1 200");
  assert.equal(formatRulerValue(-50), "−50");
  assert.equal(formatRulerValue(10.5), "10,5");
  assert.equal(formatRulerValue(-0.001), "0");
});

test("screenToWorld: con y sin ajuste a píxeles, inverso de worldToScreen", () => {
  assert.equal(screenToWorld(130, 80, 0.5, true), 100);
  assert.equal(screenToWorld(81, 80, 4, true), 0);
  assert.equal(screenToWorld(81, 80, 4, false), 0.25);
  assert.equal(worldToScreen(100, 80, 0.5), 130);
});

test("dropRemovesGuide: volver a la regla de origen o salir del viewport borra", () => {
  const size = { w: 800, h: 600 };
  assert.equal(dropRemovesGuide("x", { x: RULER_SIZE - 1, y: 300 }, size), true);
  assert.equal(dropRemovesGuide("x", { x: 200, y: 5 }, size), false, "una guía vertical puede soltarse sobre la regla de arriba");
  assert.equal(dropRemovesGuide("y", { x: 300, y: 4 }, size), true);
  assert.equal(dropRemovesGuide("y", { x: 300, y: 801 }, size), true);
  assert.equal(dropRemovesGuide("y", { x: 300, y: 200 }, size), false);
});

test("añadir, mover y quitar guías no muta y respeta el tope", () => {
  const start = [{ axis: "x" as const, at: 10 }];
  const added = addGuide(start, { axis: "y", at: 20 })!;
  assert.deepEqual(added, [{ axis: "x", at: 10 }, { axis: "y", at: 20 }]);
  assert.equal(start.length, 1);
  assert.deepEqual(moveGuide(added, 1, 30), [{ axis: "x", at: 10 }, { axis: "y", at: 30 }]);
  assert.deepEqual(removeGuide(added, 0), [{ axis: "y", at: 20 }]);
  const full = Array.from({ length: MAX_PAGE_GUIDES }, (_, i) => ({ axis: "x" as const, at: i }));
  assert.equal(addGuide(full, { axis: "x", at: 1 }), null);
});

test("guidesOp: un updatePage; sin guías manda null", () => {
  assert.deepEqual(guidesOp("p1", [{ axis: "x", at: 1 }]), { op: "updatePage", page: "p1", props: { guides: [{ axis: "x", at: 1 }] } });
  assert.deepEqual(guidesOp("p1", []), { op: "updatePage", page: "p1", props: { guides: null } });
  assert.equal(guideLabel({ axis: "y", at: 1500 }), "Guía horizontal en y = 1 500");
});


test("un gesto de guía se cancela al cambiar documento, página o lista base", async () => {
  const { sameGuideContext } = await import("../../../../src/editor/features/canvas/rulerModel.ts");
  const start = { docId: "a", pageId: "p", base: [{ axis: "x" as const, at: 100 }] };
  assert.equal(sameGuideContext(start, "a", "p", [{ axis: "x", at: 100 }]), true);
  assert.equal(sameGuideContext(start, "b", "p", start.base), false);
  assert.equal(sameGuideContext(start, "a", "other", start.base), false);
  assert.equal(sameGuideContext(start, "a", "p", [{ axis: "x", at: 101 }]), false);
  assert.equal(sameGuideContext(start, "a", "p", []), false);
});

test("edición numérica de guías: conserva formato, vecinos y lista original", () => {
  const base = [{ axis: "x" as const, at: 10 }, { axis: "y" as const, at: 20 }];
  const ctx = { docId: "doc", pageId: "page", base };
  assert.deepEqual(planGuideEdit(ctx, ctx, { action: "set", index: 0, at: 12.75 }), guidesOp("page", [{ axis: "x", at: 12.75 }, base[1]]));
  assert.deepEqual(planGuideEdit(ctx, ctx, { action: "remove", index: 0 }), guidesOp("page", [base[1]]));
  assert.deepEqual(planGuideEdit(ctx, ctx, { action: "add", axis: "y" }), guidesOp("page", [...base, { axis: "y", at: 0 }]));
  assert.equal(base[0].at, 10);
});

test("edición numérica rechaza contexto obsoleto, índices ausentes, posición inválida y exceso de guías", () => {
  const ctx = { docId: "doc", pageId: "page", base: [{ axis: "x" as const, at: 10 }] };
  const edit = { action: "set" as const, index: 0, at: 20 };
  for (const current of [{ ...ctx, docId: "other" }, { ...ctx, pageId: "other" }, { ...ctx, base: [] }, { ...ctx, base: [{ axis: "x" as const, at: 99 }] }]) {
    assert.throws(() => planGuideEdit(ctx, current, edit), /cambiaron/);
  }
  for (const index of [-1, 1, 0.5]) assert.throws(() => planGuideEdit(ctx, ctx, { ...edit, index }), /no existe/);
  for (const at of [NaN, Infinity, 100001]) assert.throws(() => planGuideEdit(ctx, ctx, { ...edit, at }), /límites/);
  const full = { ...ctx, base: Array.from({ length: MAX_PAGE_GUIDES }, () => ctx.base[0]) };
  assert.throws(() => planGuideEdit(full, full, { action: "add", axis: "x" }), /límites/);
});
