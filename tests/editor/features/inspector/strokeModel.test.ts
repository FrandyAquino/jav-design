import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavDocument, Stroke, Variable } from "../../../../src/core/model/types.ts";
import {
  STROKE_REASONS,
  addStroke,
  addStrokeBlocker,
  dashedTaken,
  removeStroke,
  setStrokeAlign,
  setStrokeColor,
  setStrokeSides,
  setStrokeStyle,
  setStrokeWidth,
  sidesBlocker,
  styleBlocker,
  toggleStroke,
} from "../../../../src/editor/features/inspector/strokeModel.ts";

const docOf = (variables: Record<string, Variable> = {}): JavDocument => ({
  format: "jav",
  version: 2,
  name: "Doc",
  variables,
  pages: [{ id: "p1", name: "Página 1", children: [] }],
  meta: { createdWith: "Jav Design", createdAt: "", updatedAt: "" },
});

const line: Stroke = { color: "#E7E4DC", width: 1 };

test("addStroke: el primero con $jav.line si existe; los siguientes arriba con el mismo color; tope de 4", () => {
  assert.deepEqual(addStroke(undefined, docOf({ "jav.line": { type: "color", value: "#e7e4dc" } })), { color: "$jav.line", width: 1 });
  assert.deepEqual(addStroke(undefined, docOf()), { color: "#E7E4DC", width: 1 });
  assert.deepEqual(addStroke({ color: "#f00", width: 2 }, docOf()), [{ color: "#f00", width: 1 }, { color: "#f00", width: 2 }]);
  const four = [line, line, line, line];
  assert.equal(addStrokeBlocker(four), STROKE_REASONS.full);
  assert.equal(STROKE_REASONS.full, "Máximo 4 bordes");
  assert.deepEqual(addStroke(four, docOf()), four);
});

test("quitar, ojo, color, ancho y posición compactan", () => {
  assert.equal(removeStroke(line, 0), null);
  assert.deepEqual(removeStroke([line, { color: "#f00", width: 2 }], 0), { color: "#f00", width: 2 });
  assert.deepEqual(toggleStroke(line, 0), { ...line, visible: false });
  assert.deepEqual(toggleStroke({ ...line, visible: false }, 0), line);
  assert.deepEqual(setStrokeColor(line, 0, "$jav.violet"), { color: "$jav.violet", width: 1 });
  assert.deepEqual(setStrokeWidth(line, 0, "$border.md"), { color: "#E7E4DC", width: "$border.md" });
  assert.deepEqual(setStrokeAlign(line, 0, "outside"), { ...line, align: "outside" });
  assert.deepEqual(setStrokeAlign({ ...line, align: "outside" }, 0, "inside"), line, "Interior quita la clave");
});

test("setStrokeStyle: discontinuo quita sides; continuo los conserva", () => {
  const sided: Stroke = { ...line, sides: ["top", "bottom"] };
  assert.deepEqual(setStrokeStyle(sided, 0, "dashed"), { ...line, style: "dashed" });
  assert.deepEqual(setStrokeStyle({ ...line, style: "dashed" }, 0, "solid"), line);
  assert.deepEqual(setStrokeStyle([{ ...line, style: "dotted" }, line], 1, "dashed"), [{ ...line, style: "dotted" }, line], "solo uno por capa");
});

test("lados: con discontinuo bloqueados; todos los lados quitan sides", () => {
  assert.deepEqual(setStrokeSides(line, 0, ["left"]), { ...line, sides: ["left"] });
  assert.deepEqual(setStrokeSides({ ...line, sides: ["left"] }, 0, ["top", "right", "bottom", "left"]), line);
  assert.deepEqual(setStrokeSides({ ...line, style: "dashed" }, 0, ["left"]), { ...line, style: "dashed" });
  assert.equal(sidesBlocker({ ...line, style: "dotted" }), "Los bordes discontinuos van en los cuatro lados");
  assert.equal(sidesBlocker(line), null);
});

test("dashedTaken y styleBlocker", () => {
  const list: Stroke[] = [line, { ...line, style: "dashed" }];
  assert.equal(dashedTaken(list, 0), true);
  assert.equal(dashedTaken(list, 1), false, "el propio discontinuo no cuenta");
  assert.equal(styleBlocker(list, 0, "dotted"), "Solo un borde discontinuo por capa");
  assert.equal(styleBlocker(list, 0, "solid"), null);
  assert.equal(styleBlocker(list, 1, "dotted"), null);
});
