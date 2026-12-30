import assert from "node:assert/strict";
import { test } from "node:test";
import { withActiveEntry } from "../../../src/editor/lib/activeCatalog.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";

const doc = (name: string, updatedAt: string) => ({ version: 2, name, meta: { createdAt: "2026-01-01T00:00:00.000Z", updatedAt }, pages: [] }) as unknown as JavDocument;
const listed = [
  { id: "a", name: "A", updatedAt: "2026-01-01T00:00:00.000Z" },
  { id: "b", name: "B", updatedAt: "2026-02-01T00:00:00.000Z", library: { id: "l", name: "L" } },
];

test("la entrada del activo toma el updatedAt y el nombre del documento recibido sin tocar las demás (#25)", () => {
  const next = withActiveEntry(listed, "a", doc("A2", "2026-03-01T00:00:00.000Z"));
  assert.deepEqual(next[0], { id: "a", name: "A2", updatedAt: "2026-03-01T00:00:00.000Z" });
  assert.equal(next[1], listed[1]);
  assert.equal(listed[0]!.updatedAt, "2026-01-01T00:00:00.000Z");
});

test("conserva la misma lista si ya está al día o el activo no figura en el catálogo", () => {
  assert.equal(withActiveEntry(listed, "a", doc("A", "2026-01-01T00:00:00.000Z")), listed);
  assert.equal(withActiveEntry(listed, "zz", doc("Z", "2026-05-01T00:00:00.000Z")), listed);
  const kept = withActiveEntry(listed, "b", doc("B", "2026-04-01T00:00:00.000Z"));
  assert.deepEqual(kept[1]!.library, { id: "l", name: "L" });
});
