import assert from "node:assert/strict";
import { test } from "node:test";
import { CAPTURE_TEXT, captureOption, loadPrefs, savePrefs, selectionCapture } from "../../../../src/editor/features/agent/prefs.ts";

// localStorage no existe en Node: un doble en memoria basta para probar la ida y vuelta.
function withStorage(initial: Record<string, string>, fn: () => void) {
  const store = new Map(Object.entries(initial));
  const g = globalThis as { localStorage?: unknown };
  const prev = g.localStorage;
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  try {
    fn();
  } finally {
    g.localStorage = prev;
  }
}

test("prefs: multi por defecto, recordado y normalizado", () => {
  withStorage({}, () => {
    assert.deepEqual(loadPrefs().multi, { mode: "split", count: 3, preset: "desktop", axis: "layout", judge: false, pickAction: "archive", sequential: null, team: false });
    const multi = { mode: "variants", count: 4, preset: "tablet", axis: "style", judge: false, pickAction: "delete", sequential: true, team: false } as const;
    savePrefs({ ...loadPrefs(), multi });
    assert.deepEqual(loadPrefs().multi, multi);
  });
  // Spec 065 · D7: «Mejorar el frame seleccionado» se recuerda; las prefs antiguas no lo traen (false).
  withStorage({ "jav.agent.prefs": JSON.stringify({ multi: { mode: "split", count: 3, team: true } }) }, () => {
    assert.equal(loadPrefs().multi.team, true);
  });
  withStorage({ "jav.agent.prefs": JSON.stringify({ multi: { mode: "compare", count: 3, team: true } }) }, () => {
    assert.equal(loadPrefs().multi.team, false);
  });
  withStorage({ "jav.agent.prefs": JSON.stringify({ multi: { mode: "split", count: 3, team: "sí" } }) }, () => {
    assert.equal(loadPrefs().multi.team, false);
  });
  withStorage({ "jav.agent.prefs": JSON.stringify({ multi: { mode: "otro", count: 40, preset: "watch" } }) }, () => {
    assert.deepEqual(loadPrefs().multi, { mode: "split", count: 6, preset: "desktop", axis: "layout", judge: false, pickAction: "archive", sequential: null, team: false });
  });
  withStorage({ "jav.agent.prefs": JSON.stringify({ multi: { mode: "variants", count: 1, axis: 3, judge: null, pickAction: "quemar" } }) }, () => {
    assert.deepEqual(loadPrefs().multi, { mode: "variants", count: 1, preset: "desktop", axis: "layout", judge: false, pickAction: "archive", sequential: null, team: false });
  });
});

test("prefs: notify y captureSelection activos por defecto; valores raros normalizados", () => {
  withStorage({}, () => {
    const p = loadPrefs();
    assert.equal(p.notify, true);
    assert.equal(p.captureSelection, true);
    savePrefs({ ...p, notify: false, captureSelection: false });
    assert.equal(loadPrefs().notify, false);
    assert.equal(loadPrefs().captureSelection, false);
  });
  withStorage({ "jav.agent.prefs": JSON.stringify({ notify: "no", captureSelection: 0 }) }, () => {
    assert.equal(loadPrefs().notify, true);
    assert.equal(loadPrefs().captureSelection, true);
  });
  withStorage({ "jav.agent.prefs": "{roto" }, () => {
    assert.equal(loadPrefs().notify, true);
    assert.deepEqual(loadPrefs().multi.mode, "split");
  });
});

test("prefs: opción de captura y decisión de adjuntarla", () => {
  assert.deepEqual(captureOption({ withSelection: true, captureSelection: true }), { checked: true, disabled: null });
  assert.equal(captureOption({ withSelection: false, captureSelection: true }).disabled, CAPTURE_TEXT.needsSelection);
  // No debe confundirse con la manual «Adjuntar captura de la selección» del mismo menú.
  assert.equal(CAPTURE_TEXT.option, "Captura automática al enviar");
  assert.doesNotMatch(CAPTURE_TEXT.option, /^Adjuntar captura/);
  const prefs = { withSelection: true, captureSelection: true };
  assert.deepEqual(selectionCapture({ prefs, selected: 2, tray: [], maxAttachments: 6 }), { capture: true, noRoom: false });
  assert.deepEqual(selectionCapture({ prefs, selected: 0, tray: [], maxAttachments: 6 }), { capture: false, noRoom: false });
  assert.deepEqual(selectionCapture({ prefs: { ...prefs, withSelection: false }, selected: 1, tray: [], maxAttachments: 6 }).capture, false);
  assert.deepEqual(selectionCapture({ prefs: { ...prefs, captureSelection: false }, selected: 1, tray: [], maxAttachments: 6 }).capture, false);
  assert.deepEqual(selectionCapture({ prefs, selected: 1, tray: [{ source: "capture" }], maxAttachments: 6 }), { capture: false, noRoom: false });
  const full = Array.from({ length: 6 }, () => ({ source: "upload" }));
  assert.deepEqual(selectionCapture({ prefs, selected: 1, tray: full, maxAttachments: 6 }), { capture: false, noRoom: true });
});
