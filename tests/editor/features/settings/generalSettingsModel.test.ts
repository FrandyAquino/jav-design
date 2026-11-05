import assert from "node:assert/strict";
import { test } from "node:test";
import { formatNudge, MOTION_OPTIONS, motionStatus, saveStatus, THEME_OPTIONS } from "../../../../src/editor/features/settings/generalSettingsModel.ts";
import { parseNudgeInput } from "../../../../src/editor/lib/editorPreferences.ts";

test("opciones en español, con el oscuro primero (el predeterminado)", () => {
  assert.deepEqual(THEME_OPTIONS.map((o) => o.label), ["Oscuro", "Claro"]);
  assert.deepEqual(MOTION_OPTIONS.map((o) => o.value), ["system", "reduce"]);
});

test("motionStatus: explica el modo efectivo", () => {
  assert.match(motionStatus("system", false), /completas/);
  assert.match(motionStatus("system", true), /sistema/);
  assert.match(motionStatus("reduce", false), /reducidas/);
});

test("saveStatus: guardado automático o aviso si no se puede guardar", () => {
  assert.deepEqual(saveStatus(true).warn, false);
  assert.match(saveStatus(false).text, /recargues/);
  assert.equal(saveStatus(false).warn, true);
});

test("formatNudge ↔ parseNudgeInput: ida y vuelta con coma decimal", () => {
  assert.equal(formatNudge(2.5), "2,5");
  assert.equal(formatNudge(10), "10");
  assert.equal(parseNudgeInput(formatNudge(0.25)), 0.25);
});
