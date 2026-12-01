import assert from "node:assert/strict";
import { test } from "node:test";
import { percentile, summarize } from "../../../scripts/bench/stats.ts";

test("percentiles interpolados conservan muestras y exigen suficientes observaciones de cola", () => {
  assert.ok(Math.abs(percentile([0, 10, 20, 30], 0.95) - 28.5) < 1e-12);
  const samples = [30, 0, 20, 10];
  const summary = summarize(samples);
  assert.equal(summary.p50, 15);
  assert.equal(summary.p95, 28.5);
  assert.equal(summary.p99, "insuficiente");
  assert.equal(summary.p999, "insuficiente");
  assert.deepEqual(samples, [30, 0, 20, 10]);
  const thousand = summarize(Array.from({ length: 1000 }, (_, i) => i));
  assert.equal(thousand.p99, 989.01);
  assert.equal(thousand.p999, "insuficiente");
  assert.equal(summarize(Array.from({ length: 10000 }, (_, i) => i)).p999, 9989.001);
});
