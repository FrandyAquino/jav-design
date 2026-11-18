import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { EDITORIAL } from "../../../src/core/library/styles/data/editorial.ts";
import { createRpc } from "../../../src/server/api/rpc.ts";
import { createCreativeRpc } from "../../../src/server/api/creativeRpc.ts";
import { createDocLocks } from "../../../src/server/api/docLocks.ts";
import { createGuards } from "../../../src/server/api/guards.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { locate } from "../../../src/core/model/tree.ts";

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "jav-creative-"));
  const store = new DocStore(dir); await store.init();
  await store.activate(await store.create("Creative", "blank"));
  const options = {
    readOnlyOf: (agent: string) => agent === "Critic",
    zoneOf: (agent: string) => agent === "Zone" ? { zoneId: "root", name: "Zona" } : null,
    groupDocOf: (agent: string) => agent === "Group" ? "another" : null,
  };
  const base = createRpc(store, { connected: () => false, request: async () => null }, new AttachmentStore(dir), options);
  await base.batch!({ ops: [{ op: "insert", node: { id: "root", type: "frame", name: "Offer", width: 400, height: 200, children: [{ id: "text", type: "text", text: "Hola", width: 120, height: 40, fontSize: 20 }] } }] });
  const rpc = createCreativeRpc({ store, docId: (p) => typeof p.docId === "string" ? p.docId : store.active, exclusive: createDocLocks(), guards: createGuards(store, options), batch: base.batch! });
  return { dir, store, base, rpc, async close() { await store.flush(); await rm(dir, { recursive: true, force: true }); } };
}

test("creative brand: complete guide and tokens persist together, CAS, one undo, readonly and zone protection", async () => {
  const s = await setup();
  try {
    const before = (await s.store.get()).variables;
    const state = await s.rpc.getBrandStyle!({}) as { revision: string };
    const count = s.store.activity.length;
    await s.rpc.saveBrandStyle!({ style: EDITORIAL, expected: state.revision, agent: "Nova" });
    assert.equal(s.store.activity.length, count + 1);
    assert.deepEqual((await s.rpc.getBrandStyle!({}) as { style: unknown }).style, EDITORIAL);
    await assert.rejects(s.rpc.saveBrandStyle!({ style: EDITORIAL, expected: state.revision, overwrite: true }), /cambió/);
    for (const agent of ["Critic", "Zone", "Group"]) await assert.rejects(s.rpc.saveBrandStyle!({ style: EDITORIAL, overwrite: true, agent }));
    await s.store.flush();
    const reopened = new DocStore(s.dir); await reopened.init();
    assert.deepEqual((await reopened.get(s.store.active)).variables, (await s.store.get()).variables);
    await reopened.flush();
    assert.ok(s.store.undo(s.store.active, "Tú"));
    assert.deepEqual((await s.store.get()).variables, before);
  } finally { await s.close(); }
});

test("creative formats create named copies with one undo, preserve source and obey mutation guards", async () => {
  const s = await setup();
  try {
    const source = locate(await s.store.get(), "root")!.node;
    const count = s.store.activity.length;
    const result = await s.rpc.resizeDesign!({ id: "root", formats: ["post", "story", "banner"] }) as { copies: { id: string }[] };
    assert.equal(result.copies.length, 3);
    assert.equal(s.store.activity.length, count + 1);
    const doc = await s.store.get();
    assert.deepEqual(locate(doc, "root")!.node, source);
    assert.equal(locate(doc, result.copies[0]!.id)!.node.width, 1080);
    assert.equal(locate(doc, result.copies[1]!.id)!.node.height, 1920);
    assert.ok(s.store.undo(s.store.active, "Tú"));
    assert.equal((await s.store.get()).pages[0]!.children.length, 1);
    for (const agent of ["Critic", "Zone", "Group"]) await assert.rejects(s.rpc.resizeDesign!({ id: "root", formats: ["post"], agent }));
    await assert.rejects(s.rpc.resizeDesign!({ id: "root", formats: ["constructor"] }), /formato/);
  } finally { await s.close(); }
});

test("creative localization returns actual editable text ids and says translation remains pending", async () => {
  const s = await setup();
  try {
    const result = await s.rpc.prepareLocalization!({ id: "root", languages: ["en", "fr"] }) as { copies: { id: string; language: string; texts: { id: string; text: string }[] }[]; warnings: string[] };
    assert.equal(result.copies[0]!.language, "en");
    assert.equal(result.copies[0]!.texts[0]!.text, "Hola");
    assert.notEqual(result.copies[0]!.texts[0]!.id, "text");
    assert.match(result.warnings.join(" "), /no traduce/);
    assert.equal(locate(await s.store.get(), "text")!.node.text, "Hola");
    const before = s.store.activity.length;
    await s.rpc.getTextFit!({ id: result.copies[0]!.id });
    assert.equal(s.store.activity.length, before);
  } finally { await s.close(); }
});

test("creative preparation rejects an intervening document change before batch writes", async () => {
  const s = await setup();
  try {
    const rpc = createCreativeRpc({ store: s.store, docId: () => s.store.active, exclusive: createDocLocks(), guards: createGuards(s.store), batch: async (p) => {
      await s.base.batch!({ ops: [{ op: "update", id: "text", props: { text: "Changed" } }] });
      return s.base.batch!(p);
    } });
    await assert.rejects(rpc.resizeDesign!({ id: "root", formats: ["post"] }), /cambió/);
    assert.equal((await s.store.get()).pages[0]!.children.length, 1);
    assert.equal(locate(await s.store.get(), "text")!.node.text, "Changed");
  } finally { await s.close(); }
});
