import { DocumentManagementConflict, regularDocumentId } from "../storage/documents.ts";
import { EDITOR_SIGNATURE } from "../../core/agents/signature.ts";
import type { ChatThread } from "../../core/agents/chat.ts";
import { documentNameProblem } from "../../core/model/documentName.ts";
import type { DocStore } from "../storage/documents.ts";
import type { Exclusive } from "./docLocks.ts";

/**
 * Gestionar documentos **solo** por el WebSocket del
 * editor (Host/Origin exactos, firmado «Tú»): este objeto nunca se mezcla con el RPC de `POST /api/rpc`, así que ni
 * el MCP ni un agente pueden borrar documentos. Cada acción va en el candado del documento (el mismo que los lotes
 * del RPC) y revalida al confirmar: existe, no está en uso y, al borrar, sigue llamándose como lo confirmó la persona.
 */

/** Firma de los cambios que hace la persona desde el editor. */
const USER = EDITOR_SIGNATURE;
/** Nombre del documento en blanco que se crea al borrar el último. */
const BLANK_AFTER_LAST = "Sin título";

export const DOCUMENT_ERRORS = {
  missing: "Ese documento ya no existe.",
  renamed: "El documento cambió de nombre mientras confirmabas; revísalo y vuelve a intentarlo.",
  agentBusy: "Un agente está trabajando en este documento; espera a que termine o detenlo antes de borrarlo.",
  chatBusy: "Un agente del chat está trabajando; espera a que termine o detenlo antes de borrar documentos.",
  assetsBusy: "Hay una imagen generándose en este documento; espera a que termine o cancélala antes de borrarlo.",
  webBusy: "Se está importando una web en este documento; espera a que termine o cancélala antes de borrarlo.",
  rename: "No se pudo renombrar el documento.",
  duplicate: "No se pudo duplicar el documento.",
  remove: "No se pudo borrar el documento.",
  trash: "No se pudo enviar el documento a la papelera.",
  reveal: "No se pudo mostrar el documento en su carpeta.",
  nativeOnly: "Esta acción solo está disponible en la app de escritorio.",
  pending: "Hay cambios sin guardar en el documento. Espera a que se guarden antes de enviarlo a la papelera.",
} as const;

/** Error con un texto apto para la persona (el WS lo reenvía tal cual; cualquier otro error se sustituye). */
export class DocumentActionError extends Error {}

export interface NativeDocumentFiles {
  available(): boolean;
  trash(id: string, signature: string): Promise<void>;
  reveal(id: string): Promise<void>;
}

export interface DocumentRpcDeps {
  store: Pick<DocStore, "active" | "get" | "list" | "fileInfo" | "rename" | "duplicate" | "remove" | "assertTrashReady" | "trash" | "create" | "activate">;
  exclusive: Exclusive;
  /** Motivo por el que no se puede borrar ahora (agente, generación, importación), o `null`. Se pregunta en el candado. */
  inUse?: (docId: string) => string | null;
  nativeFiles?: NativeDocumentFiles;
}

export interface DocumentActionResult {
  id: string;
  /** Documento activo después de la acción. */
  active: string;
}

/** Comprueba forma y existencia (archivo regular) del id; nunca devuelve rutas ni el id crudo en el mensaje. */
async function existing(store: DocumentRpcDeps["store"], raw: unknown): Promise<string> {
  const id = await regularDocumentId(store, raw);
  if (id === null) throw new DocumentActionError(DOCUMENT_ERRORS.missing);
  return id;
}

/** Errores inesperados del almacén → texto genérico (el detalle, a la consola del servidor). */
function sanitize(err: unknown, fallback: string): never {
  if (err instanceof DocumentActionError) throw err;
  if (err instanceof DocumentManagementConflict) {
    throw new DocumentActionError(err.kind === "pending" ? DOCUMENT_ERRORS.pending : DOCUMENT_ERRORS.renamed);
  }
  console.error("[jav] gestionar documentos:", err);
  throw new DocumentActionError(fallback);
}

export function createDocumentRpc({ store, exclusive, inUse, nativeFiles }: DocumentRpcDeps) {
  function native() {
    if (!nativeFiles?.available()) throw new DocumentActionError(DOCUMENT_ERRORS.nativeOnly);
    return nativeFiles;
  }

  async function retire(p: { id: unknown; name: unknown }, move?: NativeDocumentFiles["trash"]): Promise<DocumentActionResult & { created: boolean }> {
    const id = await existing(store, p.id);
    return exclusive(id, async () => {
      await existing(store, id);
      const expectedName = await confirmedName(store, id, p.name);
      const checkUse = () => {
        const reason = inUse?.(id);
        if (reason) throw new DocumentActionError(reason);
      };
      try {
        checkUse();
        if (move) await store.assertTrashReady(id, expectedName);
        let created = false;
        if (store.active === id) {
          created = await activateAlternative(store, id);
          // Abrir otro documento da tiempo a cambios que no usan este candado.
          await confirmedName(store, id, expectedName);
        }
        checkUse();
        if (move) await store.trash(id, { expectedName, move }, checkUse);
        else await store.remove(id, checkUse);
        return { id, active: store.active, created };
      } catch (err) {
        return sanitize(err, move ? DOCUMENT_ERRORS.trash : DOCUMENT_ERRORS.remove);
      }
    });
  }

  return {
    async rename(p: { id: unknown; name: unknown; expectedName?: unknown }): Promise<DocumentActionResult & { name: string }> {
      const problem = documentNameProblem(p.name);
      if (problem) throw new DocumentActionError(problem);
      const expectedName = p.expectedName;
      if (expectedName !== undefined && typeof expectedName !== "string") throw new DocumentActionError(DOCUMENT_ERRORS.renamed);
      const id = await existing(store, p.id);
      return exclusive(id, async () => {
        await existing(store, id);
        try {
          const r = await store.rename(id, p.name as string, USER, expectedName);
          return { id, name: r.name, active: store.active };
        } catch (err) {
          return sanitize(err, DOCUMENT_ERRORS.rename);
        }
      });
    },

    /** Copia independiente con id nuevo; se abre (como crear o importar). */
    async duplicate(p: { id: unknown }): Promise<DocumentActionResult & { name: string }> {
      const id = await existing(store, p.id);
      // En el candado del origen: la copia sale entre dos lotes, nunca de uno a medias.
      const copy = await exclusive(id, async () => {
        await existing(store, id);
        try {
          return await store.duplicate(id);
        } catch (err) {
          return sanitize(err, DOCUMENT_ERRORS.duplicate);
        }
      });
      try {
        await store.activate(copy.id);
      } catch (err) {
        sanitize(err, DOCUMENT_ERRORS.duplicate);
      }
      return { id: copy.id, name: copy.name, active: store.active };
    },

    /**
     * Borra el archivo del documento. Si es el activo, antes abre el siguiente de la lista (o el anterior); si era el
     * último, crea uno en blanco. `name` es el que vio la persona al confirmar: si ya no coincide, no se borra.
     */
    remove(p: { id: unknown; name: unknown }) {
      return retire(p);
    },

    async trash(p: { id: unknown; name: unknown }) {
      const files = native();
      return retire(p, (id, signature) => files.trash(id, signature));
    },

    async reveal(p: { id: unknown }): Promise<DocumentActionResult> {
      const files = native();
      const id = await existing(store, p.id);
      return exclusive(id, async () => {
        await existing(store, id);
        try {
          await files.reveal(id);
          return { id, active: store.active };
        } catch (err) {
          return sanitize(err, DOCUMENT_ERRORS.reveal);
        }
      });
    },
  };
}

export type DocumentRpc = ReturnType<typeof createDocumentRpc>;

/** El documento sigue llamándose como lo confirmó la persona; si no, `renamed` (o `missing` si ya no se puede abrir). */
async function confirmedName(store: DocumentRpcDeps["store"], id: string, confirmed: unknown): Promise<string> {
  let current: string;
  try {
    current = (await store.get(id)).name;
  } catch {
    throw new DocumentActionError(DOCUMENT_ERRORS.missing);
  }
  if (typeof confirmed !== "string" || confirmed !== current) throw new DocumentActionError(DOCUMENT_ERRORS.renamed);
  return confirmed;
}

/** Abre el siguiente documento de la lista (o el anterior); si no queda ninguno que se pueda abrir, crea uno en blanco. */
async function activateAlternative(store: DocumentRpcDeps["store"], id: string): Promise<boolean> {
  const ids = (await store.list()).map((d) => d.id);
  const i = ids.indexOf(id);
  const order = i < 0 ? ids : [...ids.slice(i + 1), ...ids.slice(0, i).reverse()];
  for (const candidate of order) {
    if (candidate === id) continue;
    try {
      await store.activate(candidate);
      return false;
    } catch {
      // Ilegible o borrado entre medias: el siguiente.
    }
  }
  await store.activate(await store.create(BLANK_AFTER_LAST, "blank"));
  return true;
}

export interface BusyInput {
  id: string;
  active: string;
  threads: readonly Pick<ChatThread, "id" | "group" | "judge" | "team">[];
  isBusy: (threadId: string) => boolean;
  /** Documentos con trabajos de assets en curso (`AssetJobView.docId`). */
  assetDocs: readonly string[];
  /** Importación de web en curso (escribe en el documento activo). */
  webBusy: boolean;
}

/**
 * ¿Hay algo escribiendo en `id` ahora? Con el estado que ya existe: uno de grupo (y su juez), en el de su grupo; los
 * assets fijan su documento; la importación de web usa el activo. Un hilo del chat normal (o un juez sin grupo conocido)
 * no fija documento: empezó con el que era activo entonces, que puede no ser el de ahora (otro editor cambió de
 * documento). Mientras trabaja se bloquea borrar **cualquier** documento.
 */
export function documentBusyReason({ id, active, threads, isBusy, assetDocs, webBusy }: BusyInput): string | null {
  const groupDocs = new Map<string, string>();
  for (const t of threads) if (t.group) groupDocs.set(t.group.id, t.group.docId);
  let chatBusy = false;
  for (const t of threads) {
    if (!isBusy(t.id)) continue;
    const doc = t.team ? t.team.target.docId : t.group ? t.group.docId : t.judge ? groupDocs.get(t.judge.groupId) : undefined;
    if (doc === undefined) chatBusy = true;
    else if (doc === id) return DOCUMENT_ERRORS.agentBusy;
  }
  if (chatBusy) return id === active ? DOCUMENT_ERRORS.agentBusy : DOCUMENT_ERRORS.chatBusy;
  if (assetDocs.includes(id)) return DOCUMENT_ERRORS.assetsBusy;
  if (webBusy && id === active) return DOCUMENT_ERRORS.webBusy;
  return null;
}
