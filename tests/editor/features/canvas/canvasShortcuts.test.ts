import assert from "node:assert/strict";
import { test } from "node:test";
import { isPixelSnapShortcut, isRulersShortcut } from "../../../../src/editor/features/canvas/canvasShortcuts.ts";
import { allowedInInteract } from "../../../../src/editor/features/canvas/interactKeys.ts";

const k = (key: string, code: string, m: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) => ({
  key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...m,
});

test("⌘' / Ctrl+' alterna el ajuste a píxeles; sin modificador o con ⌥/⇧ no", () => {
  assert.equal(isPixelSnapShortcut(k("'", "Quote", { metaKey: true })), true);
  assert.equal(isPixelSnapShortcut(k("'", "Minus", { ctrlKey: true })), true, "distribución española: ' en otra tecla física");
  assert.equal(isPixelSnapShortcut(k("'", "Quote")), false);
  assert.equal(isPixelSnapShortcut(k("'", "Quote", { metaKey: true, shiftKey: true })), false);
  assert.equal(isPixelSnapShortcut(k("-", "Minus", { metaKey: true })), false, "⌘− sigue siendo alejar");
});

test("⇧R alterna reglas; R sola (Rectángulo) y ⇧⌘R no", () => {
  assert.equal(isRulersShortcut(k("R", "KeyR", { shiftKey: true })), true);
  assert.equal(isRulersShortcut(k("r", "KeyR")), false);
  assert.equal(isRulersShortcut(k("R", "KeyR", { shiftKey: true, metaKey: true })), false);
});

test("Z (herramienta Zoom) vale también en Interactuar", () => {
  assert.equal(allowedInInteract(k("z", "KeyZ")), true);
});
