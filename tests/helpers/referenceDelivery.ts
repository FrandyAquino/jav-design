import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatThread } from "../../src/core/agents/chat.ts";
import type { JavNode } from "../../src/core/model/types.ts";
import { DeliveryRecorder, deliverySnapshot } from "../../src/server/agents/deliveryVerification.ts";
import { withDeliveryEvidence } from "../../src/server/api/deliveryEvidenceRpc.ts";
import { createRpc, type RpcOptions } from "../../src/server/api/rpc.ts";
import { renderReferenceFrame } from "../../src/server/export/referenceRenderer.ts";
import { AttachmentStore } from "../../src/server/storage/attachments.ts";
import { COMMITTED_EVENT, DocStore, type CommittedEvent } from "../../src/server/storage/documents.ts";

export const designer = "Nova · Diseñador";
export const reader = "Nova · Lector";
export const priorRoot = "pantalla-previa";
export const requestedRoot = "ajustes-pedidos";
type Renderer = typeof renderReferenceFrame;

const screen = (id: string): JavNode => ({
  id, type: "frame", name: "Ajustes", width: 640, height: 300,
  layout: "vertical", padding: 32, fill: "$jav.paper",
  children: [{ id: `${id}-titulo`, type: "text", name: "Título", text: "Ajustes del equipo", fontSize: "$jav.text.size.h3", color: "$jav.ink" }],
});

export async function referenceDeliveryFixture({ withPrior = true, render, read = render }: { withPrior?: boolean; render: Renderer; read?: Renderer }) {
  const dir = await mkdtemp(join(tmpdir(), "jav-reference-"));
  const store = new DocStore(dir);
  const close = async () => { try { await store.flush(); } finally { await rm(dir, { recursive: true, force: true }); } };
  try {
    await store.init();
    const docId = await store.create("Entrega de ajustes", "blank");
    await store.activate(docId);
    const stats = { commits: 0, referenceRenders: 0, screenshotRenders: 0, audits: 0 };
    const attachments = new AttachmentStore(dir);
    const options: RpcOptions = {
      readOnlyOf: agent => agent === reader,
      referenceRenderer: async (doc, id, signal) => {
        const image = await read(doc, id, signal);
        if (!("precomputed" in image && image.precomputed)) stats.referenceRenders++;
        return image;
      },
    };
    const raw = createRpc(store, {
      connected: () => true,
      request: async (_type, payload) => {
        const id = String(payload.id);
        stats.screenshotRenders++;
        const shot = await render(await store.get(docId), id, AbortSignal.timeout(12_000));
        return { ...shot, documentHash: payload.documentHash, revision: payload.revision };
      },
    }, attachments, options);
    if (withPrior) {
      await raw.batch({ ops: [{ op: "insert", node: screen(priorRoot) }] });
      store.selection = [priorRoot];
    }
    await store.flush();
    const thread: ChatThread = { id: "referencia-58", provider: "codex", model: "", title: "", status: "running", sessions: {}, items: [], createdAt: "", updatedAt: "" };
    const recorder = new DeliveryRecorder();
    recorder.begin(thread, { enabled: true, exempt: false, chain: false, critic: false });
    let before = deliverySnapshot(docId, await store.get(docId), store.headRevision(docId));
    store.on(COMMITTED_EVENT, (event: CommittedEvent) => {
      stats.commits++;
      const after = deliverySnapshot(docId, event.next, store.headRevision(docId));
      recorder.mutation([thread], event.agent === designer ? thread : undefined, { agent: event.agent, before, after });
      before = after;
    });
    const rpc = withDeliveryEvidence(raw, {
      store, contextOf: () => ({ docId, pageId: store.activePage(docId), selection: store.selection }), observe: event => {
        if (event.kind === "audit") stats.audits++;
        recorder.read(thread, event);
      },
    });
    const edit = () => rpc.batch({ agent: designer, ops: [{ op: "insert", node: { ...screen(requestedRoot), x: 20_000 } }] });
    const certify = async (ids: string[]) => {
      for (const id of ids) {
        await rpc.screenshot({ id, agent: designer });
        await rpc.auditDesign({ ids: [id], agent: designer });
      }
      return thread.deliveryVerification!;
    };
    return { store, docId, attachments, dir, rpc, thread, stats, edit, certify, close };
  } catch (error) {
    await close();
    throw error;
  }
}
