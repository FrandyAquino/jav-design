/** #59 · npx tsx scripts/benchmark-delivery-policy.ts [archivo.json] */
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { REVIEW_DEFAULT, runDeliveryPolicy, SHORT_BRIEF } from "./benchmark/deliveryPolicy.ts";

const repetitions = 20;
const rendererMs = 12;
const policies = ["per-section", "grouped"] as const;
type Result = Awaited<ReturnType<typeof runDeliveryPolicy>>;

function p95(values: number[]) {
  return [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]!;
}

function summarize(results: Result[]) {
  const samples = results.map(({ renders, audits, batches, commits, firstCommitToDeliveryMs, captureWaitMs }) =>
    ({ renders, audits, batches, commits, firstCommitToDeliveryMs, captureWaitMs }));
  return {
    p95CaptureWaitMs: p95(samples.map(sample => sample.captureWaitMs)),
    p95FirstCommitToDeliveryMs: p95(samples.map(sample => sample.firstCommitToDeliveryMs)),
    samples,
  };
}

const workloads = [];
for (const review of [0, REVIEW_DEFAULT]) {
  const runs: Record<typeof policies[number], Result[]> = { "per-section": [], grouped: [] };
  for (const policy of policies) await runDeliveryPolicy({ policy, review, rendererMs }); // Calentamiento no medido.
  for (let repetition = 0; repetition < repetitions; repetition++) {
    for (const policy of repetition % 2 ? ["grouped", "per-section"] as const : policies) {
      runs[policy].push(await runDeliveryPolicy({ policy, review, rendererMs }));
    }
    const perSection = runs["per-section"].at(-1)!;
    const grouped = runs.grouped.at(-1)!;
    assert.deepEqual(grouped.root, perSection.root);
    for (const [policy, result] of [["per-section", perSection], ["grouped", grouped]] as const) {
      const expectedBatches = policy === "per-section" ? 4 : 1;
      assert.equal(result.batches, expectedBatches);
      assert.equal(result.commits, expectedBatches);
      assert.equal(result.renders, (policy === "per-section" ? 5 : 1) + review);
      assert.equal(result.audits, 1 + review);
      assert.deepEqual(result.turnVerification, Array(1 + review).fill("verified"));
      assert.equal(result.evidence?.status, "verified");
      assert.equal(result.approved, review > 0);
    }
  }
  const perSection = summarize(runs["per-section"]);
  const grouped = summarize(runs.grouped);
  workloads.push({ review, perSection, grouped, captureWaitP95Reduction: 1 - grouped.p95CaptureWaitMs / perSection.p95CaptureWaitMs });
}

const report = {
  brief: SHORT_BRIEF, node: process.version, platform: process.platform, arch: process.arch, repetitions, rendererMs,
  scope: "Guiones deterministas sobre AgentRunner, DocStore y RPC, con un retardo fijo por solicitud al renderer simulado. Sin CLI real, generación de modelos, rasterización ni transporte HTTP/MCP. La ventana comienza en el primer commit confirmado.",
  workloads,
};
const json = JSON.stringify(report, null, 2) + "\n";
if (process.argv[2]) await writeFile(process.argv[2], json);
console.log(json);
