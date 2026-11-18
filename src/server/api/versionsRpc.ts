import { regularDocumentId } from "../storage/documents.ts";
import { EDITOR_SIGNATURE } from "../../core/agents/signature.ts";
import { isDocumentId } from "../../core/model/documentName.ts";
import { HistoryError, VERSION_ERRORS, VERSION_ID_RE, WARNING_ID_RE, type HistoryView, type VersionInfo } from "../../core/model/history.ts";
import type { DocStore } from "../storage/documents.ts";
import type { Exclusive } from "./docLocks.ts";

/**
 * Sprint 7 · historial y versiones con nombre desde el editor. **Solo** por el WebSocket del editor (Host/Origin
 * exactos, firmado «Tú»), como `documentRpc`: nunca en `POST /api/rpc` ni en el MCP. Cada acción va en el candado
 * del documento (el mismo que los lotes), así que restaurar no se intercala con un lote a medias. Restaurar
 * comprueba además que nada esté escribiendo en el documento (`inUse`, el mismo guardia que borrar) y la revisión
 * que vio la persona: una petición antigua nunca pisa ediciones posteriores.
 */

const USER = EDITOR_SIGNATURE;

export type VersionStore = Pick<
  DocStore,
  "fileInfo" | "historyView" | "createVersion" | "renameVersion" | "deleteVersion" | "restoreVersion" | "dismissWarning" | "versionSnapshot"
>;

export interface VersionsRpcDeps {
  store: VersionStore;
  exclusive: Exclusive;
  /** Motivo por el que el documento está en uso (agente, generación, importación) o `null`; se pregunta en el candado. */
  inUse?: (docId: string) => string | null;
}

export type VersionAction = "view" | "create" | "rename" | "delete" | "restore" | "dismiss" | "snapshot";

export interface VersionActionResult {
  view: HistoryView;
  /** Restaurar: la versión automática con el estado de antes. Crear/renombrar: la versión. */
  version?: VersionInfo;
}

const FALLBACK: Record<VersionAction, string> = {
  view: VERSION_ERRORS.list,
  create: VERSION_ERRORS.create,
  rename: VERSION_ERRORS.rename,
  delete: VERSION_ERRORS.remove,
  restore: VERSION_ERRORS.restore,
  dismiss: VERSION_ERRORS.list,
  snapshot: VERSION_ERRORS.unreadable,
};

/** Texto que puede volver al editor: el de `HistoryError`; cualquier otro error, el genérico de la acción. */
function versionErrorText(action: VersionAction, err: unknown): string {
  if (err instanceof HistoryError) return err.message;
  console.error(`[jav] historial (${action}):`, err);
  return FALLBACK[action];
}

async function existing(store: VersionStore, raw: unknown): Promise<string> {
  const id = await regularDocumentId(store, raw);
  if (id === null) throw new HistoryError(VERSION_ERRORS.docMissing);
  return id;
}

const versionId = (raw: unknown): string => {
  if (typeof raw !== "string" || !VERSION_ID_RE.test(raw)) throw new HistoryError(VERSION_ERRORS.missing);
  return raw;
};

export function createVersionsRpc({ store, exclusive, inUse }: VersionsRpcDeps) {
  /** En el candado, con el documento comprobado otra vez dentro (pudo borrarse mientras esperaba). */
  const locked = async <T>(rawId: unknown, fn: (id: string) => Promise<T>): Promise<T> => {
    const id = await existing(store, rawId);
    return exclusive(id, async () => fn(await existing(store, id)));
  };

  return {
    snapshot(p: { id: unknown; versionId?: unknown }) {
      return locked(p.id, (id) => store.versionSnapshot(id, p.versionId === undefined ? undefined : versionId(p.versionId)));
    },
    view(p: { id: unknown }): Promise<VersionActionResult> {
      return locked(p.id, async (id) => ({ view: await store.historyView(id) }));
    },

    create(p: { id: unknown; name: unknown }): Promise<VersionActionResult> {
      return locked(p.id, async (id) => {
        const version = await store.createVersion(id, typeof p.name === "string" ? p.name : "", USER);
        return { view: await store.historyView(id), version };
      });
    },

    rename(p: { id: unknown; versionId: unknown; name: unknown }): Promise<VersionActionResult> {
      return locked(p.id, async (id) => {
        const version = await store.renameVersion(id, versionId(p.versionId), typeof p.name === "string" ? p.name : "");
        return { view: await store.historyView(id), version };
      });
    },

    remove(p: { id: unknown; versionId: unknown }): Promise<VersionActionResult> {
      return locked(p.id, async (id) => {
        await store.deleteVersion(id, versionId(p.versionId));
        return { view: await store.historyView(id) };
      });
    },

    dismiss(p: { id: unknown; warningId: unknown }): Promise<VersionActionResult> {
      return locked(p.id, async (id) => {
        if (typeof p.warningId !== "string" || !WARNING_ID_RE.test(p.warningId)) return { view: await store.historyView(id) };
        await store.dismissWarning(id, p.warningId);
        return { view: await store.historyView(id) };
      });
    },

    /** Un commit deshacible, con copia automática del estado actual guardada antes en disco. */
    restore(p: { id: unknown; versionId: unknown; revision: unknown }): Promise<VersionActionResult> {
      return locked(p.id, async (id) => {
        const vid = versionId(p.versionId);
        if (typeof p.revision !== "string" || !p.revision || p.revision.length > 64) throw new HistoryError(VERSION_ERRORS.stale);
        if (inUse?.(id)) throw new HistoryError(VERSION_ERRORS.busy);
        const r = await store.restoreVersion(id, vid, p.revision, USER);
        return { view: await store.historyView(id), version: r.backup };
      });
    },
  };
}

export type VersionsRpc = ReturnType<typeof createVersionsRpc>;

/**
 * Para el mensaje WS `history:request` (lo conecta `editor/messages.ts`): despacha campo a campo y nunca lanza.
 * Devuelve el cuerpo de `history:result` (sin `type`/`ref`).
 */
export async function handleVersionRequest(rpc: VersionsRpc, msg: Record<string, unknown>): Promise<Record<string, unknown>> {
  const action = (["view", "create", "rename", "delete", "restore", "dismiss", "snapshot"] as const).find((a) => a === msg.action);
  if (!action) return { ok: false, error: VERSION_ERRORS.list };
  try {
    if (action === "snapshot") return { ok: true, action, snapshot: await rpc.snapshot({ id: msg.id, versionId: msg.versionId }) };
    const r =
      action === "view" ? await rpc.view({ id: msg.id })
      : action === "create" ? await rpc.create({ id: msg.id, name: msg.name })
      : action === "rename" ? await rpc.rename({ id: msg.id, versionId: msg.versionId, name: msg.name })
      : action === "delete" ? await rpc.remove({ id: msg.id, versionId: msg.versionId })
      : action === "dismiss" ? await rpc.dismiss({ id: msg.id, warningId: msg.warningId })
      : await rpc.restore({ id: msg.id, versionId: msg.versionId, revision: msg.revision });
    return { ok: true, action, view: r.view, ...(r.version ? { version: r.version } : {}) };
  } catch (err) {
    return { ok: false, action, error: versionErrorText(action, err) };
  }
}
