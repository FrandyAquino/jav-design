/** node --expose-gc --import tsx scripts/benchmark-documents.ts [output.json]
 * Measures retained Node heap for 100 undo snapshots and an image-heavy document library.
 * Synthetic fixtures only; never opens the user's documents.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { applyOps } from "../src/core/operations/ops.ts";
import { blankDocument } from "../src/core/library/starter.ts";
import { DocStore } from "../src/server/storage/documents.ts";
import { summarize } from "./bench/stats.ts";

if (!global.gc) throw new Error("Run Node with --expose-gc");
const heap = () => { global.gc!(); return process.memoryUsage().heapUsed / 1024 / 1024; };
const dir = await mkdtemp(join(tmpdir(), "jav-memory-"));
const store = new DocStore(dir);
try {
  const doc = blankDocument("Image benchmark");
  doc.pages[0]!.children = Array.from({ length: 1000 }, (_, i) => ({ id: `node-${i}`, type: "rect", width: 20, height: 20, x: i }));
  for (let i = 0; i < 4; i++) doc.pages[0]!.children.push({ id: `image-${i}`, type: "image", width: 100, height: 100,
    src: `data:image/png;base64,${randomBytes(256 * 1024).toString("base64")}` });
  // Random payloads are valid schema image strings; decoding images is not part of this Node workload.
  const serialized = JSON.stringify(doc);
  for (let i = 0; i < 16; i++) await writeFile(join(dir, `doc-${String(i).padStart(2, "0")}.jav`), serialized);
  await store.init();
  await store.get();
  const startHeap = heap();
  const times: number[] = [];
  // 1100 ediciones (100 de calentamiento): el historial se queda en su tope, así el heap mide el estado estable.
  for (let i = 1; i <= 1100; i++) {
    const start = performance.now();
    const result = applyOps(await store.get(), [{ op: "update", id: "node-0", props: { x: i } }]);
    await store.commit(store.active, result.doc, { agent: "benchmark", summary: "move", nodeIds: ["node-0"] });
    if (i > 100) times.push(performance.now() - start);
  }
  await store.flush();
  const historyHeap = heap();
  for (let i = 0; i < 100; i++) assert.equal(store.undo(store.active, "benchmark"), true);
  assert.equal((await store.get()).pages[0]!.children[0]!.x, 1000);
  for (let i = 0; i < 100; i++) assert.equal(store.redo(store.active, "benchmark"), true);
  assert.equal((await store.get()).pages[0]!.children[0]!.x, 1100);
  await store.flush();
  const beforeList = heap();
  const firstStart = performance.now();
  assert.equal((await store.list()).length, 16);
  const firstListMs = performance.now() - firstStart;
  const listHeap = heap();
  const warmStart = performance.now();
  assert.equal((await store.list()).length, 16);
  const warmListMs = performance.now() - warmStart;
  const report = {
    node: process.versions.node, arch: process.arch,
    fixture: { nodes: doc.pages[0]!.children.length, documentMiB: Buffer.byteLength(serialized) / 1024 / 1024, revisions: 100, libraryDocuments: 16 },
    history: { retainedHeapDeltaMiB: historyHeap - startHeap, edit: summarize(times), undoRedoVerified: true },
    library: { retainedHeapDeltaMiB: listHeap - beforeList, firstListMs, warmListMs },
  };
  if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
} finally {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
}
