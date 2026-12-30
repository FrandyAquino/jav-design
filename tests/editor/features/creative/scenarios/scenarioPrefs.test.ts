import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyStore, MAX_STORE_CHARS, type ContentScenario } from "../../../../../src/core/content/scenarios.ts";
import { loadScenarios, saveScenarios, SCENARIOS_KEY } from "../../../../../src/editor/features/creative/scenarios/scenarioPrefs.ts";

const memory = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };
const scenario: ContentScenario = { id: "s1", name: "Largo", baseline: { t: "a" }, texts: { t: "aaaa" }, origin: null, createdAt: 1 };

test("guarda y recupera por documento y raíz", () => {
  const s = memory();
  assert.ok(saveScenarios({ v: 1, roots: { "d\u0000r": [scenario] } }, s));
  assert.deepEqual(loadScenarios(s).roots["d\u0000r"], [scenario]);
});

test("almacenamiento corrupto, bloqueado o lleno no rompe ni pisa", () => {
  const s = memory(); s.m.set(SCENARIOS_KEY, "{roto");
  assert.deepEqual(loadScenarios(s), emptyStore());
  assert.deepEqual(loadScenarios({ getItem: () => { throw new Error("bloqueado"); }, setItem: () => {} }), emptyStore());
  assert.equal(saveScenarios(emptyStore(), { getItem: () => null, setItem: () => { throw new Error("cuota"); } }), false);
  const huge = { ...scenario, texts: { t: "x".repeat(2000) }, baseline: { t: "x".repeat(2000) } };
  const roots = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`d\u0000r${i}`, [huge]]));
  assert.ok(JSON.stringify({ v: 1, roots }).length > MAX_STORE_CHARS);
  assert.equal(saveScenarios({ v: 1, roots }, s), false);
  assert.equal(s.m.get(SCENARIOS_KEY), "{roto", "conserva lo anterior");
});
