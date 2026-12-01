import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { withDeliveryEvidence } from "../../../src/server/api/deliveryEvidenceRpc.ts";
import type { DeliveryRead } from "../../../src/server/agents/deliveryVerification.ts";

test("evidencia RPC usa raíces exactas, alcance real y revisión antes/después", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-delivery-rpc-"));
  const store = new DocStore(dir);
  await store.init();
  await store.activate(await store.create("Entrega", "blank"));
  let duringCapture: (() => Promise<void>) | undefined;
  let failCapture = false;
  let attest = true;
  const bridge: EditorBridge = { connected: () => true, request: async (_type, payload) => {
    await duringCapture?.();
    if (failCapture) throw new Error("Captura fallida");
    return { data: "fixture", width: 100, height: 100, ...(attest ? { documentHash: payload.documentHash, revision: payload.revision } : {}) };
  } };
  const raw = createRpc(store, bridge, new AttachmentStore(dir));
  const reads: DeliveryRead[] = [];
  const wrapped = withDeliveryEvidence(raw, { store, contextOf: () => ({ docId: store.active }), observe: event => reads.push(event) });
  try {
    await raw.batch({ ops: [
      { op: "insert", node: { type: "frame", id: "a", width: 100, height: 100, children: [{ type: "rect", id: "child", width: 10, height: 10 }] } },
      { op: "insert", node: { type: "frame", id: "b", width: 100, height: 100 } },
    ] });
    await wrapped.screenshot({ agent: "Nova", id: "child" });
    assert.deepEqual(reads.at(-1)?.rootIds, []);
    await wrapped.screenshot({ agent: "Nova", id: "a" });
    assert.deepEqual(reads.at(-1)?.rootIds, ["a"]);
    assert.equal(reads.at(-1)?.ok, true);
    assert.equal(reads.at(-1)?.before.revision, reads.at(-1)?.after.revision);
    attest = false;
    await wrapped.screenshot({ agent: "Nova", id: "a" });
    assert.equal(reads.at(-1)?.ok, false, "un renderer sin recibo de revisión no acredita la entrega");
    attest = true;
    await wrapped.screenshot({ agent: "Nova" });
    assert.deepEqual(reads.at(-1)?.rootIds, ["a", "b"]);
    await wrapped.auditDesign({ agent: "Nova", ids: ["a"] });
    assert.deepEqual(reads.at(-1)?.rootIds, ["a"]);
    assert.equal(reads.at(-1)?.objectiveDefects, 0);
    assert.equal(reads.at(-1)?.truncated, false);
    duringCapture = async () => { await raw.batch({ ops: [{ op: "update", id: "a", props: { width: 120 } }] }); };
    await wrapped.screenshot({ agent: "Nova", id: "a" });
    assert.notEqual(reads.at(-1)?.before.revision, reads.at(-1)?.after.revision);
    assert.notEqual(reads.at(-1)?.before.roots.a, reads.at(-1)?.after.roots.a);
    duringCapture = undefined;
    failCapture = true;
    await assert.rejects(wrapped.screenshot({ agent: "Nova", id: "a" }), /Captura fallida/);
    assert.equal(reads.at(-1)?.ok, false);
    assert.deepEqual(reads.at(-1)?.rootIds, ["a"]);
    const count = reads.length;
    await wrapped.getNodes({ ids: ["a"] });
    assert.equal(reads.length, count);
  } finally { await store.flush(); await rm(dir, { recursive: true, force: true }); }
});
