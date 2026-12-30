import { RECEIPT_ISSUE_LABELS, type ImportReceipt } from "../../../core/model/importReceipt.ts";
import { receiptRootOf, receiptTargets, type ReceiptTargetState } from "../../../core/model/importReceiptTree.ts";
import type { JavDocument, Paint } from "../../../core/model/types.ts";
import type { Op } from "../../../core/operations/ops.ts";
import { WEB_DEVICES } from "../../../core/web/devices.ts";
import { imageCount, imageError, imageMime, IMAGE_ERRORS, replacePaint } from "../inspector/paintModel.ts";

/** Textos del recibo (U10). Todo sale de cifras y códigos: nada de la página. */
export const RECEIPT_COPY = {
  title: "Recibo de importación",
  gone: "La capa ya no está en este frame.",
  stale: "El documento cambió: la capa ya no forma parte de este recibo.",
  offline: "Sin conexión con el servidor Jav: no se ha cambiado nada.",
  note: "Datos del momento de importar. Jav no vuelve a consultar el origen.",
  unreadable: "No se pudo leer el archivo. Elige otro y vuelve a intentarlo.",
  done: "Imagen reemplazada. ⌘Z la deshace.",
} as const;

const fmt = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

export function receiptHeadline(r: ImportReceipt): string {
  const scope = r.scope === "element" ? "Elemento" : "Página entera";
  return `${scope} · ${WEB_DEVICES[r.device].label} ${fmt(r.width)} px`;
}

export function receiptCounts(r: ImportReceipt): string {
  const c = r.counts;
  const n = (v: number, one: string, many: string) => `${fmt(v)} ${v === 1 ? one : many}`;
  return `${n(c.nodes, "capa", "capas")} · ${n(c.texts, "texto", "textos")} · ${n(c.images, "imagen", "imágenes")} · ${fmt(c.svgs)} SVG`;
}

export const receiptIssues = (r: ImportReceipt): string[] => r.issues.map((i) => RECEIPT_ISSUE_LABELS[i.code](i.count));

/** Recursos ausentes sin capa enlazada (fondos, o por encima del tope de enlaces). */
export const unlinkedMissing = (r: ImportReceipt): number => Math.max(0, r.missing.total - r.missing.ids.length);

export const TARGET_STATE_LABELS: Record<ReceiptTargetState["state"], string> = { missing: "Falta", replaced: "Con imagen", gone: "Eliminada" };

export interface ReceiptScope {
  docId: string;
  rootId: string;
}

/**
 * Comprueba que la capa sigue siendo del recibo en el documento vigente: mismo documento, frame con recibo que la
 * enlaza y la capa dentro de ese frame. Devuelve la página o el motivo.
 */
export function locateTarget(doc: JavDocument | null, docId: string | null, scope: ReceiptScope, targetId: string): { page: string } | { error: string } {
  if (!doc || docId !== scope.docId) return { error: RECEIPT_COPY.stale };
  const owner = receiptRootOf(doc, targetId);
  if (!owner || owner.root.id !== scope.rootId) return { error: RECEIPT_COPY.gone };
  const state = receiptTargets(owner.root).find((t) => t.id === targetId);
  if (!state || state.state === "gone") return { error: RECEIPT_COPY.gone };
  return { page: owner.page };
}

/**
 * Lote de «Reemplazar imagen»: la misma escritura que el relleno de imagen del inspector (la capa superior pasa a la
 * imagen elegida, ajuste «cubrir»). Solo toca `fill` de esa capa; un ⌘Z la devuelve.
 */
export function planReplace(doc: JavDocument | null, docId: string | null, scope: ReceiptScope, targetId: string, bytes: Uint8Array): { page: string; ops: Op[] } | { error: string } {
  const where = locateTarget(doc, docId, scope, targetId);
  if ("error" in where) return where;
  const owner = receiptRootOf(doc!, targetId)!;
  const node = receiptTargets(owner.root).find((t) => t.id === targetId)!.node!;
  const problem = imageError({ bytes }, imageCount(node.fill, 0));
  const mime = imageMime(bytes);
  if (problem || !mime) return { error: problem ?? IMAGE_ERRORS.notImage };
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const paint: Paint = { type: "image", src: `data:${mime};base64,${btoa(binary)}`, fit: "cover" };
  const fill = replacePaint(node.fill, 0, paint) ?? paint;
  return { page: where.page, ops: [{ op: "update", id: targetId, props: { fill } }] };
}

/**
 * Reemplazo completo: leer el archivo, revalidar con el documento de ese momento y mandar el lote confirmado. Todo
 * fallo (lectura, archivo no válido, documento cambiado, servidor) vuelve como texto en español; nunca lanza.
 */
export async function performReplace(
  job: { scope: ReceiptScope; target: string },
  read: () => Promise<ArrayBuffer>,
  current: () => { doc: JavDocument | null; docId: string | null },
  send: (input: { docId: string; page: string; ops: Op[]; intent: string }) => Promise<unknown>,
): Promise<{ ok: true } | { error: string }> {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await read());
  } catch {
    return { error: RECEIPT_COPY.unreadable };
  }
  const { doc, docId } = current();
  const plan = planReplace(doc, docId, job.scope, job.target, bytes);
  if ("error" in plan) return plan;
  try {
    await send({ docId: job.scope.docId, page: plan.page, ops: plan.ops, intent: "Reemplazar imagen del recibo" });
    return { ok: true };
  } catch (e) {
    return { error: e instanceof Error && e.message ? e.message : RECEIPT_COPY.offline };
  }
}
