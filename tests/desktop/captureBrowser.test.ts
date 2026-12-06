// Navegador integrado en el escritorio (sin Electron): fallo de carga y Esc de la vista (`captureViewPolicy`), y el
// contrato del puente (`pickEscape`, `loading`/`loadError`, resaltado solo sobre objetos propios).
import assert from "node:assert/strict";
import { test } from "node:test";
import { isEscapeDown, loadErrorOf } from "../../desktop/captureViewPolicy.ts";
import { createWorldGuard, DESKTOP_MAIN_SESSION, DESKTOP_METHODS, parseDesktopMessage } from "../../src/server/web/desktopBridge.ts";

test("loadErrorOf: solo el marco principal; abortada o bloqueada por la red de captura no son fallos; -106 = sin conexión", () => {
  assert.equal(loadErrorOf(-106, true), "offline");
  assert.equal(loadErrorOf(-105, true), "failed");
  assert.equal(loadErrorOf(-102, true), "failed");
  assert.equal(loadErrorOf(-3, true), null);
  assert.equal(loadErrorOf(-20, true), null);
  assert.equal(loadErrorOf(-105, false), null);
  assert.equal(loadErrorOf(0, true), null);
  assert.equal(loadErrorOf("-105", true), null);
  assert.equal(loadErrorOf(-105, "true"), null);
});

test("isEscapeDown: Esc al pulsar, sin repetición", () => {
  assert.equal(isEscapeDown({ type: "keyDown", key: "Escape" }), true);
  assert.equal(isEscapeDown({ type: "keyUp", key: "Escape" }), false);
  assert.equal(isEscapeDown({ type: "keyDown", key: "Escape", isAutoRepeat: true }), false);
  assert.equal(isEscapeDown({ type: "keyDown", key: "Enter" }), false);
  assert.equal(isEscapeDown(null), false);
});

test("parseDesktopMessage: `pickEscape` sin campos; `loading`/`loadError` opcionales con forma exacta", () => {
  assert.deepEqual(parseDesktopMessage({ t: "pickEscape", extra: "canario" }), { t: "pickEscape" });
  const base = { t: "view", state: "open", url: "https://e.com/", canBack: false, canForward: false, devtools: false };
  assert.deepEqual(parseDesktopMessage(base), { ...base, loading: false, loadError: null }, "un escritorio anterior sin los campos");
  assert.deepEqual(parseDesktopMessage({ ...base, loading: true, loadError: "offline" }), { ...base, loading: true, loadError: "offline" });
  assert.equal(parseDesktopMessage({ ...base, loading: "sí" }), null);
  assert.equal(parseDesktopMessage({ ...base, loadError: "net::ERR_FAILED" }), null);
});

test("lista blanca: resaltar y quitar el resaltado; `highlightNode` con objectId solo de objetos del puente", () => {
  assert.ok(DESKTOP_METHODS.includes("Overlay.highlightNode"));
  assert.ok(DESKTOP_METHODS.includes("Overlay.hideHighlight"));
  const guard = createWorldGuard();
  const sid = DESKTOP_MAIN_SESSION;
  assert.equal(guard.check("Overlay.highlightNode", { backendNodeId: 5 }, sid), null);
  assert.equal(guard.check("Overlay.hideHighlight", {}, sid), null);
  assert.notEqual(guard.check("Overlay.highlightNode", { objectId: "ajeno-1" }, sid), null);
  guard.observe("Page.createIsolatedWorld", { frameId: "f" }, { executionContextId: 7 }, sid);
  guard.observe("DOM.resolveNode", { executionContextId: 7, objectGroup: "g" }, { object: { objectId: "propio-1" } }, sid);
  assert.equal(guard.check("Overlay.highlightNode", { objectId: "propio-1" }, sid), null);
  // `callFunctionOn` sobre un objeto propio devuelve otro (el padre) que también queda registrado.
  guard.observe("Runtime.callFunctionOn", { objectId: "propio-1", objectGroup: "g" }, { result: { objectId: "padre-1" } }, sid);
  assert.equal(guard.check("DOM.describeNode", { objectId: "padre-1" }, sid), null);
});
