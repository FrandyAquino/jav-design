import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { createRpc } from "../../../src/server/api/rpc.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { toolsFor } from "../../../src/core/agents/settings.ts";
let dir: string, store: DocStore;
const bridge = { connected: () => true, request: async () => ({ ok: true }) };
const links = [{ trigger: "click", action: "navigate", targetId: "b" }];
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-prototype-")); store = new DocStore(dir); await store.init(); await store.activate(await store.create("Prototype", "blank"));
  const rpc = createRpc(store, bridge, new AttachmentStore(dir));
  await rpc.batch!({ ops: [{ op: "insert", node: { id: "a", type: "frame", children: [{ id: "hot", type: "rect" }] } }, { op: "insert", node: { id: "b", type: "frame" } }] });
});
afterEach(async () => { await store.flush(); await rm(dir, { recursive: true, force: true }); });
test("MCP contract permissions, set/get, signature, one undo/redo and roundtrip persistence", async () => {
  for (const role of ["designer", "critic"] as const) for (const level of ["read", "design"] as const) {
    const tools = toolsFor({ level, export: false, remoteImages: false }, role, false);
    assert.ok(tools.includes("jav_get_prototype_links"));
    assert.equal(tools.includes("jav_set_prototype_links"), role === "designer" && level === "design");
  }
  const rpc = createRpc(store, bridge, new AttachmentStore(dir)), docId = store.active;
  const before = store.activity.length;
  await rpc.setPrototypeLinks!({ docId, id: "hot", links, agent: "Nova · Diseñador" });
  assert.equal(store.activity.length, before + 1); assert.equal(store.activity.at(-1)!.agent, "Nova · Diseñador");
  assert.deepEqual(await rpc.getPrototypeLinks!({ docId, id: "hot" }), { nodes: [{ id: "hot", links }] });
  assert.ok(store.undo(docId, "Tú")); assert.deepEqual(await rpc.getPrototypeLinks!({ docId, id: "hot" }), { nodes: [{ id: "hot", links: [] }] });
  assert.ok(store.redo(docId, "Tú")); await store.flush();
  const next = new DocStore(dir); await next.init(); assert.deepEqual((await next.get(docId)).pages, (await store.get(docId)).pages); await next.flush();
  const imported = await rpc.importDocument!({ content: JSON.stringify(await store.get(docId)), strict: true, open: false, name: "Imported prototype", agent: "External" }) as { id: string };
  assert.deepEqual(await rpc.getPrototypeLinks!({ docId: imported.id, id: "hot" }), { nodes: [{ id: "hot", links }] });
  const html = await rpc.exportHtml!({ docId, id: "a", prototype: true }) as { html: string };
  assert.ok(html.html.includes("prototype-data"));
  await rpc.setPrototypeLinks!({ docId, id: "hot", links: [] });
  assert.deepEqual(await rpc.getPrototypeLinks!({ docId, id: "hot" }), { nodes: [{ id: "hot", links: [] }] });
});
test("RPC uses batch guards: read-only, zones, group document, invalid ref and virtual id atomic rejection", async () => {
  const rpc = createRpc(store, bridge, new AttachmentStore(dir), {
    readOnlyOf: (a) => a.startsWith("Iris"), zoneOf: (a) => a.startsWith("Nova") ? { zoneId: "a", name: "A" } : null,
    groupDocOf: (a) => a.startsWith("Other") ? "different-document" : null,
  });
  const before = store.activity.length;
  for (const input of [{ id: "hot", links, agent: "Iris · Crítico" }, { id: "b", links, agent: "Nova" },
    { id: "hot", links, agent: "Other" }, { id: "hot", links: [{ ...links[0], targetId: "missing" }] },
    { id: "a/virtual", links }]) await assert.rejects(rpc.setPrototypeLinks!({ docId: store.active, ...input }));
  assert.equal(store.activity.length, before);
  await rpc.setPrototypeLinks!({ id: "hot", links, agent: "Nova" });
  await assert.rejects(rpc.exportHtml!({ prototype: true, agent: "Iris" }));
  assert.ok((await rpc.getPrototypeLinks!({ agent: "Iris" }) as { nodes: unknown[] }).nodes.length);
});
