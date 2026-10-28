import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AgentRunner } from "../../../src/server/agents/runner.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";

test("concurrent creation reserves distinct IDs and overlapping flushes preserve the latest document", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "jav-store-"));
  const store = new DocStore(dir);
  t.after(async () => { await store.flush(); await rm(dir, { recursive: true, force: true }); });
  await store.init();
  const ids = await Promise.all(Array.from({ length: 24 }, () => store.create("Same name")));
  assert.equal(new Set(ids).size, 24);
  const id = ids[0]!;
  const writes: Promise<void>[] = [];
  for (let n = 0; n < 12; n++) {
    const doc = structuredClone(await store.get(id));
    doc.name = `Revision ${n}`;
    await store.commit(id, doc, { agent: "test", summary: "edit", nodeIds: [] });
    writes.push(store.flush());
  }
  await Promise.all(writes);
  assert.equal(JSON.parse(await readFile(join(dir, `${id}.jav`), "utf8")).name, "Revision 11");
  assert.equal((await readdir(dir)).filter((f) => f.endsWith(".tmp")).length, 0);
  assert.equal(store.undo(id, "test"), true);
  assert.equal((await store.get(id)).name, "Revision 10");
  assert.equal(store.redo(id, "test"), true);
  assert.equal((await store.get(id)).name, "Revision 11");
});

test("metadata listing refreshes external files without retaining document bodies", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "jav-metadata-"));
  const store = new DocStore(dir);
  t.after(async () => { await store.flush(); await rm(dir, { recursive: true, force: true }); });
  await store.init();
  const path = join(dir, "external.jav");
  const doc = blankDocument("External");
  await writeFile(path, JSON.stringify(doc));
  assert.ok((await store.list()).some((d) => d.name === "External"));
  const listed = await store.list();
  listed.find((d) => d.id === "external")!.name = "Caller mutation";
  assert.equal((await store.list()).find((d) => d.id === "external")!.name, "External");
  doc.name = "Modified";
  await writeFile(join(dir, "replacement.tmp"), JSON.stringify(doc));
  await rename(join(dir, "replacement.tmp"), path);
  assert.equal((await store.list()).find((d) => d.id === "external")!.name, "Modified");
  assert.equal((await store.get("external")).name, "Modified", "listing must not retain a stale full document");
  await writeFile(join(dir, "invalid.jav"), "{}");
  assert.ok(!(await store.list()).some((d) => d.id === "invalid"));
  await rm(path);
  assert.ok(!(await store.list()).some((d) => d.id === "external"));
});

test("read cache evicts old clean documents, deduplicates loads and protects active documents and history", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "jav-cache-"));
  const store = new DocStore(dir);
  t.after(async () => { await store.flush(); await rm(dir, { recursive: true, force: true }); });
  for (let i = 0; i < 20; i++) await writeFile(join(dir, `doc-${i}.jav`), JSON.stringify(blankDocument(`Doc ${i}`)));
  await store.init();
  const active = await store.get();
  const [first, same] = await Promise.all([store.get("doc-1"), store.get("doc-1")]);
  assert.equal(first, same);
  await store.setVariables("doc-2", { color: { type: "color", value: "#ffffff" } }, "test");
  for (let i = 3; i < 20; i++) await store.get(`doc-${i}`);
  assert.equal(await store.get(), active);
  assert.notEqual(await store.get("doc-1"), first, "old read-only document reloads after eviction");
  assert.equal(store.undo("doc-2", "test"), true, "dirty/history-bearing documents are pinned");
  assert.equal((await store.get("doc-2")).variables.color, undefined);
  assert.equal(store.redo("doc-2", "test"), true);
  await store.flush();
  const saved = JSON.parse(await readFile(join(dir, "doc-2.jav"), "utf8"));
  assert.equal(saved.variables.color.value, "#ffffff");
});

test("100 image-heavy undo steps survive cache churn and redo restores the latest image", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "jav-history-"));
  const store = new DocStore(dir);
  t.after(async () => { await store.flush(); await rm(dir, { recursive: true, force: true }); });
  await store.init();
  const id = await store.create("Images");
  const doc = await store.get(id);
  const image = `data:image/png;base64,${"A".repeat(64_000)}`;
  await store.commit(id, applyOps(doc, [{ op: "insert", node: { id: "image", type: "image", src: image, x: 0 } }]).doc,
    { agent: "test", summary: "insert", nodeIds: ["image"] });
  for (let i = 1; i <= 100; i++) {
    const next = applyOps(await store.get(id), [{ op: "update", id: "image", props: { x: i, ...(i === 100 ? { src: "data:image/png;base64,BBBB" } : {}) } }]).doc;
    await store.commit(id, next, { agent: "test", summary: "move", nodeIds: ["image"] });
  }
  for (let i = 0; i < 12; i++) await store.create(`Other ${i}`);
  for (let i = 0; i < 100; i++) assert.equal(store.undo(id, "test"), true);
  assert.equal(store.undo(id, "test"), false);
  assert.equal((await store.get(id)).pages[0]!.children[0]!.src, image);
  assert.equal((await store.get(id)).pages[0]!.children[0]!.x, 0);
  for (let i = 0; i < 100; i++) assert.equal(store.redo(id, "test"), true);
  assert.equal((await store.get(id)).pages[0]!.children[0]!.src, "data:image/png;base64,BBBB");
  assert.equal((await store.get(id)).pages[0]!.children[0]!.x, 100);
});

test("overlapping chat saves remain atomic and private", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "jav-chat-save-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const runner = new AgentRunner(dir, { port: 1, mcp: { command: "unused", args: [] }, context: async () => ({ docId: "test", docName: "test", selection: [] }) });
  await Promise.all(Array.from({ length: 20 }, () => runner.save()));
  assert.deepEqual(JSON.parse(await readFile(join(dir, ".agents.json"), "utf8")), []);
  assert.equal((await stat(join(dir, ".agents.json"))).mode & 0o777, 0o600);
  assert.deepEqual(await readdir(dir), [".agents.json"]);
});
