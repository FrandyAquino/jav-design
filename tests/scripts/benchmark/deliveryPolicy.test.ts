import assert from "node:assert/strict";
import { test } from "node:test";
import { REVIEW_DEFAULT, runDeliveryPolicy } from "../../../scripts/benchmark/deliveryPolicy.ts";

test("una sola raíz y cuatro bloques: lotes compatibles y lecturas finales por rol", async () => {
  for (const review of [0, REVIEW_DEFAULT]) {
    const previous = await runDeliveryPolicy({ policy: "per-section", review });
    const grouped = await runDeliveryPolicy({ policy: "grouped", review });
    assert.deepEqual(grouped.root, previous.root);
    assert.deepEqual([previous.batches, previous.commits, previous.renders, previous.audits], [4, 4, 5 + review, 1 + review]);
    assert.deepEqual([grouped.batches, grouped.commits, grouped.renders, grouped.audits], [1, 1, 1 + review, 1 + review]);
    assert.deepEqual(grouped.captures.map(({ id, role }) => [id, role]), review ? [["profile", "designer"], ["profile", "critic"]] : [["profile", "designer"]]);
    assert.deepEqual(grouped.turnVerification, review ? ["verified", "verified"] : ["verified"]);
    assert.equal(grouped.evidence?.status, "verified");
    assert.equal(grouped.approved, review > 0);
  }
});

test("detecta recorte, contraste y token ausente; corrobora la raíz después de corregir", async () => {
  const result = await runDeliveryPolicy({ policy: "grouped", review: REVIEW_DEFAULT, fixture: "defects" });
  const defects = result.defectCheck;
  assert.ok(defects);
  const byNode = [
    ["clipped-content", "section-2-text"], ["text-overflow", "section-2-text"],
    ["contrast", "section-3-text"], ["missing-token", "section-4-text"],
  ] as const;
  for (const [kind, id] of byNode) {
    assert.ok(defects.before.findings?.some(finding => finding.kind === kind && finding.nodeIds.includes(id)), kind);
    assert.ok(!defects.after.findings.some(finding => finding.kind === kind && finding.nodeIds.includes(id)), kind);
  }
  assert.deepEqual(defects.before.fit, [{ id: "section-2-text", status: "possible-overflow" }]);
  assert.deepEqual(defects.after.fit, []);
  assert.equal(defects.before.status, "unverified");
  assert.equal(defects.afterCommit?.captured, false);
  assert.equal(defects.afterCommit?.audited, false);
  assert.equal(defects.afterCapture, "stale");
  assert.equal(result.evidence?.status, "verified");
  assert.deepEqual(result.turnVerification, ["verified", "verified"]);
  assert.equal(result.approved, true);
});

test("la pantalla larga conserva las capturas de sección cuando la raíz pierde detalle", async () => {
  const result = await runDeliveryPolicy({ policy: "grouped", review: REVIEW_DEFAULT, fixture: "long" });
  for (const role of ["designer", "critic"]) {
    const shots = result.captures.filter(capture => capture.role === role);
    assert.deepEqual(shots.map(shot => shot.id), ["profile", "section-1", "section-2", "section-3", "section-4"]);
    assert.ok(shots[0]!.scale < 0.5);
    assert.ok(shots.slice(1).every(shot => shot.scale > 1));
  }
  assert.equal(result.audits, 2);
  assert.equal(result.evidence?.status, "verified");
});

test("sin captura de raíz o sin auditoría propia del Crítico, falta evidencia y no se aprueba", async () => {
  for (const fixture of ["missing-capture", "missing-audit"] as const) {
    const result = await runDeliveryPolicy({ policy: "grouped", review: REVIEW_DEFAULT, fixture });
    assert.equal(result.evidence?.status, "unverified", fixture);
    assert.equal(result.evidence?.roots[0]?.captured, fixture === "missing-audit");
    assert.equal(result.evidence?.roots[0]?.audited, fixture === "missing-capture");
    assert.equal(result.approved, false);
    assert.match(result.unverifiedReview ?? "", /Revisión sin certificar/);
    assert.deepEqual(result.roles, ["designer", "critic"]);
  }
});
