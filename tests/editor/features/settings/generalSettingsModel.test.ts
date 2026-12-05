import assert from "node:assert/strict";
import { test } from "node:test";
import { formatNudge, MOTION_OPTIONS, motionStatus, saveStatus, sectionInView, THEME_OPTIONS } from "../../../../src/editor/features/settings/generalSettingsModel.ts";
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

test("scroll-spy: marca la sección cuya cabecera cruzó el tercio superior", () => {
  const view = { height: 480, scrollTop: 300, scrollHeight: 1600 };
  const heads = (tops: number[]) => ["appearance", "motion", "canvas", "connections", "capture"].map((id, i) => ({ id, top: tops[i]! }));
  // Línea en 160: «Lienzo» (120) ya la cruzó, «Conexiones» (240) todavía no.
  assert.equal(sectionInView(heads([-400, -200, 120, 240, 420]), view), "canvas");
  // Justo en la línea cuenta como cruzada.
  assert.equal(sectionInView(heads([-400, -200, -60, 160, 420]), view), "connections");
  // Arriba del todo, ninguna cruzó aún: la primera.
  assert.equal(sectionInView(heads([200, 400, 600, 800, 1000]), { ...view, scrollTop: 0 }), "appearance");
  assert.equal(sectionInView([], view), null);
});

test("scroll-spy: al final del scroll se marca la última sección visible (no se queda en la anterior)", () => {
  // Caso de la revisión: «Navegador de captura» a la vista (cabecera en 229 de 480) con el scroll al final.
  const heads = [
    { id: "connections", top: -60 },
    { id: "capture", top: 229 },
  ];
  assert.equal(sectionInView(heads, { height: 480, scrollTop: 1120, scrollHeight: 1600 }), "capture");
  // Un píxel antes del final aún manda la línea del tercio.
  assert.equal(sectionInView(heads, { height: 480, scrollTop: 1118, scrollHeight: 1600 }), "connections");
  // Sin scroll (todo cabe) no se salta a la última.
  assert.equal(sectionInView([{ id: "a", top: 10 }, { id: "b", top: 300 }], { height: 480, scrollTop: 0, scrollHeight: 480 }), "a");
});
