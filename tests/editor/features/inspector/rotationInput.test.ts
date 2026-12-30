import assert from "node:assert/strict";
import { test } from "node:test";
import { formatRotation, parseRotation, rotationOf, rotationProp, stepRotation } from "../../../../src/editor/features/inspector/rotationInput.ts";

test("parseRotation acepta número con o sin °, con espacios, y normaliza", () => {
  assert.equal(parseRotation("45"), 45);
  assert.equal(parseRotation("45°"), 45);
  assert.equal(parseRotation(" -30 "), -30);
  assert.equal(parseRotation("400"), 40);
  assert.equal(parseRotation("-12.5°"), -12.5);
  assert.equal(parseRotation("270"), -90);
  assert.equal(parseRotation("360"), 0);
});

test("parseRotation rechaza texto que no es un ángulo", () => {
  assert.equal(parseRotation("abc"), null);
  assert.equal(parseRotation(""), null);
  assert.equal(parseRotation("   "), null);
  assert.equal(parseRotation("12abc"), null);
  assert.equal(parseRotation("°"), null);
});

test("formatRotation: 0° sin rotación, decimales y valores de agente normalizados", () => {
  assert.equal(formatRotation(undefined), "0°");
  assert.equal(formatRotation(0), "0°");
  assert.equal(formatRotation(-12.5), "-12.5°");
  assert.equal(formatRotation(45), "45°");
  assert.equal(formatRotation(300), "-60°");
  assert.equal(formatRotation(Number.NaN), "0°");
});

test("stepRotation: ±1 y ±15 con Mayús, normalizado", () => {
  assert.equal(stepRotation(0, "ArrowUp", false), 1);
  assert.equal(stepRotation(0, "ArrowDown", false), -1);
  assert.equal(stepRotation(10, "ArrowUp", true), 25);
  assert.equal(stepRotation(10, "ArrowDown", true), -5);
  assert.equal(stepRotation(180, "ArrowUp", false), -179);
  assert.equal(stepRotation(-179, "ArrowDown", false), 180);
  assert.equal(stepRotation(170, "ArrowUp", true), -175);
});

test("rotationOf y rotationProp: 0 quita la clave", () => {
  assert.equal(rotationOf(undefined), 0);
  assert.equal(rotationOf("$x"), 0);
  assert.equal(rotationProp(0), null);
  assert.equal(rotationProp(360), null);
  assert.equal(rotationProp(30), 30);
});

// ↑/↓ con una operación sin confirmar: se parte de ella, con el ángulo actual como base (antes se descartaba).
test("parseRotation con el ángulo actual resuelve la relativa escrita antes de dar el paso", () => {
  assert.equal(parseRotation("+=15", 30), 45);
  assert.equal(parseRotation("*2", 30), 60);
  assert.equal(parseRotation("+=15"), null);
  assert.equal(stepRotation(parseRotation("+=15", 30) ?? 30, "ArrowUp", false), 46);
});
