import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { createAuditRpc } from "../../../src/server/api/auditRpc.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

test("audit RPC: reads persisted design for a critic, scopes and rejects bad input without mutations", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-audit-"));
  const store = new DocStore(dir);
  await store.init();
  const id = await store.create("Auditoría", "blank");
  await store.activate(id);
  try {
    const doc = await store.get(id);
    const designed = applyOps(doc, [{ op: "insert", node: { id: "screen", type: "frame", fill: "#ffffff", width: 400, height: 300, children: [
      { id: "label", type: "text", text: "Texto bajo contraste", color: "#eeeeee", fontSize: 16 },
    ] } }]);
    await store.commit(id, designed.doc, { agent: "Designer", summary: "Fixture", nodeIds: designed.changed });
    const before = await store.getVersioned(id);
    const events = store.activity.length;
    const rpc = createAuditRpc({ store, docId: (params) => typeof params.docId === "string" ? params.docId : store.active });
    const report = await rpc.auditDesign({ docId: id, agent: "Critic", ids: ["label"] });
    assert.equal(report.summary.nodes, 1);
    // La revisión es la que el servidor analizó, leída en el mismo instante que el documento.
    assert.equal(report.revision, before.revision);
    assert.equal(report.summary.contrastChecked, 1);
    assert.ok(report.findings.some((f) => f.kind === "contrast" && f.nodeIds[0] === "label"));
    for (const params of [{ ids: [] }, { ids: [1] }, { page: 4 }, { ids: Array(501).fill("label") }, { ids: ["missing"] }, { page: "missing" }]) {
      await assert.rejects(rpc.auditDesign(params));
    }
    const after = await store.getVersioned(id);
    assert.deepEqual(after, before);
    assert.equal(store.activity.length, events);
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});
