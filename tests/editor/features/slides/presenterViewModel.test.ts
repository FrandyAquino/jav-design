import assert from "node:assert/strict";
import { test } from "node:test";
import {
  NOTES_SIZE_DEFAULT,
  NOTES_SIZE_MAX,
  NOTES_SIZE_MIN,
  audienceBand,
  audienceChip,
  helpRows,
  nextFocusIndex,
  nextLabel,
  parseNotesSize,
  presenterKeyCommand,
  stepNotesSize,
  timerLabel,
  type KeyTarget,
} from "../../../../src/editor/features/slides/presenterViewModel.ts";

const key = (k: string, over: Partial<{ shiftKey: boolean; metaKey: boolean; repeat: boolean; isComposing: boolean }> = {}) => ({
  key: k,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...over,
});
const el = (tagName: string, role: string | null = null, extra: Partial<KeyTarget> = {}): KeyTarget => ({ tagName, role, isContentEditable: false, ...extra });

test("Espacio y Enter sobre un control enfocado son del control", () => {
  for (const t of [el("BUTTON"), el("div", "switch"), el("A", null, { hasHref: true }), el("SPAN", "menuitem")]) {
    assert.equal(presenterKeyCommand(key(" "), t, false), null, t.tagName);
    assert.equal(presenterKeyCommand(key("Enter"), t, true), null, t.tagName);
  }
  // Las demás teclas siguen siendo de la presentación aunque el foco esté en un botón.
  assert.deepEqual(presenterKeyCommand(key("ArrowRight"), el("BUTTON"), false), { kind: "nav", action: "next" });
  assert.deepEqual(presenterKeyCommand(key("l"), el("BUTTON"), false), { kind: "tool", tool: "laser" });
  assert.deepEqual(presenterKeyCommand(key("Escape"), el("BUTTON"), false), { kind: "escape" });
});

test("Espacio sobre el escenario o el diálogo avanza; Enter confirma «ir a»", () => {
  assert.deepEqual(presenterKeyCommand(key(" "), el("DIV"), false), { kind: "nav", action: "next", step: "page" });
  assert.deepEqual(presenterKeyCommand(key(" "), null, false), { kind: "nav", action: "next", step: "page" });
  assert.deepEqual(presenterKeyCommand(key("Enter"), el("DIV"), true), { kind: "goto" });
  // Un `a` sin href no es un enlace.
  assert.deepEqual(presenterKeyCommand(key(" "), el("A"), false), { kind: "nav", action: "next", step: "page" });
});

test("en un campo de texto solo Esc es de la presentación", () => {
  const field = el("TEXTAREA");
  assert.equal(presenterKeyCommand(key("l"), field, false), null);
  assert.equal(presenterKeyCommand(key("ArrowRight"), el("INPUT"), false), null);
  assert.equal(presenterKeyCommand(key("v"), el("DIV", null, { isContentEditable: true }), false), null);
  assert.deepEqual(presenterKeyCommand(key("Escape"), field, false), { kind: "escape" });
});

test("mantener pulsada una tecla no repite los conmutadores, sí la navegación y el zoom", () => {
  assert.equal(presenterKeyCommand(key("l", { repeat: true }), null, false), null);
  assert.equal(presenterKeyCommand(key("p", { repeat: true }), null, false), null);
  assert.equal(presenterKeyCommand(key("Escape", { repeat: true }), null, false), null);
  assert.deepEqual(presenterKeyCommand(key("ArrowRight", { repeat: true }), null, false), { kind: "nav", action: "next" });
  assert.deepEqual(presenterKeyCommand(key("+", { repeat: true }), null, false), { kind: "zoom", dir: "in" });
  assert.equal(presenterKeyCommand(key("l", { isComposing: true }), null, false), null);
  assert.equal(presenterKeyCommand(key("l", { metaKey: true }), null, false), null);
});

test("Tab da la vuelta dentro del diálogo", () => {
  assert.equal(nextFocusIndex(3, 0, false), 1);
  assert.equal(nextFocusIndex(3, 2, false), 0);
  assert.equal(nextFocusIndex(3, 0, true), 2);
  assert.equal(nextFocusIndex(3, -1, false), 0);
  assert.equal(nextFocusIndex(3, -1, true), 2);
  assert.equal(nextFocusIndex(0, -1, false), -1);
});

test("tamaño de las notas: guardado hostil y pasos de 2 entre 14 y 32", () => {
  assert.equal(parseNotesSize(null), NOTES_SIZE_DEFAULT);
  assert.equal(parseNotesSize("22"), 22);
  for (const bad of ["", "abc", "13", "34", "15", "1e1", "-18", "18px", "9999"]) assert.equal(parseNotesSize(bad), NOTES_SIZE_DEFAULT, bad);
  assert.equal(stepNotesSize(18, 1), 20);
  assert.equal(stepNotesSize(NOTES_SIZE_MAX, 1), NOTES_SIZE_MAX);
  assert.equal(stepNotesSize(NOTES_SIZE_MIN, -1), NOTES_SIZE_MIN);
});

test("público: chip y banda", () => {
  assert.equal(audienceChip("open").text, "Público: otra ventana");
  for (const a of ["none", "blocked", "closed"] as const) assert.equal(audienceChip(a).where, "here");
  assert.equal(audienceBand("presenter", "open"), null);
  assert.equal(audienceBand("presenter", "none"), null);
  assert.equal(audienceBand("audience", "blocked"), null);
  assert.deepEqual(audienceBand("presenter", "blocked")?.retry, "Reintentar");
  assert.equal(audienceBand("presenter", "closed")?.message, "Cerraste la ventana del público.");
  assert.equal(audienceBand("presenter", "closed")?.retry, "Abrir de nuevo");
});

test("textos de la barra", () => {
  assert.equal(nextLabel("Cierre"), "Sigue: Cierre");
  assert.equal(nextLabel("  "), "Sigue: Sin nombre");
  assert.equal(nextLabel(null), "Última diapositiva");
  assert.equal(timerLabel("1:05", false), "Tiempo transcurrido: 1:05");
  assert.equal(timerLabel("1:05", true), "Tiempo transcurrido: 1:05, en pausa");
});

test("ayuda: ⌘ en Mac, Ctrl fuera; teclas sin repetir dentro de una fila", () => {
  assert.ok(helpRows(true).some((r) => r.keys.includes("⌘ + rueda")));
  assert.ok(helpRows(false).some((r) => r.keys.includes("Ctrl + rueda")));
  for (const r of helpRows(true)) assert.equal(new Set(r.keys).size, r.keys.length, r.label);
});
