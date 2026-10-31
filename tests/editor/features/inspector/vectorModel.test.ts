import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavNode, SubPath } from "../../../../src/core/model/types.ts";
import {
  ARROW_OPTIONS,
  VECTOR_COPY,
  arrowBatch,
  arrowsNeedStroke,
  capBatch,
  clampInnerRadius,
  clampPointCount,
  fillRuleBatch,
  hasOpenSubpath,
  hasRadius,
  innerPercentOf,
  innerRadiusBatch,
  isShape,
  joinBatch,
  pathSummary,
  pointCountBatch,
  pointCountOf,
  vectorAlignBlocker,
} from "../../../../src/editor/features/inspector/vectorModel.ts";

const sub = (n: number, closed?: boolean): SubPath => ({ points: Array.from({ length: n }, (_, i) => ({ x: i, y: i })), ...(closed ? { closed } : {}) });

test("pathSummary: singular, plural y vacío", () => {
  assert.equal(pathSummary([sub(14, true), sub(0)]), "1 subtrayecto · 14 puntos");
  assert.equal(pathSummary([sub(8, true), sub(6)]), "2 subtrayectos · 14 puntos");
  assert.equal(pathSummary([sub(1)]), "1 subtrayecto · 1 punto");
  assert.equal(pathSummary([]), "Sin puntos");
  assert.equal(pathSummary(undefined), "Sin puntos");
});

test("hasOpenSubpath: solo con algún subtrayecto abierto con puntos", () => {
  assert.equal(hasOpenSubpath([sub(4, true)]), false);
  assert.equal(hasOpenSubpath([sub(4, true), sub(2)]), true);
  assert.equal(hasOpenSubpath([sub(0)]), false);
  assert.equal(hasOpenSubpath(undefined), false);
});

test("lados y puntas: se acotan a 3–60 y se redondean; lo inválido no se envía", () => {
  assert.equal(clampPointCount(1), 3);
  assert.equal(clampPointCount(100), 60);
  assert.equal(clampPointCount(5.6), 6);
  assert.equal(clampPointCount(Number.NaN), null);
  assert.equal(clampPointCount("5"), null);
  assert.equal(clampPointCount(null), null);
});

test("pointCountBatch: valores por defecto, nombre del lote y sin cambio", () => {
  assert.equal(pointCountOf({ type: "polygon" }), 3);
  assert.equal(pointCountOf({ type: "star" }), 5);
  assert.deepEqual(pointCountBatch({ type: "polygon" }, 6), { label: "Polígono", props: { pointCount: 6 } });
  assert.deepEqual(pointCountBatch({ type: "star", pointCount: 5 }, 70), { label: "Estrella", props: { pointCount: 60 } });
  assert.equal(pointCountBatch({ type: "polygon" }, 3), null);
  assert.equal(pointCountBatch({ type: "polygon" }, null), null);
});

test("radio interior: % ↔ fracción, acotado a 1–100 %", () => {
  assert.equal(innerPercentOf(undefined), 38.2);
  assert.equal(innerPercentOf(0.5), 50);
  assert.equal(clampInnerRadius(50), 0.5);
  assert.equal(clampInnerRadius(0), 0.01);
  assert.equal(clampInnerRadius(250), 1);
  assert.equal(clampInnerRadius(null), null);
  assert.deepEqual(innerRadiusBatch({}, 50), { label: "Estrella", props: { innerRadius: 0.5 } });
  assert.equal(innerRadiusBatch({ innerRadius: 0.5 }, 50), null);
  assert.equal(innerRadiusBatch({}, 38.2), null);
});

test("regla de relleno, remates, terminación y uniones: lo de siempre quita la clave", () => {
  assert.deepEqual(fillRuleBatch("evenodd"), { label: "Trazado", props: { fillRule: "evenodd" } });
  assert.deepEqual(fillRuleBatch("nonzero"), { label: "Trazado", props: { fillRule: null } });
  assert.deepEqual(arrowBatch("endArrow", "triangle"), { label: "Extremos", props: { endArrow: "triangle" } });
  assert.deepEqual(arrowBatch("startArrow", "none"), { label: "Extremos", props: { startArrow: null } });
  assert.deepEqual(capBatch("round"), { label: "Extremos", props: { strokeCap: "round" } });
  assert.deepEqual(capBatch("butt"), { label: "Extremos", props: { strokeCap: null } });
  assert.deepEqual(joinBatch("bevel"), { label: "Extremos", props: { strokeJoin: "bevel" } });
  assert.deepEqual(joinBatch("miter"), { label: "Extremos", props: { strokeJoin: null } });
});

test("opciones de remate en español y en el orden de la spec", () => {
  assert.deepEqual(
    ARROW_OPTIONS.map((o) => o.label),
    ["Ninguno", "Línea", "Triángulo", "Círculo", "Rombo", "Barra"],
  );
});

test("arrowsNeedStroke: remate sin borde visible", () => {
  const stroke = { color: "#000", width: 2 };
  assert.equal(arrowsNeedStroke({}), false);
  assert.equal(arrowsNeedStroke({ endArrow: "triangle" }), true);
  assert.equal(arrowsNeedStroke({ endArrow: "triangle", stroke: { ...stroke, visible: false } }), true);
  assert.equal(arrowsNeedStroke({ endArrow: "triangle", stroke }), false);
  assert.equal(arrowsNeedStroke({ startArrow: "none", endArrow: "none" }), false);
});

test("borde de vectores: solo centrado, con motivo para las demás posiciones", () => {
  assert.equal(vectorAlignBlocker("center"), null);
  assert.equal(vectorAlignBlocker("inside"), "Los vectores llevan el borde centrado");
  assert.equal(vectorAlignBlocker("outside"), VECTOR_COPY.alignLocked);
  assert.equal(VECTOR_COPY.sidesLocked, "Los vectores no tienen lados");
});

test("tipos: isShape y radio solo en polígono y estrella", () => {
  const types: JavNode["type"][] = ["path", "polygon", "star", "rect", "frame"];
  assert.deepEqual(types.filter(isShape), ["path", "polygon", "star"]);
  assert.deepEqual(types.filter(hasRadius), ["polygon", "star"]);
});
