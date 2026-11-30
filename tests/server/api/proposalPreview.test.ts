import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { createRpc } from "../../../src/server/api/rpc.ts";
import { proposalHash, PROPOSAL_PREVIEW_ABORT, type ProposalIdentity, type ProposalRenderer } from "../../../src/server/api/proposalPreview.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";

const ops = [{ op: "update", id: "text", props: { text: "Propuesta", color: "#ffffff" } }];
const image = { data: "cGl4ZWxz", width: 320, height: 240, limitations: ["Prueba con renderer simulado"] };
async function fixture(render?: ProposalRenderer) {
  const dir = await mkdtemp(join(tmpdir(), "jav-preview-test-"));
  const store = new DocStore(dir); await store.init(); await store.activate(await store.create("Preview", "blank"));
  const source = await store.getVersioned(store.active);
  const identity: ProposalIdentity = { key: "team/generation/task/thread", target: { docId: store.active, pageId: source.doc.pages[0]!.id, frameId: "root" }, scope: { roots: ["root"], components: [], variables: ["ink"], themes: false }, signal: new AbortController().signal };
  let rendered: JavDocument | undefined;
  let valid = true;
  const rpc = createRpc(store, { connected: () => false, request: async () => { throw new Error("No debe tocar el editor"); } }, new AttachmentStore(dir), {
    readOnlyOf: agent => agent === "worker" || agent === "critic",
    groupDocOf: agent => agent === "worker" ? identity.target.docId : null,
    zoneOf: agent => agent === "zone" ? { zoneId: "text", name: "Texto" } : null,
    proposalIdentityOf: agent => { if (!valid || !["worker", "zone"].includes(agent)) throw new Error("No es trabajador vigente"); return identity; },
    proposalRenderer: render ?? (async doc => { rendered = doc; return image; }),
  });
  await rpc.batch({ ops: [{ op: "insert", node: { id: "root", type: "frame", width: 320, height: 240, fill: "#ffffff", children: [{ id: "text", type: "text", text: "Antes", fontSize: 16, color: "#000000" }] } }, { op: "insert", node: { id: "other", type: "frame", x: 400, width: 30, height: 30 } }] });
  return { store, rpc, identity, get rendered() { return rendered; }, revoke: () => { valid = false; }, close: async () => { await store.flush(); await rm(dir, { recursive: true, force: true }); } };
}

test("propuesta real validada en copia: revisión, historial, documento activo, selección y cámara intactos", async () => {
  const f = await fixture();
  try {
    const before = await f.store.getVersioned(f.store.active);
    const activity = structuredClone(f.store.activity), selection = [...f.store.selection], active = f.store.active;
    const result = await f.rpc.previewDesign({ ops, agent: "worker" }) as { applied: boolean; preview: boolean; source: { hash: string; revision: number }; proposalHash: string; audit: { summary: { errors: number } } };
    assert.equal(result.applied, false); assert.equal(result.preview, true);
    assert.equal(result.source.hash, proposalHash(before.doc)); assert.equal(result.source.revision, before.revision);
    assert.equal(result.proposalHash, proposalHash({ ops })); assert.ok(result.audit.summary.errors > 0);
    assert.equal(f.rendered!.pages[0]!.children[0]!.children![0]!.text, "Propuesta");
    assert.deepEqual(await f.store.getVersioned(f.store.active), before); assert.deepEqual(f.store.activity, activity);
    assert.equal(f.store.active, active); assert.deepEqual(f.store.selection, selection);
    await assert.rejects(f.rpc.batch({ agent: "worker", ops }), /solo puede mirar/);
    assert.ok(f.store.undo(f.store.active, "Tú"));
    assert.equal((await f.store.get()).pages[0]!.children.length, 0, "el siguiente undo es el lote inicial, nunca la propuesta");
  } finally { await f.close(); }
});

test("fallo atómico y propiedad de nodos, variables, temas, zonas y documento", async () => {
  const f = await fixture();
  try {
    const before = await f.store.getVersioned(f.store.active);
    for (const args of [
      { ops: [...ops, { op: "update", id: "missing", props: { text: "fallo" } }] },
      { ops: [{ op: "update", id: "other", props: { width: 50 } }] },
      { ops: [], variables: { forbidden: { type: "color", value: "#ffffff" } } },
      { ops: Array.from({ length: 501 }, () => ops[0]) },
      { ops: [], themes: { color: { name: "Color", modes: [{ id: "light", name: "Claro" }] } } },
      { ops, id: "other" },
      { ops, docId: "other-doc" }, { ops, page: "other-page" },
      { ops: [{ op: "update", id: "root", props: { width: 400 } }], agent: "zone" },
      { ops, agent: "critic" }, { ops, agent: "external" },
      { ops: [{ op: "update", id: "root", props: { fill: { type: "image", src: "https://evil.example/a.png" } } }] },
      { ops: [], variables: { ink: { type: "string", value: "ok", values: { dark: "https://evil.example/a.png" } } } },
    ]) await assert.rejects(f.rpc.previewDesign({ agent: "worker", ...args }));
    assert.equal(f.rendered, undefined); assert.deepEqual(await f.store.getVersioned(f.store.active), before);
    await f.rpc.previewDesign({ agent: "worker", ops: [], variables: { ink: { type: "color", value: "#ff0000" } } });
    assert.deepEqual(await f.store.getVersioned(f.store.active), before);
  } finally { await f.close(); }
});

test("cupos, cancelación y revocación de identidad liberan la previsualización sin persistir", async () => {
  let release!: () => void, entered!: () => void;
  const ready = new Promise<void>(resolve => { entered = resolve; });
  const f = await fixture(async (_doc, _id, signal) => {
    entered(); await new Promise<void>((resolve, reject) => { release = resolve; signal.addEventListener("abort", () => reject(signal.reason), { once: true }); }); return image;
  });
  try {
    const before = await f.store.getVersioned(f.store.active);
    const controller = new AbortController();
    const running = f.rpc.previewDesign({ agent: "worker", ops, [PROPOSAL_PREVIEW_ABORT]: controller.signal });
    await ready;
    await assert.rejects(f.rpc.previewDesign({ agent: "worker", ops }), /en curso/);
    controller.abort(new Error("desconectado")); await assert.rejects(running, /desconectado/);
    const next = f.rpc.previewDesign({ agent: "worker", ops });
    // Espera a que prepare alcance el adaptador, sin abrir navegador.
    await new Promise(resolve => setTimeout(resolve, 20)); f.revoke(); release();
    await assert.rejects(next, /vigente/); assert.deepEqual(await f.store.getVersioned(f.store.active), before);
  } finally { await f.close(); }
});
