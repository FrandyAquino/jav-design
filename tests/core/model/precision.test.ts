import assert from "node:assert/strict";
import { test } from "node:test";
import { ColumnsSchema, GuidesSchema, columnWidth, changeGuides } from "../../../src/core/model/precision.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { applyDocumentDelta, createDocumentDelta } from "../../../src/core/operations/documentDelta.ts";
import { repairDocument, validateDocument } from "../../../src/core/model/schema.ts";

test("guías: límites, ids únicos y datos hostiles", () => {
  const guide = { id: "g1", axis: "x", position: 12.25 };
  assert.ok(GuidesSchema.safeParse([guide]).success);
  for (const raw of [[guide, guide], [{ ...guide, position: Infinity }], [{ ...guide, id: "__proto__" }], [{ ...guide, axis: "z" }], [{ ...guide, position: 1000001 }], [{ ...guide, extra: true }]]) assert.equal(GuidesSchema.safeParse(raw).success, false);
  assert.equal(GuidesSchema.safeParse(Array.from({ length: 201 }, (_, i) => ({ ...guide, id: `g${i}` }))).success, false);
});

test("guías por id: editores concurrentes y desplazamientos sin esperar eco", () => {
  const before = blankDocument("Concurrente"), page = before.pages[0].id;
  const edit = (guideChange: unknown) => ({ op: "updatePage" as const, page, props: { guideChange } });
  const first = applyOps(before, [edit({ action: "add", guide: { id: "a", axis: "x", position: 10 } })]).doc;
  const next = applyOps(first, [edit({ action: "add", guide: { id: "b", axis: "y", position: 20 } }),
    ...Array.from({ length: 10 }, () => edit({ action: "offset", id: "a", delta: 1 }))]).doc;
  assert.deepEqual(next.pages[0].guides, [{ id: "a", axis: "x", position: 20 }, { id: "b", axis: "y", position: 20 }]);
  assert.equal(first.pages[0].guides![0].position, 10);
  assert.throws(() => changeGuides(next.pages[0].guides!, { action: "offset", id: "a", delta: 1000000 }), /guides/);
  assert.throws(() => changeGuides([], { action: "set", guide: { id: "a", axis: "x", position: 1 } }), /ya no existe/);
  assert.throws(() => changeGuides([], { action: "remove", id: "__proto__" }), /no válido/);
  assert.throws(() => applyOps(next, [edit({ action: "offset", id: "a", delta: 1 }), edit({ action: "remove", id: "missing" })]), /ya no existe/);
  assert.equal(next.pages[0].guides![0].position, 20);
});

test("guías: operaciones atómicas, duplicación independiente y deltas de ida/vuelta", () => {
  const before = blankDocument("Guías"), page = before.pages[0].id;
  const after = applyOps(before, [{ op: "updatePage", page, props: { guides: [{ id: "g", axis: "y", position: -12.5 }] } }]).doc;
  assert.equal(before.pages[0].guides, undefined);
  const synced = applyDocumentDelta(before, createDocumentDelta(before, after));
  assert.deepEqual(synced, after);
  assert.notEqual(synced.pages[0], before.pages[0]);
  assert.deepEqual(applyDocumentDelta(after, createDocumentDelta(after, before)), before);
  const duplicate = applyOps(after, [{ op: "duplicatePage", page }]).doc;
  assert.deepEqual(duplicate.pages[0].guides, duplicate.pages[1].guides);
  assert.notEqual(duplicate.pages[0].guides, duplicate.pages[1].guides);
  assert.deepEqual(validateDocument(JSON.parse(JSON.stringify(after))), after);
  assert.throws(() => applyOps(after, [{ op: "updatePage", page, props: { guides: [{ id: "g", axis: "x", position: NaN }] } }]), /guides/);
});

test("columnas: solo frames, sin mutar layout; rejilla demasiado grande no se pinta", () => {
  const grid = { count: 4, margin: 20, gap: 10 };
  assert.equal(columnWidth(470, grid), 100);
  assert.equal(columnWidth(40, grid), null);
  assert.equal(ColumnsSchema.safeParse({ ...grid, count: 65 }).success, false);
  const doc = blankDocument("Columnas");
  const next = applyOps(doc, [{ op: "insert", node: { id: "f", type: "frame", width: 470, columns: grid, layout: "horizontal", children: [{ id: "c", type: "rect", width: 20.5 }] } }]).doc;
  assert.equal(next.pages[0].children[0].children![0].width, 20.5);
  assert.throws(() => applyOps(next, [{ op: "update", id: "c", props: { columns: grid } }]), /solo se admite en frames/);
  const corrupt = JSON.parse(JSON.stringify(next));
  corrupt.pages[0].guides = [{ id: "g", axis: "x", position: "bad" }];
  corrupt.pages[0].children[0].children[0].columns = grid;
  repairDocument(corrupt);
  assert.equal(corrupt.pages[0].guides, undefined);
  assert.equal(corrupt.pages[0].children[0].children[0].columns, undefined);
  validateDocument(corrupt);
});
