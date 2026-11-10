import assert from "node:assert/strict";
import { test } from "node:test";
import { allowedInInteract, type KeyLike } from "../../../../src/editor/features/canvas/interactKeys.ts";

const k = (key: string, o: Partial<KeyLike> = {}): KeyLike => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...o });
const cmd = (key: string, o: Partial<KeyLike> = {}) => k(key, { metaKey: true, ...o });

test("permitidas: salir, ayuda, herramientas, historial, zoom, páginas, paneles y copiar", () => {
  for (const e of [
    k("Escape"), k("?", { shiftKey: true }),
    ...["v", "f", "r", "o", "t", "p", "n", "l", "k", "i", "h", "I"].map((x) => k(x)),
    cmd("z"), cmd("z", { shiftKey: true }), cmd("y"), k("z", { ctrlKey: true }),
    cmd("="), cmd("+", { shiftKey: true }), cmd("-"), cmd("0"),
    k("!", { shiftKey: true, code: "Digit1" }), k("@", { shiftKey: true, code: "Digit2" }),
    k("PageUp"), k("PageDown"), cmd("\\", { code: "Backslash" }), cmd("c"), k("c", { ctrlKey: true }),
  ]) assert.equal(allowedInInteract(e), true, JSON.stringify(e));
});

test("bloqueadas: todo lo que edita la selección invisible", () => {
  for (const e of [
    k("Delete"), k("Backspace"), k("Enter"), k("F2"), k("ContextMenu"), k("F10", { shiftKey: true }),
    cmd("d"), cmd("g"), cmd("g", { shiftKey: true }), cmd("g", { altKey: true, code: "KeyG" }),
    k("A", { shiftKey: true, code: "KeyA" }), k("H", { shiftKey: true, code: "KeyH" }), k("V", { shiftKey: true, code: "KeyV" }),
    cmd("]", { code: "BracketRight" }), cmd("[", { code: "BracketLeft" }),
    cmd("h", { shiftKey: true }), cmd("l", { shiftKey: true }), cmd("k", { altKey: true }), cmd("b", { altKey: true }),
    cmd("a"), cmd("x"), cmd("v"), k("v", { ctrlKey: true }), cmd("c", { shiftKey: true }),
  ]) assert.equal(allowedInInteract(e), false, JSON.stringify(e));
});

test("flechas bloqueadas por ahora (T10 las conecta al scroll)", () => {
  for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) {
    assert.equal(allowedInInteract(k(key)), false);
    assert.equal(allowedInInteract(k(key, { shiftKey: true })), false);
  }
});

test("las herramientas no valen con modificadores", () => {
  assert.equal(allowedInInteract(k("i", { altKey: true })), false);
  assert.equal(allowedInInteract(k("m")), false);
});
