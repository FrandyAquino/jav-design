import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavDocument } from "../../../../src/core/model/types.ts";
import {
  EMPTY_DRAFT,
  addPoint,
  canFinish,
  dragHandle,
  draftD,
  drawnShape,
  finishPaths,
  hitsFirst,
  penNode,
  shapeBox,
  snap45,
  undoPoint,
  type PenDraft,
} from "../../../../src/editor/features/canvas/penModel.ts";

const NO_MODS = { shift: false, alt: false };
const ROOT = { parent: null, origin: { x: 0, y: 0 }, flow: false };
const doc = { variables: { "jav.ink": { type: "color", value: "#14131A" } } } as unknown as JavDocument;

const draftOf = (...pts: [number, number][]): PenDraft => pts.reduce((d, [x, y]) => addPoint(d, { x, y }, false), EMPTY_DRAFT);

test("clic añade puntos esquina sin manejadores", () => {
  const d = draftOf([0, 0], [100, 0]);
  assert.deepEqual(d.points, [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
});

test("Mayús coloca el punto a 45° del anterior", () => {
  const d = addPoint(draftOf([0, 0]), { x: 100, y: 10 }, true);
  assert.deepEqual(d.points[1], { x: 100, y: 0 });
  const diag = snap45({ x: 0, y: 0 }, { x: 50, y: 60 });
  assert.ok(Math.abs(diag.x - diag.y) < 0.01);
});

test("arrastrar crea un punto suave con manejadores simétricos", () => {
  const base = draftOf([0, 0], [100, 0]);
  const d = dragHandle(base, 1, { x: 130, y: 40 }, NO_MODS, 1, false);
  assert.deepEqual(d.points[1], { x: 100, y: 0, out: [30, 40], in: [-30, -40], type: "smooth" });
  // `base` no cambia.
  assert.deepEqual(base.points[1], { x: 100, y: 0 });
});

test("por debajo de 3 px de pantalla el arrastre no curva (y depende del zoom)", () => {
  const base = draftOf([0, 0], [100, 0]);
  assert.equal(dragHandle(base, 1, { x: 102, y: 0 }, NO_MODS, 1, false), base);
  // A zoom 2, 2 px de mundo son 4 de pantalla: ya curva.
  assert.notEqual(dragHandle(base, 1, { x: 102, y: 0 }, NO_MODS, 2, false), base);
});

test("⌥ al arrastrar solo cambia el manejador de salida (esquina)", () => {
  const d = dragHandle(draftOf([0, 0], [100, 0]), 1, { x: 120, y: 30 }, { shift: false, alt: true }, 1, false);
  assert.deepEqual(d.points[1], { x: 100, y: 0, out: [20, 30] });
});

test("Mayús al arrastrar restringe el manejador a 45°", () => {
  const d = dragHandle(draftOf([0, 0]), 0, { x: 50, y: 4 }, { shift: true, alt: false }, 1, false);
  assert.deepEqual(d.points[0].out, [50, 0]);
});

test("cerrar en el primer punto: radio de 8 px de pantalla y solo con ≥ 2 puntos", () => {
  assert.equal(hitsFirst(draftOf([0, 0]), { x: 1, y: 1 }, 1), false);
  const d = draftOf([0, 0], [100, 0], [100, 100]);
  assert.equal(hitsFirst(d, { x: 6, y: 5 }, 1), true);
  assert.equal(hitsFirst(d, { x: 6, y: 5 }, 2), false);
  const closed = finishPaths(d, true);
  assert.equal(closed?.[0].closed, true);
  // Arrastrar al cerrar ajusta solo el manejador de entrada del primero.
  const c = dragHandle(d, 0, { x: 0, y: -20 }, NO_MODS, 1, true);
  assert.deepEqual(c.points[0], { x: 0, y: 0, in: [0, 20] });
});

test("deshacer local quita el último punto", () => {
  const d = undoPoint(draftOf([0, 0], [10, 0], [20, 0]));
  assert.equal(d.points.length, 2);
  assert.equal(undoPoint(EMPTY_DRAFT).points.length, 0);
});

test("terminar con menos de 2 puntos no da trazado", () => {
  assert.equal(canFinish(draftOf([0, 0])), false);
  assert.equal(finishPaths(draftOf([0, 0]), false), null);
  assert.equal(finishPaths(EMPTY_DRAFT, true), null);
  assert.deepEqual(finishPaths(draftOf([0, 0], [5, 5]), false), [{ points: [{ x: 0, y: 0 }, { x: 5, y: 5 }] }]);
});

test("penNode hornea en el contenido del padre: caja = límites, viewBox desde 0", () => {
  const paths = finishPaths(draftOf([110, 220], [210, 220], [210, 320]), false)!;
  const node = penNode(doc, paths, { parent: "f1", origin: { x: 100, y: 200 }, flow: false }) as Record<string, unknown>;
  assert.equal(node.type, "path");
  assert.equal(node.name, "Trazado");
  assert.deepEqual(node.stroke, { color: "$jav.ink", width: 2 });
  assert.equal(node.strokeJoin, "round");
  assert.equal(node.strokeCap, "round");
  assert.equal(node.x, 10);
  assert.equal(node.y, 20);
  assert.equal(node.width, 100);
  assert.equal(node.height, 100);
  assert.deepEqual(node.viewBox, [0, 0, 100, 100]);
  assert.deepEqual(node.paths, [{ points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }] }]);
  assert.equal(node.absolute, undefined);
  const inFlow = penNode(null, paths, { parent: "f1", origin: { x: 0, y: 0 }, flow: true }) as Record<string, unknown>;
  assert.equal(inFlow.absolute, true);
  assert.deepEqual(inFlow.stroke, { color: "#14131A", width: 2 });
});

test("draftD pinta lo trazado y el tramo elástico en pantalla", () => {
  const d = draftOf([0, 0], [10, 0]);
  const r = draftD(d, { x: 10, y: 10 }, (p) => ({ x: p.x * 2, y: p.y * 2 }));
  assert.equal(r.drawn, "M0 0 L20 0");
  assert.equal(r.elastic, "M20 0 L20 20");
  assert.deepEqual(draftD(EMPTY_DRAFT, { x: 1, y: 1 }, (p) => p), { drawn: "", elastic: null });
});

test("shapeBox: Mayús 1:1 y ⌥ desde el centro", () => {
  assert.deepEqual(shapeBox({ x: 0, y: 0 }, { x: 40, y: 20 }, NO_MODS), { x: 0, y: 0, w: 40, h: 20 });
  assert.deepEqual(shapeBox({ x: 0, y: 0 }, { x: -40, y: 20 }, { shift: true, alt: false }), { x: -40, y: 0, w: 40, h: 40 });
  assert.deepEqual(shapeBox({ x: 50, y: 50 }, { x: 60, y: 70 }, { shift: false, alt: true }), { x: 40, y: 30, w: 20, h: 40 });
});

test("polígono y estrella dibujados; clic = 100 × 100 centrado", () => {
  const drag = { ...ROOT, tool: "polygon", start: { x: 10, y: 10 }, current: { x: 70, y: 50 } };
  assert.deepEqual(drawnShape(doc, drag, NO_MODS, 1), { type: "polygon", name: "Polígono", pointCount: 3, fill: "#ECE9FF", x: 10, y: 10, width: 60, height: 40 });
  const star = drawnShape(doc, { ...drag, tool: "star", current: { x: 11, y: 11 } }, NO_MODS, 1) as Record<string, unknown>;
  assert.equal(star.type, "star");
  assert.equal(star.pointCount, 5);
  assert.equal(star.innerRadius, 0.382);
  assert.deepEqual([star.x, star.y, star.width, star.height], [-40, -40, 100, 100]);
  const inFlow = drawnShape(doc, { ...drag, flow: true, origin: { x: 5, y: 5 } }, NO_MODS, 1) as Record<string, unknown>;
  assert.equal(inFlow.absolute, true);
  assert.equal(inFlow.x, 5);
  assert.equal(drawnShape(doc, { ...drag, tool: "rect" }, NO_MODS, 1), null);
});

test("línea y flecha: Mayús a 45°, eje de 0 y clic = 100 px horizontal", () => {
  const drag = { ...ROOT, tool: "line", start: { x: 0, y: 0 }, current: { x: 100, y: 8 } };
  const line = drawnShape(doc, drag, { shift: true, alt: false }, 1) as Record<string, unknown>;
  assert.equal(line.type, "path");
  assert.equal(line.name, "Línea");
  assert.equal(line.strokeCap, "round");
  assert.equal(line.height, 0);
  assert.deepEqual(line.viewBox, [0, 0, 100, 0]);
  assert.equal(line.endArrow, undefined);
  const arrow = drawnShape(doc, { ...drag, tool: "arrow", start: { x: 50, y: 50 }, current: { x: 51, y: 50 } }, NO_MODS, 1) as Record<string, unknown>;
  assert.equal(arrow.name, "Flecha");
  assert.equal(arrow.endArrow, "line");
  assert.deepEqual([arrow.x, arrow.y, arrow.width, arrow.height], [50, 50, 100, 0]);
  // Hacia arriba a la izquierda: la caja empieza en el fin y los puntos conservan el orden (inicio → fin).
  const back = drawnShape(doc, { ...drag, current: { x: -30, y: -40 } }, NO_MODS, 1) as Record<string, unknown>;
  assert.deepEqual([back.x, back.y, back.width, back.height], [-30, -40, 30, 40]);
  assert.deepEqual(back.paths, [{ points: [{ x: 30, y: 40 }, { x: 0, y: 0 }] }]);
});
