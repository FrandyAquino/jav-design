import assert from "node:assert/strict";
import { test } from "node:test";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { auditDesign } from "../../../src/core/agents/designAudit.ts";
import { auditEvidence } from "../../../src/core/agents/designEvidence.ts";
import { CONTEXTUAL_BRIEFS, scope } from "../../../scripts/benchmark/briefs.ts";
import { aggregateSamples, benchmarkMetadata, checkEditContract, seedDocument, comparableConfig } from "../../../scripts/benchmark/designReport.ts";
import { resolve } from "node:path";

test("semillas de edición: el cambio exacto pasa y un rediseño ajeno falla", () => {
  for (const brief of CONTEXTUAL_BRIEFS) {
    const before = seedDocument([brief]);
    const edited = applyOps(before, brief.edits!.map((edit) => ({ op: "update" as const, id: edit.id, props: edit.props }))).doc;
    assert.deepEqual(checkEditContract(before, edited, brief), { violations: [], unmet: [] });
    assert.equal(checkEditContract(before, before, brief)!.unmet.length, 1);
    const bad = applyOps(edited, [{ op: "update", id: brief.frames[0]!.children![0]!.id, props: { x: 99 } }]).doc;
    assert.equal(checkEditContract(before, bad, brief)!.violations.length, 1);
    assert.ok(!scope(brief.frames.map((f) => f.id), true).includes("vacío"));
    assert.equal(auditEvidence(auditDesign(edited)).objective, 0);
  }
});

test("auditoría: recomendaciones y estimaciones no se suman como defectos objetivos", () => {
  const audit = auditDesign(seedDocument(CONTEXTUAL_BRIEFS));
  audit.summary.byKind = { contrast: 2, "missing-token": 1, "spacing-off-scale": 5, "touch-target": 4, "text-overflow": 1 };
  assert.deepEqual(auditEvidence(audit), { objective: 3, objectiveByKind: { contrast: 2, "missing-token": 1 }, contextual: 10, truncated: false });
});

test("agregados: ignora ausencias sin convertirlas en cero; muestra dispersión y cobertura", () => {
  assert.deepEqual(aggregateSamples([3, undefined, 1, 5]), { n: 3, missing: 1, mean: 3, min: 1, max: 5 });
  assert.deepEqual(aggregateSamples([undefined]), { n: 0, missing: 1, mean: null, min: null, max: null });
  assert.equal(comparableConfig({ model: "a", rounds: 1 }, { rounds: 1, model: "a" }), true);
  assert.equal(comparableConfig({ model: "a", rounds: 1 }, { model: "b", rounds: 1 }), false);
});

test("contrato de edición detecta altas, bajas y cambios de orden", () => {
  const brief = CONTEXTUAL_BRIEFS[1]!;
  const before = seedDocument([brief]);
  const changed = structuredClone(before);
  changed.pages[0]!.children[0]!.children!.reverse();
  assert.ok(checkEditContract(before, changed, brief)!.violations.includes("b-brand-edit"));
  changed.pages[0]!.children[0]!.children!.pop();
  changed.pages[0]!.children[0]!.children!.push({ id: "intruso", type: "rect", width: 8, height: 8 });
  assert.ok(checkEditContract(before, changed, brief)!.violations.includes("intruso"));
});

test("semilla idéntica entre repeticiones e independiente de mutaciones anteriores", () => {
  const first = seedDocument(CONTEXTUAL_BRIEFS);
  const second = seedDocument(CONTEXTUAL_BRIEFS);
  assert.deepEqual(first, second);
  first.pages[0]!.children[0]!.children![0]!.x = 999;
  assert.notDeepEqual(first, second);
  assert.deepEqual(seedDocument(CONTEXTUAL_BRIEFS), second);
});

test("metadata distingue el checkout servido del evaluador local y conserva la configuración", async () => {
  const root = resolve(import.meta.dirname, "../../..");
  const settings = { model: "claude-sonnet-5-5", effort: "high", criticProvider: "other" };
  const report = await benchmarkMetadata(resolve(root, "tests/fixtures/benchmark-server-missing"), root, CONTEXTUAL_BRIEFS, settings);
  assert.equal(report.schemaVersion, 2);
  assert.equal(report.serverSources["src/server/agents/prompts.ts"], null, "no etiqueta el prompt local como si fuera el servido");
  assert.match(report.evaluatorSources["src/core/agents/designEvidence.ts"]!, /^[a-f0-9]{64}$/);
  assert.match(report.harnessSources["scripts/bench-design.ts"]!, /^[a-f0-9]{64}$/);
  assert.deepEqual(report.settings, settings);
});
