import assert from "node:assert/strict";
import { test } from "node:test";
import { documentDate, projectRows, searchMatches } from "../../../../src/editor/features/home/homeModel.ts";

const docs = [
  { id: "b", name: "Proyecto 10", updatedAt: "2026-03-03T00:00:00Z" },
  { id: "a", name: "Proyecto 2", updatedAt: "2026-03-01T00:00:00Z" },
  { id: "c", name: "Árbol", updatedAt: "invalid" },
];
test("Home prioritizes confirmed opens, then actual modification time, ignoring missing ids", () => {
  const recent = [{ id: "a", openedAt: 300 }, { id: "missing", openedAt: 900 }, { id: "c", openedAt: Number.NaN }];
  assert.deepEqual(projectRows(docs, recent, "", "recent").map(item => item.id), ["a", "b", "c"]);
  assert.deepEqual(docs.map(item => item.id), ["b", "a", "c"], "input is not mutated");
});
test("Home projects keep natural name order and accent-insensitive search", () => {
  assert.deepEqual(projectRows(docs, [], "proyecto", "projects").map(item => item.id), ["a", "b"]);
  assert.equal(searchMatches("Árbol", " arbol "), true);
  assert.deepEqual(projectRows(docs, [], "missing", "recent"), []);
});
test("Home dates distinguish opened from modified and never invent invalid timestamps", () => {
  assert.equal(documentDate(docs[0]!, []).label, "Modificado");
  assert.equal(documentDate(docs[0]!, [{ id: "b", openedAt: 1000 }]).label, "Abierto");
  assert.equal(documentDate(docs[2]!, []).dateTime, undefined);
  assert.equal(documentDate(docs[0]!, [{ id: "b", openedAt: Number.MAX_SAFE_INTEGER }]).dateTime, undefined);
  assert.equal(documentDate(docs[2]!, []).text, "Fecha no disponible");
});
