import { createHash } from "node:crypto";
import type { WebSocket } from "ws";
import { z } from "zod";
import { refOf } from "../../core/editorProtocol.ts";
import { isAcceptable, type ContextSummary, type HandoffStatus } from "../../core/handoff/receipts.ts";
import { isDocumentId } from "../../core/model/documentName.ts";
import { locate } from "../../core/model/tree.ts";
import { REQUIREMENT_ID, requirementsKey } from "../../core/model/devRequirements.ts";
import type { JavDocument, JavNode } from "../../core/model/types.ts";
import type { ReceiptStore } from "../handoff/receiptStore.ts";
import type { Exclusive } from "../api/docLocks.ts";

/**
 * U3 · recorrido de entrega en el editor: proyección del estado y aceptación humana. Solo por el WS del editor
 * (nunca RPC, MCP ni ops): la aceptación exige documento activo, frame, revisión vigente y el recibo esperado.
 */
export interface HandoffMessageDeps {
  store: { active: string; headRevision(id: string): string; get(id: string): Promise<JavDocument> };
  receipts: ReceiptStore;
  contexts?: (docId: string, frameId: string) => ContextSummary[];
  /** Aviso sin contenido a todos los editores. */
  changed: (docId: string) => void;
  /** Candado compartido del documento (el mismo de los commits): la aceptación se valida y escribe dentro. */
  exclusive: Exclusive;
  /** Documento que muestra la ventana de este socket (presencia del editor). */
  viewDocOf: (ws: WebSocket) => string | undefined;
}

const frameId = z.string().regex(/^[^\p{Cc}\p{Cf}/]{1,256}$/u);
const docId = z.string().refine(isDocumentId);
const Status = z.object({ type: z.literal("handoff:status"), docId, frameId });
const Accept = z.object({
  type: z.literal("handoff:accept"), docId, frameId, revision: z.string().max(64), receiptId: z.uuid(),
});
/** U11 · la persona marca un requisito como comprobado en esta revisión y con esta lista exacta. */
const Check = z.object({
  type: z.literal("handoff:requirement"), docId, frameId, revision: z.string().max(64),
  requirementsKey: z.string().regex(/^[a-f0-9]{64}$/), requirementId: z.string().regex(REQUIREMENT_ID),
  /** `withdraw`: la persona retira su comprobación vigente (corrección de un error), con las mismas garantías. */
  action: z.enum(["check", "withdraw"]).default("check"),
});
const keyOf = (node: JavNode | undefined) =>
  node?.devRequirements?.length ? createHash("sha256").update(requirementsKey(node)).digest("hex") : null;

export function createHandoffMessages({ store, receipts, contexts, changed, exclusive, viewDocOf }: HandoffMessageDeps) {
  async function status(doc: string, frame: string): Promise<HandoffStatus> {
    const revision = store.headRevision(doc);
    const node = locate(await store.get(doc), frame)?.node;
    const key = keyOf(node);
    const list = (await receipts.list(doc)).filter((r) => r.frameId === frame);
    const checks = (await receipts.checks(doc)).filter((c) => c.frameId === frame);
    return {
      docId: doc, frameId: frame, revision,
      contexts: contexts?.(doc, frame) ?? [],
      receipts: list.map((r) => ({ ...r, current: r.revision === revision })),
      requirementsKey: key,
      checks: checks.map((c) => ({ ...c, current: c.revision === revision && c.requirementsKey === key })),
    };
  }

  /** Ventana, documento activo y frame; se repite dentro del candado justo antes de escribir. */
  async function target(ws: WebSocket, doc: string, frame: string) {
    if (doc !== store.active || viewDocOf(ws) !== doc) throw Error("Abre el documento de la entrega en esta ventana para continuar.");
    const node = locate(await store.get(doc), frame)?.node;
    if (doc !== store.active || viewDocOf(ws) !== doc) throw Error("Abre el documento de la entrega en esta ventana para continuar.");
    if (!node || node.type !== "frame") throw Error("El frame ya no existe en este documento.");
    return node;
  }

  async function run(ws: WebSocket, msg: Record<string, unknown>) {
    if (msg.type === "handoff:requirement") return checkRequirement(ws, msg);
    const accept = msg.type === "handoff:accept";
    const parsed = (accept ? Accept : Status).safeParse(msg);
    if (!parsed.success) throw Error("Solicitud de entrega no válida.");
    const { docId: doc, frameId: frame } = parsed.data;
    if (!accept) {
      await target(ws, doc, frame);
      return status(doc, frame);
    }
    const { revision, receiptId } = parsed.data as z.infer<typeof Accept>;
    // Todo dentro del candado del documento: ningún commit puede intercalarse entre comprobar y aceptar.
    await exclusive(doc, async () => {
      await target(ws, doc, frame);
      await receipts.accept(doc, receiptId, (receipt) => {
        const head = store.headRevision(doc);
        if (doc !== store.active || viewDocOf(ws) !== doc) throw Error("Abre el documento de la entrega en esta ventana para continuar.");
        if (revision !== head || receipt.revision !== head)
          throw Error("El diseño cambió después de la comparación. Repite la comparación antes de aceptar.");
        if (receipt.frameId !== frame) throw Error("El recibo pertenece a otro frame.");
        if (!isAcceptable(receipt.status)) throw Error("Esta comparación no acredita la pantalla. Repite la comparación.");
      });
    });
    changed(doc);
    return status(doc, frame);
  }

  async function checkRequirement(ws: WebSocket, msg: Record<string, unknown>) {
    const parsed = Check.safeParse(msg);
    if (!parsed.success) throw Error("Solicitud de entrega no válida.");
    const { docId: doc, frameId: frame, revision, requirementsKey: expected, requirementId, action } = parsed.data;
    await exclusive(doc, async () => {
      const node = await target(ws, doc, frame);
      const stale = () => {
        if (revision !== store.headRevision(doc) || keyOf(node) !== expected)
          throw Error("Los requisitos o el diseño cambiaron. Revisa la lista actual antes de comprobar.");
        if (!node.devRequirements?.some((r) => r.id === requirementId)) throw Error("El requisito ya no existe en este frame.");
      };
      stale();
      const write = action === "withdraw" ? receipts.withdrawRequirement : receipts.checkRequirement;
      await write({ docId: doc, frameId: frame, revision, requirementsKey: expected, requirementId }, () => {
        if (doc !== store.active || viewDocOf(ws) !== doc) throw Error("Abre el documento de la entrega en esta ventana para continuar.");
        stale();
      });
    });
    changed(doc);
    return status(doc, frame);
  }

  return async function handle(ws: WebSocket, msg: Record<string, unknown>) {
    const ref = refOf(msg.ref);
    let body: Record<string, unknown>;
    try {
      body = { ok: true, result: await run(ws, msg) };
    } catch (error) {
      body = { ok: false, error: error instanceof Error ? error.message.slice(0, 240) : "No se pudo consultar la entrega." };
    }
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: "handoff:result", ref, ...body }));
  };
}

export type HandoffMessageHandler = ReturnType<typeof createHandoffMessages>;
