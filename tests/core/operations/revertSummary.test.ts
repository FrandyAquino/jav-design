import assert from "node:assert/strict";
import { test } from "node:test";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { createRevertRecord, recordCommit } from "../../../src/core/operations/revert.ts";
import { MAX_SUMMARY_ENTRIES, summarizeRecord } from "../../../src/core/operations/revertSummary.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";

const base = applyOps(blankDocument("D"), [{ op: "insert", node: { type: "frame", id: "f", name: "F", width: 10, height: 10, children: [] } }]).doc;

test("resumen acotado: más de 200 unidades marca lista parcial con el total real", () => {
  const ops = Array.from({ length: MAX_SUMMARY_ENTRIES + 5 }, (_, i) => ({ op: "insert" as const, parent: "f", node: { type: "rect" as const, id: `r${i}` } }));
  let next = base;
  for (let i = 0; i < ops.length; i += 40) next = applyOps(next, ops.slice(i, i + 40)).doc;
  const sum = summarizeRecord(recordCommit(createRevertRecord(), base, next));
  assert.equal(sum.entries.length, MAX_SUMMARY_ENTRIES);
  assert.equal(sum.truncated, true);
  assert.ok(sum.total >= MAX_SUMMARY_ENTRIES + 5);
});

test("nombres con controles se aplanan y una unidad sin cambio neto no aparece", () => {
  const renamed = applyOps(base, [{ op: "update", id: "f", props: { name: "A\nB" } }]).doc;
  const back = applyOps(renamed, [{ op: "update", id: "f", props: { name: "F" } }]).doc;
  const rec = recordCommit(createRevertRecord(), base, renamed);
  assert.equal(summarizeRecord(rec).entries[0]!.name, "A B");
  recordCommit(rec, renamed, back);
  assert.deepEqual(summarizeRecord(rec).entries, []);
});

test("tooBig no da desglose", () => {
  const rec = createRevertRecord();
  rec.tooBig = true;
  assert.deepEqual(summarizeRecord(rec), { entries: [], total: 0, tooBig: true });
});
