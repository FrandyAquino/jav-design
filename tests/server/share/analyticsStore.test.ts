import assert from "node:assert/strict";
import { mkdtemp, rm, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ShareStore } from "../../../src/server/share/store.ts";

const meta = { docId: "doc", title: "Doc", pages: 1, revision: "r1", createdAt: new Date().toISOString(), fileName: "doc.html" };
const frames = [{ name: "Cover", html: "<p>Cover</p>" }, { name: "End", html: "<p>End</p>" }];

test("opt-in aggregates survive restart, sessions do not; revocation removes analytics", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-analytics-"));
  try {
    let store = new ShareStore({ dir }); await store.init();
    const record = await store.create(meta, Buffer.from("original"), frames);
    assert.deepEqual(await store.analyticsFrames(record.token), frames);
    assert.equal((await store.analyticsView(record.id)).views, 0);
    const { session } = await store.analyticsEvent(record.token, { action: "start" });
    await new Promise((r) => setTimeout(r, 25));
    const pulse = { action: "pulse", session, seq: 1, frame: 0, milliseconds: 20 };
    await store.analyticsEvent(record.token, pulse);
    const view = await store.analyticsView(record.id);
    assert.equal(view.views, 1); assert.ok(view.frames[0]!.milliseconds > 0);
    await store.analyticsEvent(record.token, pulse);
    assert.deepEqual(await store.analyticsView(record.id), view);
    const disk = await readFile(join(dir, `${record.id}.stats.json`), "utf8");
    assert.doesNotMatch(disk, /session|token|ip|cookie/i);
    store = new ShareStore({ dir }); await store.init();
    assert.deepEqual(await store.analyticsView(record.id), view);
    await assert.rejects(store.analyticsEvent(record.token, { ...pulse, seq: 2 }));
    await store.revoke(record.id);
    await assert.rejects(store.analyticsEvent(record.token, { action: "start" }));
    assert.equal((await readdir(dir)).length, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("corrupt counters fail honestly and modified frame payload is not served", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-analytics-"));
  try {
    const store = new ShareStore({ dir }); await store.init();
    const record = await store.create(meta, Buffer.from("original"), frames);
    await writeFile(join(dir, `${record.id}.stats.json`), '{}');
    await assert.rejects(store.analyticsView(record.id), /leer las estadísticas/);
    await writeFile(join(dir, `${record.id}.frames.json`), JSON.stringify([{ name: "Cover", html: "<script>bad</script>" }]));
    assert.equal(await store.analyticsFrames(record.token), null);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
