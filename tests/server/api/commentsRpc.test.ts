import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCommentsRpc } from "../../../src/server/api/commentsRpc.ts";
import { createDocLocks } from "../../../src/server/api/docLocks.ts";
import { createGuards } from "../../../src/server/api/guards.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";

test("comments reject stale replies and resolution after undo and a different reply at the same numeric revision", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-comments-aba-"));
  const store = new DocStore(dir); await store.init(); await store.activate(await store.create("ABA", "blank"));
  const rpc = createCommentsRpc({ store, docId: () => store.active, exclusive: createDocLocks() });
  try {
    const doc = await store.get();
    const created = await rpc.createComment({ anchor: { kind: "point", pageId: doc.pages[0]!.id, x: 0, y: 0 }, body: "Review this" });
    const first = created.comment as typeof created.comment & { version?: string };
    const a = await rpc.replyComment({ id: first.id, expectedRevision: first.revision, expectedVersion: first.version, body: "First branch" });
    const stale = a.comment as typeof a.comment & { version?: string };
    await store.undo(store.active, "Tú");
    const b = await rpc.replyComment({ id: first.id, expectedRevision: first.revision, expectedVersion: first.version, body: "Different branch" });
    assert.equal(b.comment.revision, stale.revision);
    await assert.rejects(rpc.setCommentResolved({ id: first.id, expectedRevision: stale.revision, expectedVersion: stale.version, resolved: true }), /cambió/);
    await assert.rejects(rpc.replyComment({ id: first.id, expectedRevision: stale.revision, expectedVersion: stale.version, body: "Stale draft" }), /cambió/);
  } finally { await store.flush(); await rm(dir, { recursive: true, force: true }); }
});

test("comments RPC: signed authors, concurrency, scoped reads and writes, persistence, undo and redo", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-comments-"));
  const store = new DocStore(dir); await store.init(); await store.activate(await store.create("Comments", "blank"));
  try {
    const start = await store.get(store.active);
    await store.commit(store.active, applyOps(start, [{ op: "insert", node: { id: "zone", type: "frame", children: [{ id: "inside", type: "text", text: "Inside" }] } }, { op: "insert", node: { id: "outside", type: "text", text: "Outside" } }]).doc, { agent: "Tú", summary: "Seed", nodeIds: ["zone", "outside"] });
    const rpc = createCommentsRpc({ store, docId: params => typeof params.docId === "string" ? params.docId : store.active, exclusive: createDocLocks(), guards: createGuards(store, { readOnlyOf: name => name === "Critic", zoneOf: name => name === "Group" ? { zoneId: "zone", name: "Zone" } : null, groupDocOf: name => name === "Group" ? store.active : null }) });
    await assert.rejects(rpc.createComment({ agent: "Critic" }), /solo lectura|Crítico/);
    const created = await rpc.createComment({ anchor: { kind: "node", nodeId: "outside" }, body: "Please enlarge", author: "Forged", agent: "Nova" });
    assert.equal(created.comment.messages[0]?.author, "Nova");
    const id = created.comment.id;
    const concurrent = await Promise.allSettled([rpc.replyComment({ id, expectedRevision: 1, expectedVersion: created.comment.version, body: "One", agent: "A" }), rpc.replyComment({ id, expectedRevision: 1, expectedVersion: created.comment.version, body: "Two", agent: "B" })]);
    assert.equal(concurrent.filter(result => result.status === "fulfilled").length, 1);
    assert.equal((await rpc.listComments({})).comments[0]?.messages.length, 2);
    const currentVersion = (await rpc.listComments({})).comments[0]!.version;
    await assert.rejects(rpc.replyComment({ id, expectedRevision: 2, expectedVersion: currentVersion, body: "Outside", agent: "Group" }), /fuera/);
    assert.equal((await rpc.listComments({ agent: "Group" })).total, 0);
    await assert.rejects(rpc.createComment({ anchor: { kind: "point", pageId: start.pages[0]!.id, x: 20, y: 20 }, body: "Point", agent: "Group" }), /fuera/);
    const inside = await rpc.createComment({ anchor: { kind: "node", nodeId: "inside" }, body: "Inside", agent: "Group" });
    assert.equal((await rpc.listComments({ agent: "Group" })).comments[0]?.id, inside.comment.id);
    await assert.rejects(rpc.setCommentResolved({ id, expectedRevision: 2, resolved: true, agent: "Critic" }), /solo lectura|Crítico/);
    await rpc.setCommentResolved({ id, expectedRevision: 2, expectedVersion: currentVersion, resolved: true, agent: "Nova" });
    assert.equal((await rpc.listComments({ resolved: true })).total, 1);
    await store.undo(store.active, "Tú");
    assert.equal((await rpc.listComments({ resolved: true })).total, 0);
    await store.redo(store.active, "Tú");
    assert.equal((await rpc.listComments({ resolved: true })).total, 1);
    await store.flush();
    const reopened = new DocStore(dir); await reopened.init();
    assert.deepEqual((await reopened.get(store.active)).comments, (await store.get(store.active)).comments);
    await reopened.flush();
  } finally { await store.flush(); await rm(dir, { recursive: true, force: true }); }
});
