import assert from "node:assert/strict";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { createBranchesRpc, defaultBranchesDir, handleBranchRequest } from "../../../src/server/api/branchesRpc.ts";
import { BranchStore } from "../../../src/server/branches/store.ts";
import { createDocLocks } from "../../../src/server/api/docLocks.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { BRANCH_ERRORS } from "../../../src/core/branches/types.ts";
import { cloneDocumentData } from "../../../src/core/model/clone.ts";
let dir = "";
let store: DocStore;
let branches: BranchStore;
let rpc: ReturnType<typeof createBranchesRpc>;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-branches-")); store = new DocStore(dir); await store.init();
  branches = new BranchStore({ dir: defaultBranchesDir(dir) }); await branches.init();
  rpc = createBranchesRpc({ store, branches, exclusive: createDocLocks() });
});
afterEach(async () => { await store.flush(); await rm(dir, { recursive: true, force: true }); });
async function setup() {
  const id = await store.create("Original");
  const d = cloneDocumentData(await store.get(id));
  d.pages[0]!.children = [{ id: "a", type: "rect", name: "A", x: 0, y: 0, width: 100, height: 100 }];
  await store.commit(id, d, { agent: "Tú", summary: "Setup", nodeIds: [] });
  const { branch } = await rpc.create({ id, name: "Alternative" });
  return { id, branch };
}
async function edit(id: string, x: number) {
  const d = cloneDocumentData(await store.get(id)); d.pages[0]!.children[0]!.x = x;
  await store.commit(id, d, { agent: "Tú", summary: "Edit", nodeIds: [] });
}
test("create, reopen private metadata, review, merge with durable backup and one undo", async () => {
  const { id, branch } = await setup();
  assert.equal((await store.get(id)).name, "Original");
  assert.equal((await store.get(branch.branchId)).name, "Alternative");
  const reopened = new BranchStore({ dir: defaultBranchesDir(dir) }); await reopened.init();
  assert.equal((await reopened.list())[0]!.branchId, branch.branchId);
  assert.equal((await rpc.list({ id: branch.branchId })).branches.length, 1);
  await edit(branch.branchId, 70);
  const { review } = await rpc.review({ id, branchId: branch.id });
  assert.ok(review.token); assert.equal(review.conflicts.length, 0);
  const result = await rpc.merge({ id, branchId: branch.id, reviewToken: review.token });
  assert.ok(result.backupId);
  assert.equal((await store.get(id)).pages[0]!.children[0]!.x, 70);
  assert.equal((await store.historyView(id)).versions.some((v) => v.id === result.backupId), true);
  assert.equal((await reopened.list())[0]!.merged, true);
  store.undo(id, "Tú");
  assert.equal((await store.get(id)).pages[0]!.children[0]!.x, 0);
  await assert.rejects(rpc.merge({ id, branchId: branch.id, reviewToken: review.token }), { message: BRANCH_ERRORS.stale });
});
test("changes in either head after review reject without merging", async () => {
  const { id, branch } = await setup(); await edit(branch.branchId, 20);
  const { review } = await rpc.review({ id, branchId: branch.id });
  await edit(id, 30);
  await assert.rejects(rpc.merge({ id, branchId: branch.id, reviewToken: review.token }), { message: BRANCH_ERRORS.stale });
  assert.equal((await store.get(id)).pages[0]!.children[0]!.x, 30);
  assert.equal((await store.historyView(id)).versions.length, 0);
  const conflicting = await rpc.review({ id, branchId: branch.id });
  assert.equal(conflicting.review.token, null); assert.ok(conflicting.review.conflicts.length);
});
test("branch change and restart invalidate review tokens", async () => {
  const { id, branch } = await setup(); await edit(branch.branchId, 20);
  const { review } = await rpc.review({ id, branchId: branch.id });
  await edit(branch.branchId, 40);
  await assert.rejects(rpc.merge({ id, branchId: branch.id, reviewToken: review.token }), { message: BRANCH_ERRORS.stale });
  const fresh = await rpc.review({ id, branchId: branch.id });
  const restarted = createBranchesRpc({ store, branches, exclusive: createDocLocks() });
  await assert.rejects(restarted.merge({ id, branchId: branch.id, reviewToken: fresh.review.token }), { message: BRANCH_ERRORS.stale });
});
test("unrelated document cannot review a private branch; hostile ids and fields stay inert", async () => {
  const { id, branch } = await setup();
  const other = await store.create("Other");
  await assert.rejects(rpc.review({ id: other, branchId: branch.id }), { message: BRANCH_ERRORS.missing });
  assert.equal((await handleBranchRequest(rpc, { action: "merge", id, branchId: "../../etc/passwd", reviewToken: "x" })).ok, false);
  assert.equal((await rpc.list({ id: other })).branches.length, 0);
});
test("private directory refuses symlink", async () => {
  const target = join(dir, "link"); await symlink(defaultBranchesDir(dir), target);
  await assert.rejects(new BranchStore({ dir: target }).init());
});
test("merge waits for shared document lock then rejects a stale head", async () => {
  const locks = createDocLocks(); rpc = createBranchesRpc({ store, branches, exclusive: locks });
  const { id, branch } = await setup(); await edit(branch.branchId, 20);
  const { review } = await rpc.review({ id, branchId: branch.id });
  let release!: () => void;
  let entered!: () => void;
  const ready = new Promise<void>((r) => { entered = r; });
  const held = locks(id, async () => { entered(); await new Promise<void>((r) => { release = r; }); await edit(id, 50); });
  await ready;
  const merging = rpc.merge({ id, branchId: branch.id, reviewToken: review.token });
  release(); await held;
  await assert.rejects(merging, { message: BRANCH_ERRORS.stale });
  assert.equal((await store.get(id)).pages[0]!.children[0]!.x, 50);
});
test("busy and failed durable backup cannot mutate original", async () => {
  const { id, branch } = await setup(); await edit(branch.branchId, 20);
  let busy = true;
  rpc = createBranchesRpc({ store, branches, exclusive: createDocLocks(), inUse: () => busy ? "busy" : null });
  const { review } = await rpc.review({ id, branchId: branch.id });
  await assert.rejects(rpc.merge({ id, branchId: branch.id, reviewToken: review.token }), { message: BRANCH_ERRORS.busy });
  busy = false;
  const original = store.createVersion.bind(store);
  store.createVersion = async () => { throw new Error("disk unavailable"); };
  try { await assert.rejects(rpc.merge({ id, branchId: branch.id, reviewToken: review.token }), /disk unavailable/); }
  finally { store.createVersion = original; }
  assert.equal((await store.get(id)).pages[0]!.children[0]!.x, 0);
  assert.equal((await branches.get(branch.id))!.merged, false);
});
