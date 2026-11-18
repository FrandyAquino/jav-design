import assert from "node:assert/strict";
import { createRevertRecord, recordCommit, planRevert } from "../../../src/core/operations/revert.ts";
import { test } from "node:test";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { EDITORIAL } from "../../../src/core/library/styles/data/editorial.ts";
import { planBrandStyle, readBrandStyle } from "../../../src/core/library/brandStyle.ts";
import { applyVariablesPatch } from "../../../src/core/model/themes.ts";
import { VariableSchema } from "../../../src/core/model/schema.ts";

test("brand checkpoint preserves a later complete guide and its tokens as one conflict", () => {
  const source = starterDocument();
  const first = applyVariablesPatch(source, planBrandStyle(source, EDITORIAL).patch).doc;
  const record = createRevertRecord(); recordCommit(record, source, first);
  const style = { ...EDITORIAL, name: "Marca de otra persona" };
  const later = applyVariablesPatch(first, planBrandStyle(first, style, true).patch).doc;
  const reverted = planRevert(record, later);
  assert.deepEqual(readBrandStyle(reverted.doc), style);
  assert.deepEqual(reverted.doc.variables, later.variables);
  assert.ok(reverted.conflicts.length > 0);
});

test("brand checkpoint restores the complete previous state when no other actor changed it", () => {
  const source = starterDocument();
  const first = applyVariablesPatch(source, planBrandStyle(source, EDITORIAL).patch).doc;
  const record = createRevertRecord(); recordCommit(record, source, first);
  const reverted = planRevert(record, first);
  assert.equal(readBrandStyle(reverted.doc), null);
  assert.deepEqual(reverted.doc.variables, source.variables);
  assert.equal(reverted.conflicts.length, 0);
});

test("brand roundtrips the complete style through safe bounded variables and normal style tokens", () => {
  const doc = starterDocument();
  const plan = planBrandStyle(doc, EDITORIAL);
  const after = applyVariablesPatch(doc, plan.patch).doc;
  assert.deepEqual(readBrandStyle(after), EDITORIAL);
  assert.equal(after.variables["style.id"]!.value, "editorial");
  for (const variable of Object.values(after.variables)) assert.ok(VariableSchema.safeParse(variable).success);
  assert.equal(readBrandStyle(doc), null);
});

test("brand protects namespace collisions and existing guide changes without explicit overwrite", () => {
  const doc = starterDocument();
  doc.variables["brand.guide.part0"] = { type: "string", value: "User content" };
  assert.throws(() => planBrandStyle(doc, EDITORIAL, true), /reservado|incompleta/);
  delete doc.variables["brand.guide.part0"];
  const first = applyVariablesPatch(doc, planBrandStyle(doc, EDITORIAL).patch).doc;
  const changed = { ...EDITORIAL, name: "Nueva marca" };
  assert.throws(() => planBrandStyle(first, changed), /overwrite/);
  assert.deepEqual(readBrandStyle(applyVariablesPatch(first, planBrandStyle(first, changed, true).patch).doc), changed);
  delete first.variables["brand.guide.part1"];
  assert.throws(() => readBrandStyle(first), /incompleta/);
});

test("brand overwrite removes only its validated previous chunks and rejects additional namespace data", () => {
  const doc = starterDocument();
  const longer = { ...EDITORIAL, description: "Á".repeat(200) };
  const first = applyVariablesPatch(doc, planBrandStyle(doc, longer).patch).doc;
  first.variables["custom.brand"] = { type: "string", value: "Keep" };
  const previousCount = first.variables["brand.guide.count"]!.value as number;
  const next = applyVariablesPatch(first, planBrandStyle(first, EDITORIAL, true).patch).doc;
  assert.ok((next.variables["brand.guide.count"]!.value as number) < previousCount);
  assert.equal(next.variables[`brand.guide.part${previousCount - 1}`], undefined);
  assert.equal(next.variables["custom.brand"]!.value, "Keep");
  next.variables["brand.guide.notes"] = { type: "string", value: "User notes" };
  assert.throws(() => planBrandStyle(next, longer, true), /incompleta|dañada/);
  assert.equal(next.variables["brand.guide.notes"]!.value, "User notes");
});
