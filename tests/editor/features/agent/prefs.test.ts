import assert from "node:assert/strict";
import { test } from "node:test";
import { loadPrefs, savePrefs } from "../../../../src/editor/features/agent/prefs.ts";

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
    assert.deepEqual(loadPrefs().multi, { mode: "split", count: 3, preset: "desktop" });
    savePrefs({ ...loadPrefs(), multi: { mode: "compare", count: 2, preset: "tablet" } });
    assert.deepEqual(loadPrefs().multi, { mode: "compare", count: 2, preset: "tablet" });
  });
  withStorage({ "jav.agent.prefs": JSON.stringify({ multi: { mode: "otro", count: 40, preset: "watch" } }) }, () => {
    assert.deepEqual(loadPrefs().multi, { mode: "split", count: 6, preset: "desktop" });
  });
});
