import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyAction,
  clampIndex,
  counterText,
  fitScale,
  presenterAction,
  slideAnnouncement,
  type PresenterKey,
} from "../../../../src/editor/features/slides/presenterModel.ts";

// La lógica nueva de teclas se prueba en tests/editor/lib/presentKeys.test.ts.

const key = (k: string, over: Partial<PresenterKey> = {}): PresenterKey => ({
  key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...over,
});

test("teclas de avanzar", () => {
  for (const k of ["ArrowRight", "ArrowDown", " ", "PageDown"]) assert.equal(presenterAction(key(k)), "next", k);
});

test("teclas de retroceder, ⇧ espacio incluido", () => {
  for (const k of ["ArrowLeft", "ArrowUp", "PageUp"]) assert.equal(presenterAction(key(k)), "prev", k);
  assert.equal(presenterAction(key(" ", { shiftKey: true })), "prev");
});

test("Inicio, Fin y Esc", () => {
  assert.equal(presenterAction(key("Home")), "first");
  assert.equal(presenterAction(key("End")), "last");
  assert.equal(presenterAction(key("Escape")), "exit");
  assert.equal(presenterAction(key("Escape", { metaKey: true })), "exit");
});

test("con ⌘, Ctrl o ⌥ las teclas no son del presentador", () => {
  assert.equal(presenterAction(key("ArrowRight", { metaKey: true })), null);
  assert.equal(presenterAction(key("ArrowLeft", { ctrlKey: true })), null);
  assert.equal(presenterAction(key("End", { altKey: true })), null);
  assert.equal(presenterAction(key("a")), null);
  assert.equal(presenterAction(key("Enter")), null);
});

test("navegar acota sin dar la vuelta", () => {
  assert.equal(applyAction("next", 0, 3), 1);
  assert.equal(applyAction("next", 2, 3), 2);
  assert.equal(applyAction("prev", 0, 3), 0);
  assert.equal(applyAction("prev", 2, 3), 1);
  assert.equal(applyAction("first", 2, 3), 0);
  assert.equal(applyAction("last", 0, 3), 2);
  assert.equal(applyAction("next", 0, 0), 0);
});

test("acotar el índice cuando cambian las diapositivas", () => {
  assert.equal(clampIndex(5, 3), 2);
  assert.equal(clampIndex(-1, 3), 0);
  assert.equal(clampIndex(1, 3), 1);
  assert.equal(clampIndex(4, 0), 0);
  assert.equal(clampIndex(Number.NaN, 3), 0);
});

test("fitScale: contain sin deformar", () => {
  assert.equal(fitScale(1920, 1080, 960, 1080), 0.5);
  assert.equal(fitScale(1000, 1000, 1600, 800), 0.8);
  assert.equal(fitScale(400, 300, 1600, 1200), 4);
  assert.equal(fitScale(0, 300, 1600, 1200), 1);
  assert.equal(fitScale(400, 300, 0, 0), 1);
});

test("contador y anuncio", () => {
  assert.equal(counterText(2, 12), "3 / 12");
  assert.equal(slideAnnouncement(0, 4, "Portada"), "Diapositiva 1 de 4: Portada");
  assert.equal(slideAnnouncement(1, 4, "  "), "Diapositiva 2 de 4");
});
