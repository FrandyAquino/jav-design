import {
  SHARE_ERRORS,
  SHARE_LIMITS,
  SHARE_ROUTE_PREFIX,
  ShareError,
  shareFileName,
  type ShareInfo,
  type ShareListView,
} from "../../core/export/share.ts";
import { cloneDocumentData } from "../../core/model/clone.ts";
import { isDocumentId } from "../../core/model/documentName.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { materializeShare, materializeShareFrames, type ShareFonts } from "../share/snapshot.ts";
import type { ShareRecord, ShareStore } from "../share/store.ts";
import type { DocStore } from "../storage/documents.ts";
import type { Exclusive } from "./docLocks.ts";

/**
 * Sprint 7 · snapshots compartidos desde el editor: crear, listar y revocar. **Solo** por el WebSocket del editor
 * (Host/Origin exactos, firmado «Tú»), como `documentRpc` y `versionsRpc`: nunca en `POST /api/rpc` ni en el MCP.
 * Crear clona el documento **dentro** del candado del documento (el mismo que los lotes: nunca un estado a medias) y
 * materializa fuera de él. La vista pública nunca lleva el id interno del documento.
 */

export interface ShareRpcDeps {
  store: Pick<DocStore, "fileInfo" | "getVersioned">;
  exclusive: Exclusive;
  shares: Pick<ShareStore, "list" | "get" | "create" | "revoke" | "quotaProblem" | "maxBytes"> & Partial<Pick<ShareStore, "analyticsView">>;
  fonts: ShareFonts;
  /** Origen del servidor para los enlaces (`http://127.0.0.1:<puerto>`). */
  origin: string;
  now?: () => Date;
}

export type ShareAction = "list" | "create" | "revoke" | "analytics";

const FALLBACK: Record<ShareAction, string> = { list: SHARE_ERRORS.list, create: SHARE_ERRORS.create, revoke: SHARE_ERRORS.revoke, analytics: "No se pudieron leer las estadísticas." };

/** Texto que puede volver al editor: el de `ShareError`; cualquier otro, el genérico de la acción. */
function shareErrorText(action: ShareAction, err: unknown): string {
  if (err instanceof ShareError) return err.message;
  console.error(`[jav] snapshots (${action}):`, err);
  return FALLBACK[action];
}

export function createShareRpc({ store, exclusive, shares, fonts, origin, now = () => new Date() }: ShareRpcDeps) {
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin)) throw new Error("origen de snapshots inválido");
  let creating = false;

  const infoOf = (r: ShareRecord): ShareInfo => ({
    id: r.id,
    url: `${origin}${SHARE_ROUTE_PREFIX}${r.token}${r.analytics ? "/view" : ""}`,
    ...(r.analytics ? { analytics: true } : {}),
    downloadUrl: `${origin}${SHARE_ROUTE_PREFIX}${r.token}/download`,
    title: r.title,
    pages: r.pages,
    bytes: r.bytes,
    revision: r.revision,
    createdAt: r.createdAt,
    fileName: r.fileName,
  });

  async function docExists(id: unknown): Promise<string> {
    if (!isDocumentId(id)) throw new ShareError(SHARE_ERRORS.docMissing);
    const info = await store.fileInfo(id).catch(() => null);
    if (!info?.regular) throw new ShareError(SHARE_ERRORS.docMissing);
    return id;
  }

  /** Los del documento y los de documentos que ya no existen (para poder revocarlos); nunca los de otros documentos vivos. */
  async function view(docId: string): Promise<ShareListView> {
    const all = shares.list();
    const items = all.filter((r) => r.docId === docId).map(infoOf);
    const others = [...new Set(all.filter((r) => r.docId !== docId).map((r) => r.docId))];
    const gone = new Set<string>();
    for (const other of others) {
      const info = isDocumentId(other) ? await store.fileInfo(other).catch(() => null) : null;
      if (!info?.regular) gone.add(other);
    }
    const orphans = all.filter((r) => gone.has(r.docId)).map(infoOf);
    return { items, orphans, total: all.length, limits: { perDocument: SHARE_LIMITS.perDocument, total: SHARE_LIMITS.total, bytes: shares.maxBytes } };
  }

  return {
    async list(p: { id: unknown }): Promise<{ view: ShareListView }> {
      const id = await docExists(p.id);
      return { view: await view(id) };
    },

    async create(p: { id: unknown; analytics?: unknown }): Promise<{ view: ShareListView; info: ShareInfo }> {
      const id = await docExists(p.id);
      const early = shares.quotaProblem(id);
      if (early) throw new ShareError(early);
      if (creating) throw new ShareError(SHARE_ERRORS.busy);
      creating = true;
      try {
        // Copia congelada bajo el candado: ningún lote se intercala y lo que se edite después no la toca.
        const frozen = await exclusive(id, async (): Promise<{ doc: JavDocument; revision: string }> => {
          await docExists(id);
          const { doc, revision } = await store.getVersioned(id);
          return { doc: cloneDocumentData(doc), revision };
        });
        const createdAt = now().toISOString();
        const { html, pages } = await materializeShare(frozen.doc, { fonts, createdAt, maxBytes: shares.maxBytes });
        const frames = p.analytics === true ? await materializeShareFrames(frozen.doc, { fonts, createdAt, maxBytes: shares.maxBytes }) : undefined;
        const rec = await shares.create(
          { docId: id, title: frozen.doc.name.slice(0, 200) || "Documento", pages, revision: frozen.revision.slice(0, 64), createdAt, fileName: shareFileName(frozen.doc.name, createdAt) },
          html, frames,
        );
        return { view: await view(id), info: infoOf(rec) };
      } finally {
        creating = false;
      }
    },

    async analytics(p: { id: unknown; shareId: unknown }) {
      const id = await docExists(p.id);
      const rec = typeof p.shareId === "string" ? shares.get(p.shareId) : null;
      if (!rec || rec.docId !== id || !shares.analyticsView) throw new ShareError(SHARE_ERRORS.missing);
      return { analytics: await shares.analyticsView(rec.id) };
    },

    async revoke(p: { id: unknown; shareId: unknown }): Promise<{ view: ShareListView }> {
      // El documento puede haberse borrado: se puede revocar igual (huérfanos); la vista se pide si existe.
      const removed = await shares.revoke(p.shareId);
      if (!removed) throw new ShareError(SHARE_ERRORS.missing);
      const id = isDocumentId(p.id) ? p.id : "";
      return { view: await view(id) };
    },
  };
}

export type ShareRpc = ReturnType<typeof createShareRpc>;

/**
 * WS `share:request {ref, action, id, shareId?}` → cuerpo de `share:result` (`{ok, action, view?, info?, error?}`).
 * Campo a campo: firma, `docId`, `chat`, `group`… del cliente nunca llegan.
 */
export async function handleShareRequest(rpc: ShareRpc, msg: Record<string, unknown>): Promise<Record<string, unknown>> {
  const action = (["list", "create", "revoke", "analytics"] as const).find((a) => a === msg.action);
  if (!action) return { ok: false, error: SHARE_ERRORS.list };
  try {
    if (action === "list") return { ok: true, action, ...(await rpc.list({ id: msg.id })) };
    if (action === "create") return { ok: true, action, ...(await rpc.create({ id: msg.id, analytics: msg.analytics })) };
    if (action === "analytics") return { ok: true, action, ...(await rpc.analytics({ id: msg.id, shareId: msg.shareId })) };
    return { ok: true, action, ...(await rpc.revoke({ id: msg.id, shareId: msg.shareId })) };
  } catch (err) {
    return { ok: false, action, error: shareErrorText(action, err) };
  }
}
