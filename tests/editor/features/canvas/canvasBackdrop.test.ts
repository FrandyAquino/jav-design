import assert from "node:assert/strict";
import { test } from "node:test";
import { backdropStyle, DOT_STEP, DOT_VIGNETTE } from "../../../../src/editor/features/canvas/canvasBackdrop.ts";

const camera = { x: 100, y: 40, zoom: 1 };
const none = { background: undefined, light: null, gradient: false };

test("lienzo sin fondo propio: color del shell, puntos de 16 px centrados en los cruces y viñeteado fijo encima", () => {
  const style = backdropStyle(none, camera, true);
  assert.equal(DOT_STEP, 16);
  assert.equal(style.backgroundColor, "var(--shell-canvas)");
  assert.equal(style.backgroundImage, `${DOT_VIGNETTE}, radial-gradient(circle, var(--shell-dot) 1px, transparent 2px)`);
  assert.equal(style.backgroundSize, "100% 100%, 16px 16px");
  assert.equal(style.backgroundPosition, "0 0, 92px 32px");
});

test("sin cuadrícula o con puntos de menos de 8 px no se pinta ninguna capa", () => {
  assert.equal(backdropStyle(none, camera, false).backgroundImage, "none");
  assert.equal(backdropStyle(none, { ...camera, zoom: 0.4 }, true).backgroundImage, "none");
});

test("fondo propio de la página: puntos neutros, sin viñeteado del shell y etiquetas oscuras si es claro", () => {
  const style = backdropStyle({ background: "#ffffff", light: true, gradient: false }, camera, true);
  assert.equal(style.backgroundColor, "#ffffff");
  assert.ok(!String(style.backgroundImage).includes("cqh"));
  assert.equal((style as Record<string, unknown>)["--stage-label"], "rgb(20 19 26 / 0.62)");
});
