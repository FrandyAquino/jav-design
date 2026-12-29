import assert from "node:assert/strict";
import { test } from "node:test";
import { liveRecent, MAX_RECENT, pushRecent, readRecentStore } from "../../../../src/editor/features/libraries/recentComponents.ts";

test("recientes acotados, sin duplicados y el último primero", () => {
  let store = {};
  for (let i = 0; i < MAX_RECENT + 4; i++) store = pushRecent(store, "doc", `c${i}`);
  store = pushRecent(store, "doc", "c5");
  const ids = (store as Record<string, string[]>).doc!;
  assert.equal(ids.length, MAX_RECENT);
  assert.equal(ids[0], "c5");
  assert.equal(new Set(ids).size, ids.length);
});

test("limita documentos y limpia ids obsoletos", () => {
  let store = {};
  for (let i = 0; i < 30; i++) store = pushRecent(store, `d${i}`, "x");
  assert.equal(Object.keys(store).length, 20);
  assert.ok(!("d0" in store));
  const live = liveRecent({ doc: ["a", "gone", "b"] }, "doc", (id) => id !== "gone");
  assert.deepEqual(live, { ids: ["a", "b"], changed: true });
  assert.deepEqual(liveRecent({}, "doc", () => true), { ids: [], changed: false });
});

test("descarta almacenamiento corrupto o con formas inesperadas", () => {
  assert.deepEqual(readRecentStore("{nope"), {});
  assert.deepEqual(readRecentStore("[1,2]"), {});
  assert.deepEqual({ ...readRecentStore(JSON.stringify({ doc: ["a", 3, "a", "x".repeat(300)], bad: "z", __proto__x: [] })) }, { doc: ["a"] });
});
