import assert from "node:assert/strict";
import { test } from "node:test";
import { CAPABILITIES } from "../../../../src/core/agents/settings.ts";
import { fitRung, modelShortLabel, rowSlack, rungLabel, MODEL_RUNGS } from "../../../../src/editor/features/agent/modelLabel.ts";

test("modelLabel: corta de todo el catálogo", () => {
  const expected: Record<string, string> = {
    "Fable 5.1": "Fable",
    "Fable 5.2": "Fable",
    "Opus 5.6": "Opus",
    "Sonnet 5.6": "Sonnet",
    "GPT-6.3 Astra": "Astra",
    "GPT-6.2 Astra": "Astra",
    "GPT-6.2 Sol": "Sol",
    "GPT-6.1 Terra": "Terra",
    "Opus 5.5": "Opus",
    "Sonnet 5.5": "Sonnet",
    "Haiku 5.5": "Haiku",
    "Codex por defecto": "Codex",
    "GPT-6 Astra": "Astra",
    "GPT-6.1 Sol": "Sol",
    "GPT-6 Luna": "Luna",
  };
  const labels = [...CAPABILITIES.claude.models, ...CAPABILITIES.codex.models].map((m) => m.label);
  for (const label of labels) {
    assert.ok(label in expected, `falta la corta esperada de «${label}»`);
    assert.equal(modelShortLabel(label), expected[label]);
    assert.ok(!modelShortLabel(label).includes("…"));
  }
});

test("modelLabel: sin palabra útil, la etiqueta tal cual; versiones con v también se saltan", () => {
  assert.equal(modelShortLabel("GPT-7"), "GPT-7");
  assert.equal(modelShortLabel("  Nova v2 "), "Nova");
  assert.equal(modelShortLabel("5.5 Turbo"), "Turbo");
});

test("modelLabel: qué pinta cada peldaño", () => {
  assert.deepEqual(rungLabel("full", "Sonnet 5.5", "Alto"), { model: "Sonnet 5.5", effort: "Alto", icon: false });
  assert.deepEqual(rungLabel("model", "Sonnet 5.5", "Alto"), { model: "Sonnet 5.5", effort: null, icon: false });
  assert.deepEqual(rungLabel("short", "Sonnet 5.5", "Alto"), { model: "Sonnet", effort: null, icon: false });
  assert.deepEqual(rungLabel("icon", "Sonnet 5.5", "Alto"), { model: "Sonnet 5.5", effort: null, icon: true });
  assert.deepEqual(MODEL_RUNGS, ["full", "model", "short", "icon"]);
});

test("modelLabel: la escalera elige el peldaño más ancho que cabe", () => {
  const widths = [140, 100, 70, 32];
  assert.equal(fitRung(widths, 200), "full");
  assert.equal(fitRung(widths, 140), "full");
  assert.equal(fitRung(widths, 139), "model");
  assert.equal(fitRung(widths, 99), "short");
  assert.equal(fitRung(widths, 69), "icon");
  assert.equal(fitRung(widths, 10), "icon");
  // Redondeo de subpíxeles: medio píxel de más se da por bueno.
  assert.equal(fitRung(widths, 139.6), "full");
});

test("modelLabel: los peldaños que no aplican se saltan", () => {
  // Sin esfuerzo (null en «full») y corta igual a la completa (null en «short»).
  assert.equal(fitRung([null, 100, 70, 32], 300), "model");
  assert.equal(fitRung([null, 100, null, 32], 90), "icon");
});

test("modelLabel: sin oscilar — cambiar de peldaño no cambia el sitio disponible", () => {
  const widths = [140, 100, 70, 32];
  const content = { left: 0, right: 300 };
  // Fila: [+ 32] [rol 80] [modelo ?] … [Enviar 32]; gap 2. El sitio = ancho del modelo + hueco libre.
  const layout = (model: number) => {
    const items = [
      { left: 0, right: 32 },
      { left: 34, right: 114 },
      { left: 116, right: 116 + model },
      { left: 268, right: 300 },
    ];
    return model + rowSlack(items, content, 2);
  };
  let rung = fitRung(widths, layout(widths[0]!));
  for (let i = 0; i < 4; i++) {
    const w = widths[MODEL_RUNGS.indexOf(rung)]!;
    const again = fitRung(widths, layout(w));
    assert.equal(again, rung, "la misma fila debe dar el mismo peldaño");
    rung = again;
  }
  // 300 − 32 − 80 − 32 − 3 huecos de 2 = 150: cabe la completa.
  assert.equal(rung, "full");
});

test("modelLabel: hueco libre de la fila", () => {
  const content = { left: 10, right: 110 };
  assert.equal(rowSlack([], content, 2), 100);
  // Dos elementos de 20 con margen automático entre medias: 100 − 40 − 2.
  assert.equal(rowSlack([{ left: 90, right: 110 }, { left: 10, right: 30 }], content, 2), 58);
  // Desborda: negativo.
  assert.ok(rowSlack([{ left: 10, right: 80 }, { left: 82, right: 130 }], content, 2) < 0);
});
