import assert from "node:assert/strict";
import { test } from "node:test";
import { HISTORY_IDLE, HISTORY_MAX, historyKey, historyStep, sentHistory } from "../../../../src/editor/features/agent/composerHistory.ts";

const caret = (over: Partial<Parameters<typeof historyKey>[0]> = {}) => ({ key: "ArrowUp", text: "", start: 0, end: 0, composing: false, modifiers: false, browsing: false, ...over });

test("sentHistory: solo mensajes de la persona, sin vacíos ni repeticiones seguidas, con tope", () => {
  const items = [
    { kind: "user", text: "Hola" },
    { kind: "assistant", text: "Respuesta" },
    { kind: "user", text: "  Hola  " },
    { kind: "user", text: " " },
    { kind: "user", text: "Otra" },
  ];
  assert.deepEqual(sentHistory(items), ["Hola", "Otra"]);
  const many = Array.from({ length: 80 }, (_, i) => ({ kind: "user", text: `m${i}` }));
  assert.equal(sentHistory(many).length, HISTORY_MAX);
  assert.equal(sentHistory(many).at(-1), "m79");
});

test("historyKey: ↑ con el campo vacío o el cursor al principio; ↓ solo recorriendo y al final", () => {
  assert.equal(historyKey(caret()), "prev");
  assert.equal(historyKey(caret({ text: "abc", start: 0, end: 0 })), "prev");
  assert.equal(historyKey(caret({ text: "abc", start: 2, end: 2 })), null);
  assert.equal(historyKey(caret({ key: "ArrowDown", text: "abc", start: 3, end: 3 })), null);
  assert.equal(historyKey(caret({ key: "ArrowDown", text: "abc", start: 3, end: 3, browsing: true })), "next");
  // Entrada cargada sin tocar: ↑/↓ siguen recorriendo aunque el cursor esté en medio.
  assert.equal(historyKey(caret({ key: "ArrowDown", text: "abc", start: 1, end: 1, browsing: true, pristine: true })), "next");
  // IME, modificadores o texto seleccionado: nunca roba la tecla.
  assert.equal(historyKey(caret({ composing: true })), null);
  assert.equal(historyKey(caret({ modifiers: true })), null);
  assert.equal(historyKey(caret({ text: "abc", start: 0, end: 2 })), null);
});

test("historyStep: atrás desde el borrador y vuelta al borrador pasado el más reciente", () => {
  const entries = ["uno", "dos", "tres"];
  const a = historyStep(entries, HISTORY_IDLE, "prev", "a medias")!;
  assert.deepEqual(a, { state: { index: 0, saved: "a medias" }, text: "tres" });
  const b = historyStep(entries, a.state, "prev", "tres")!;
  assert.equal(b.text, "dos");
  const c = historyStep(entries, historyStep(entries, b.state, "prev", "")!.state, "prev", "");
  assert.equal(c, null, "no hay más atrás");
  const back = historyStep(entries, b.state, "next", "dos")!;
  assert.equal(back.text, "tres");
  const draft = historyStep(entries, back.state, "next", "tres")!;
  assert.deepEqual(draft, { state: HISTORY_IDLE, text: "a medias" });
  assert.equal(historyStep(entries, HISTORY_IDLE, "next", ""), null);
  assert.equal(historyStep([], HISTORY_IDLE, "prev", ""), null);
});
