/** node --import tsx scripts/benchmark-document-sync.ts [output.json]
 * Compares authoritative full snapshots with incremental wire messages for identical edits.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { applyDocumentDelta, createDocumentDelta } from "../src/core/operations/documentDelta.ts";
import { applyOps } from "../src/core/operations/ops.ts";
import { blankDocument } from "../src/core/library/starter.ts";

function summarize(samples: number[]) {
  samples.sort((a, b) => a - b);
  return { medianMs: samples[Math.floor(samples.length / 2)], p95Ms: samples[Math.floor(samples.length * 0.95)] };
}
const results = [];
for (const imageCount of [0, 4]) {
  let doc = blankDocument("Document sync benchmark");
  doc.pages[0]!.children = Array.from({ length: 1000 }, (_, i) => ({ id: `node-${i}`, type: "rect", x: i, width: 20, height: 20 }));
  for (let i = 0; i < imageCount; i++) doc.pages[0]!.children.push({ id: `image-${i}`, type: "image", width: 100, height: 100,
    src: `data:image/png;base64,${randomBytes(256 * 1024).toString("base64")}` });
  const documents = [{ id: "benchmark", name: doc.name, updatedAt: doc.meta.updatedAt }];
  const initial = JSON.stringify({ type: "doc", id: "benchmark", revision: 0, doc, documents });
  let client = JSON.parse(initial).doc;
  const fullSend: number[] = [], deltaSend: number[] = [], fullReceive: number[] = [], deltaReceive: number[] = [];
  let fullBytes = 0, deltaBytes = 0;
  for (let i = 1; i <= 100; i++) {
    const next = applyOps(doc, [{ op: "update", id: imageCount ? "image-0" : "node-0", props: { x: i } }]).doc;
    documents[0]!.updatedAt = next.meta.updatedAt;
    let start = performance.now();
    const full = JSON.stringify({ type: "doc", id: "benchmark", revision: i, doc: next, documents });
    fullSend.push(performance.now() - start);
    start = performance.now();
    const delta = JSON.stringify({ type: "doc:delta", id: "benchmark", baseRevision: i - 1, revision: i,
      delta: createDocumentDelta(doc, next), documents });
    deltaSend.push(performance.now() - start);
    fullBytes += Buffer.byteLength(full);
    deltaBytes += Buffer.byteLength(delta);
    start = performance.now();
    const decoded = JSON.parse(full).doc;
    fullReceive.push(performance.now() - start);
    start = performance.now();
    client = applyDocumentDelta(client, JSON.parse(delta).delta);
    deltaReceive.push(performance.now() - start);
    assert.deepEqual(client, decoded);
    doc = next;
  }
  results.push({ nodes: doc.pages[0]!.children.length, images: imageCount, edits: 100, initialSnapshotBytes: Buffer.byteLength(initial),
    fullUpdateBytes: fullBytes, incrementalUpdateBytes: deltaBytes, reductionPercent: 100 * (1 - deltaBytes / fullBytes),
    fullSend: summarize(fullSend), incrementalSend: summarize(deltaSend), fullReceive: summarize(fullReceive), incrementalReceive: summarize(deltaReceive) });
}
const report = { runtime: process.versions.node, arch: process.arch, results };
if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
