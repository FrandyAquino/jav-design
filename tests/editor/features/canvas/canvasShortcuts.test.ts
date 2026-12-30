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

test("Zoom por teclado: ⌘0/Ctrl+0 y ⇧0 van al 100 %; ⇧1 sigue encuadrando (#50)", async () => {
  const { zoomShortcut } = await import("../../../../src/editor/features/canvas/canvasShortcuts.ts");
  assert.equal(zoomShortcut(k("0", "Digit0", { metaKey: true })), "actual");
  assert.equal(zoomShortcut(k("0", "Digit0", { ctrlKey: true })), "actual");
  assert.equal(zoomShortcut(k("=", "Digit0", { shiftKey: true })), "actual", "⇧0 por código: la tecla cambia según la distribución");
  assert.equal(zoomShortcut(k("!", "Digit1", { shiftKey: true })), "fit");
  assert.equal(zoomShortcut(k("=", "Equal", { metaKey: true })), "in");
  assert.equal(zoomShortcut(k("-", "Minus", { ctrlKey: true })), "out");
  assert.equal(zoomShortcut(k("0", "Digit0")), null, "0 suelto no hace nada");
  assert.equal(zoomShortcut(k("0", "Digit0", { metaKey: true, altKey: true })), null);
  assert.equal(allowedInInteract(k("=", "Digit0", { shiftKey: true })), true, "⇧0 también en Interactuar");
  assert.equal(allowedInInteract(k("0", "Digit0", { metaKey: true })), true);
});

test("⌘] y ⌘[ ordenan; en un teclado en español esa tecla escribe «+» y ⌘+ acerca", async () => {
  const { arrangeShortcut, zoomShortcut } = await import("../../../../src/editor/features/canvas/canvasShortcuts.ts");
  assert.equal(arrangeShortcut(k("]", "BracketRight", { metaKey: true })), "forward");
  assert.equal(arrangeShortcut(k("[", "BracketLeft", { ctrlKey: true })), "backward");
  assert.equal(arrangeShortcut(k("‘", "BracketRight", { metaKey: true, altKey: true })), "front");
  assert.equal(arrangeShortcut(k("+", "BracketRight", { metaKey: true })), null);
  assert.equal(zoomShortcut(k("+", "BracketRight", { metaKey: true })), "in");
  assert.equal(arrangeShortcut(k("]", "BracketRight")), null);
});
