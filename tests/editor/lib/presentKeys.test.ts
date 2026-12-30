import assert from "node:assert/strict";
import { test } from "node:test";
import {
  GOTO_MAX_DIGITS,
  announcementFor,
  escapeTarget,
  gotoIndex,
  presenterCommand,
  type PresenterKey,
} from "../../../src/editor/lib/presentKeys.ts";

const key = (k: string, over: Partial<PresenterKey> = {}): PresenterKey => ({
  key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...over,
});

test("GOTO_MAX_DIGITS: 200 diapositivas caben", () => {
  assert.equal(GOTO_MAX_DIGITS, 3);
});

test("presenterCommand: navegación y letras", () => {
  assert.deepEqual(presenterCommand(key("ArrowRight"), false), { kind: "nav", action: "next" });
  assert.deepEqual(presenterCommand(key(" ", { shiftKey: true }), false), { kind: "nav", action: "prev", step: "page" });
  assert.deepEqual(presenterCommand(key("End"), false), { kind: "nav", action: "last" });
  assert.deepEqual(presenterCommand(key("L"), false), { kind: "tool", tool: "laser" });
  assert.deepEqual(presenterCommand(key("d"), false), { kind: "tool", tool: "draw" });
  assert.deepEqual(presenterCommand(key("s"), false), { kind: "tool", tool: "spotlight" });
  assert.deepEqual(presenterCommand(key("e"), false), { kind: "clearInk" });
  assert.deepEqual(presenterCommand(key("+", { shiftKey: true }), false), { kind: "zoom", dir: "in" });
  assert.deepEqual(presenterCommand(key("="), false), { kind: "zoom", dir: "in" });
  assert.deepEqual(presenterCommand(key("-"), false), { kind: "zoom", dir: "out" });
  assert.deepEqual(presenterCommand(key("z"), false), { kind: "fit" });
  assert.deepEqual(presenterCommand(key("t"), false), { kind: "toggleMode" });
  assert.deepEqual(presenterCommand(key("v"), false), { kind: "toggleView" });
  assert.deepEqual(presenterCommand(key("p"), false), { kind: "toggleTimer" });
  assert.deepEqual(presenterCommand(key("f"), false), { kind: "fullscreen" });
  assert.deepEqual(presenterCommand(key("?", { shiftKey: true }), false), { kind: "help" });
  assert.equal(presenterCommand(key("q"), false), null);
});

test("presenterCommand: dígitos y Enter", () => {
  assert.deepEqual(presenterCommand(key("3"), false), { kind: "digit", digit: "3" });
  assert.equal(presenterCommand(key("Enter"), false), null);
  assert.deepEqual(presenterCommand(key("Enter"), true), { kind: "goto" });
});

test("presenterCommand: con ⌘/Ctrl/⌥ no hay comando, salvo Esc", () => {
  for (const m of ["metaKey", "ctrlKey", "altKey"] as const) {
    assert.equal(presenterCommand(key("l", { [m]: true }), false), null, m);
    assert.equal(presenterCommand(key("ArrowRight", { [m]: true }), false), null, m);
    assert.deepEqual(presenterCommand(key("Escape", { [m]: true }), false), { kind: "escape" });
  }
});

test("escapeTarget sigue el orden de D10", () => {
  const all = { help: true, goto: "4", tool: "draw" as const, zoomed: true };
  assert.equal(escapeTarget(all), "help");
  assert.equal(escapeTarget({ ...all, help: false }), "goto");
  assert.equal(escapeTarget({ ...all, help: false, goto: "" }), "tool");
  assert.equal(escapeTarget({ ...all, help: false, goto: "", tool: "none" }), "zoom");
  assert.equal(escapeTarget({ help: false, goto: "", tool: "none", zoomed: false }), "exit");
});

test("gotoIndex", () => {
  assert.equal(gotoIndex("3", 12), 2);
  assert.equal(gotoIndex("12", 12), 11);
  assert.equal(gotoIndex("40", 12), null);
  assert.equal(gotoIndex("0", 12), null);
  assert.equal(gotoIndex("", 12), null);
  assert.equal(gotoIndex("1", 0), null);
  assert.equal(gotoIndex("1e3", 12), null);
});

test("announcementFor", () => {
  const ctx = { tool: "none" as const, tour: false, presenterView: false, timerRunning: true, zoomPct: 200 };
  assert.equal(announcementFor({ kind: "tool", tool: "laser" }, { ...ctx, tool: "laser" }), "Láser activado");
  assert.equal(
    announcementFor({ kind: "tool", tool: "draw" }, { ...ctx, tool: "draw" }),
    "Dibujar activado. E borra los dibujos de esta diapositiva.",
  );
  assert.equal(announcementFor({ kind: "tool", tool: "spotlight" }, { ...ctx, tool: "spotlight" }), "Foco activado");
  assert.equal(announcementFor({ kind: "tool", tool: "laser" }, ctx), "Herramienta desactivada");
  assert.equal(announcementFor({ kind: "clearInk" }, ctx), "Dibujos borrados");
  assert.equal(announcementFor({ kind: "toggleMode" }, { ...ctx, tour: true }), "Tour por el lienzo");
  assert.equal(announcementFor({ kind: "toggleMode" }, ctx), "Diapositivas");
  assert.equal(announcementFor({ kind: "zoom", dir: "in" }, ctx), "Zoom 200 %");
  assert.equal(announcementFor({ kind: "fit" }, ctx), "Vista completa");
  assert.equal(announcementFor({ kind: "toggleTimer" }, ctx), "Temporizador en marcha");
  assert.equal(announcementFor({ kind: "toggleTimer" }, { ...ctx, timerRunning: false }), "Temporizador en pausa");
  assert.equal(announcementFor({ kind: "toggleView" }, { ...ctx, presenterView: true }), "Vista del presentador");
  assert.equal(announcementFor({ kind: "toggleView" }, ctx), "Diapositiva en esta ventana");
  assert.equal(announcementFor({ kind: "digit", digit: "1" }, ctx), null);
  assert.equal(announcementFor({ kind: "help" }, ctx), null);
});

test("presenterCommand: ↑/↓ desplazan una línea y espacio/páginas una página antes de cambiar; ←/→ siempre cambian; A alterna 100 %", () => {
  assert.deepEqual(presenterCommand(key("ArrowDown"), false), { kind: "nav", action: "next", step: "line" });
  assert.deepEqual(presenterCommand(key("ArrowUp"), false), { kind: "nav", action: "prev", step: "line" });
  assert.deepEqual(presenterCommand(key("PageDown"), false), { kind: "nav", action: "next", step: "page" });
  assert.deepEqual(presenterCommand(key("PageUp"), false), { kind: "nav", action: "prev", step: "page" });
  assert.deepEqual(presenterCommand(key(" "), false), { kind: "nav", action: "next", step: "page" });
  assert.deepEqual(presenterCommand(key("ArrowLeft"), false), { kind: "nav", action: "prev" });
  assert.deepEqual(presenterCommand(key("Home"), false), { kind: "nav", action: "first" });
  assert.deepEqual(presenterCommand(key("a"), false), { kind: "frameFit" });
  assert.deepEqual(presenterCommand(key("A", { shiftKey: true }), false), { kind: "frameFit" });
  assert.equal(presenterCommand(key("a", { metaKey: true }), false), null);
});
