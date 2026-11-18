import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { codeLayerExpected } from "../../../src/core/model/codeLayer.ts";
import { locate } from "../../../src/core/model/tree.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

test("stored code stays inert through atomic edit, undo/redo and disk reopen", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-code-model-")), store = new DocStore(dir);
  try {
    await store.init();
    const id = await store.create("Inert code", "blank");
    const code = { kind: "generator" as const, source: "throw new Error('never execute on model access'); export default () => []", props: { size: 2 } };
    let doc = (await store.get(id));
    const initial = applyOps(doc, [{ op: "insert", node: { id: "root", type: "frame", width: 320, height: 200, children: [{ id: "previous", type: "rect" }] } }]);
    await store.commit(id, initial.doc, { agent: "Tú", summary: "Create frame", nodeIds: initial.changed });
    doc = await store.get(id);
    const saved = applyOps(doc, [{ op: "update", id: "root", expectedCodeLayer: "null", props: { code } }]);
    await store.commit(id, saved.doc, { agent: "Tú", summary: "Configure code", nodeIds: saved.changed });
    assert.deepEqual(locate(await store.get(id), "root")!.node.code, code);
    assert.ok(store.undo(id, "Tú"));
    assert.equal(locate(await store.get(id), "root")!.node.code, undefined);
    assert.ok(store.redo(id, "Tú"));
    assert.deepEqual(locate(await store.get(id), "root")!.node.code, code);
    const unchanged = JSON.stringify((await store.get(id)).pages), expected = codeLayerExpected(locate(doc, "root")!.node);
    assert.throws(() => applyOps(saved.doc, [{ op: "delete", id: "previous" }, { op: "update", id: "root", expectedCodeLayer: expected, props: { code: null } }]), /cambi/);
    assert.equal(JSON.stringify((await store.get(id)).pages), unchanged);
    await store.flush();
    const reopened = new DocStore(dir);
    await reopened.init();
    try {
      assert.deepEqual((await reopened.get(id)).pages, (await store.get(id)).pages);
      assert.deepEqual(locate(await reopened.get(id), "root")!.node.code, code);
    } finally { await reopened.flush(); }
  } finally { await store.flush(); await rm(dir, { recursive: true, force: true }); }
});
