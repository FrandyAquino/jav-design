import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PREFERENCES_KEY,
  PREFERENCES_VERSION,
  PREFERENCE_DEFAULTS,
  NUDGE_MAX,
  NUDGE_MIN,
  THEME_COLOR,
  chromeAttributes,
  createPreferenceStore,
  effectiveReducedMotion,
  nudgeDelta,
  parseNudgeInput,
  parsePreferences,
  readPreferences,
  writePreferences,
  type EditorPreferences,
  type PreferenceStorage,
} from "../../../src/editor/lib/editorPreferences.ts";

/** localStorage en memoria (lo que sobrevive a una «recarga» es lo que queda en `data`). */
function memory(initial: Record<string, string> = {}): PreferenceStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
}

const blocked: PreferenceStorage = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
};

test("predeterminados: oscuro, movimiento del sistema, zoom normal, flechas 1 y 10", () => {
  assert.deepEqual(PREFERENCE_DEFAULTS, { theme: "dark", motion: "system", invertZoom: false, nudge: 1, nudgeShift: 10 });
  assert.ok(Object.isFrozen(PREFERENCE_DEFAULTS));
});

test("parsePreferences: sin datos, JSON roto o forma rara → predeterminados", () => {
  for (const raw of [null, "", "{", "null", "[]", "42", '"oscuro"', "true"]) assert.deepEqual(parsePreferences(raw), PREFERENCE_DEFAULTS, String(raw));
});

test("parsePreferences: cada campo inválido cae a su predeterminado sin tirar los válidos", () => {
  const raw = JSON.stringify({ v: 1, theme: "sepia", motion: "reduce", invertZoom: "sí", nudge: 4, nudgeShift: Number.NaN });
  assert.deepEqual(parsePreferences(raw), { theme: "dark", motion: "reduce", invertZoom: false, nudge: 4, nudgeShift: 10 });
});

test("parsePreferences: pasos fuera de rango se acotan y se redondean a centésimas", () => {
  assert.equal(parsePreferences(JSON.stringify({ nudge: 0 })).nudge, NUDGE_MIN);
  assert.equal(parsePreferences(JSON.stringify({ nudge: -5 })).nudge, NUDGE_MIN);
  assert.equal(parsePreferences(JSON.stringify({ nudgeShift: 1e9 })).nudgeShift, NUDGE_MAX);
  assert.equal(parsePreferences(JSON.stringify({ nudge: 0.123 })).nudge, 0.12);
  assert.equal(parsePreferences(JSON.stringify({ nudge: "3" })).nudge, 1, "una cadena no es un número");
  assert.equal(parsePreferences(JSON.stringify({ nudge: Infinity })).nudge, 1);
});

test("parsePreferences: migra datos sin versión o de una versión futura campo a campo y descarta claves ajenas", () => {
  assert.deepEqual(parsePreferences(JSON.stringify({ theme: "light" })), { ...PREFERENCE_DEFAULTS, theme: "light" });
  const future = parsePreferences('{"v":99,"__proto__":{"motion":"reduce"},"theme":"light","invertZoom":true,"zoomZ":true}');
  assert.deepEqual(future, { ...PREFERENCE_DEFAULTS, theme: "light", invertZoom: true });
  assert.equal("zoomZ" in future, false);
});

test("readPreferences / writePreferences: lo guardado vuelve igual tras recargar", () => {
  const storage = memory();
  const prefs: EditorPreferences = { theme: "light", motion: "reduce", invertZoom: true, nudge: 2.5, nudgeShift: 25 };
  assert.equal(writePreferences(prefs, storage), true);
  const stored = JSON.parse(storage.data[PREFERENCES_KEY]!);
  assert.equal(stored.v, PREFERENCES_VERSION);
  assert.deepEqual(readPreferences(storage), { prefs, available: true });
});

test("almacenamiento bloqueado o ausente: se leen los predeterminados y guardar no lanza", () => {
  assert.deepEqual(readPreferences(blocked), { prefs: PREFERENCE_DEFAULTS, available: false });
  assert.deepEqual(readPreferences(null), { prefs: PREFERENCE_DEFAULTS, available: false });
  assert.equal(writePreferences(PREFERENCE_DEFAULTS, blocked), false);
  assert.equal(writePreferences(PREFERENCE_DEFAULTS, null), false);
});

test("createPreferenceStore: cambia al momento, avisa, guarda y sobrevive a una recarga", () => {
  const storage = memory();
  const store = createPreferenceStore(storage);
  let calls = 0;
  const off = store.subscribe(() => calls++);
  store.set({ theme: "light", nudge: 3 });
  assert.equal(store.get().prefs.theme, "light");
  assert.equal(store.get().saved, true);
  assert.equal(calls, 1);
  off();
  const reloaded = createPreferenceStore(storage);
  assert.equal(reloaded.get().prefs.theme, "light");
  assert.equal(reloaded.get().prefs.nudge, 3);
});

test("createPreferenceStore: valida lo que entra por set y no avisa si nada cambia", () => {
  const store = createPreferenceStore(memory());
  let calls = 0;
  store.subscribe(() => calls++);
  store.set({ theme: "sepia" as never, nudgeShift: 0 });
  assert.equal(store.get().prefs.theme, "dark");
  assert.equal(store.get().prefs.nudgeShift, NUDGE_MIN);
  const before = calls;
  store.set({ theme: "dark" });
  assert.equal(calls, before);
});

test("createPreferenceStore: con almacenamiento bloqueado el cambio vale en la sesión y `saved` es false", () => {
  const store = createPreferenceStore(blocked);
  assert.equal(store.get().saved, false);
  store.set({ invertZoom: true });
  assert.equal(store.get().prefs.invertZoom, true);
  assert.equal(store.get().saved, false);
});

test("createPreferenceStore: restablecer vuelve a los predeterminados y lo guarda", () => {
  const storage = memory();
  const store = createPreferenceStore(storage);
  store.set({ theme: "light", motion: "reduce", invertZoom: true, nudge: 5, nudgeShift: 50 });
  store.reset();
  assert.deepEqual(store.get().prefs, PREFERENCE_DEFAULTS);
  assert.deepEqual(readPreferences(storage).prefs, PREFERENCE_DEFAULTS);
});

test("createPreferenceStore: `reload` recoge lo que otra pestaña guardó", () => {
  const storage = memory();
  const store = createPreferenceStore(storage);
  writePreferences({ ...PREFERENCE_DEFAULTS, theme: "light" }, storage);
  store.reload();
  assert.equal(store.get().prefs.theme, "light");
});

test("effectiveReducedMotion: «Según el sistema» sigue al SO; «Siempre» reduce aunque el SO no lo pida", () => {
  assert.equal(effectiveReducedMotion("system", false), false);
  assert.equal(effectiveReducedMotion("system", true), true);
  assert.equal(effectiveReducedMotion("reduce", false), true);
  assert.equal(effectiveReducedMotion("reduce", true), true);
});

test("nudgeDelta: flechas con el paso normal y con Mayús", () => {
  const prefs = { nudge: 1, nudgeShift: 10 };
  assert.deepEqual(nudgeDelta("ArrowLeft", false, prefs), { dx: -1, dy: 0 });
  assert.deepEqual(nudgeDelta("ArrowRight", true, prefs), { dx: 10, dy: 0 });
  assert.deepEqual(nudgeDelta("ArrowUp", false, { nudge: 2, nudgeShift: 25 }), { dx: 0, dy: -2 });
  assert.deepEqual(nudgeDelta("ArrowDown", true, { nudge: 2, nudgeShift: 25 }), { dx: 0, dy: 25 });
  assert.equal(nudgeDelta("Enter", false, prefs), null);
  assert.equal(nudgeDelta("a", true, prefs), null);
});

test("parseNudgeInput: acepta coma decimal; vacío, cero, negativo o texto no valen", () => {
  assert.equal(parseNudgeInput("2"), 2);
  assert.equal(parseNudgeInput(" 2,5 "), 2.5);
  assert.equal(parseNudgeInput("0.5"), 0.5);
  assert.equal(parseNudgeInput("5000"), NUDGE_MAX);
  for (const raw of ["", "  ", "0", "-3", "abc", "1e", "Infinity"]) assert.equal(parseNudgeInput(raw), null, raw);
});

test("chromeAttributes: tema, movimiento efectivo y color de la ventana", () => {
  assert.deepEqual(chromeAttributes(PREFERENCE_DEFAULTS, false), { javTheme: "dark", javMotion: "full", themeColor: THEME_COLOR.dark });
  assert.deepEqual(chromeAttributes(PREFERENCE_DEFAULTS, true).javMotion, "reduce");
  assert.deepEqual(chromeAttributes({ theme: "light", motion: "reduce" }, false), { javTheme: "light", javMotion: "reduce", themeColor: THEME_COLOR.light });
  assert.equal(THEME_COLOR.dark, "#101014", "el oscuro conserva el color de siempre");
});
