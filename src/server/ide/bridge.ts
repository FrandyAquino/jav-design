/**
 * Sprint 7 · puente IDE: canal privado entre el servidor de UNA sesión de la extensión y el proceso de la
 * extensión que lo lanzó (`child_process.fork` → `process.send`/`"message"`). No abre ningún puerto, ruta HTTP
 * ni mensaje WS nuevo: el webview y el editor enmarcado no lo ven.
 *
 * Una sesión = un servidor = un documento (`docId`) en una carpeta temporal propia. El puente:
 * - `snapshot`: texto canónico del documento **en memoria** (mismo formato que `DocStore` escribe), leído bajo el
 *   candado del documento: nunca el archivo del disco con su guardado diferido.
 * - `replace`: revertir o recargar tras un cambio externo. Valida (y repara) como al abrir un `.jav` y confirma un
 *   commit normal bajo el candado: atómico, deshacible y difundido a los editores. La recarga automática
 *   (`external`) exige `expectedRevision` (la revisión que la extensión sabe limpia) y se compara **bajo el candado**:
 *   si algo cambió desde entonces (otra vista, un agente), no sustituye nada y responde `stale`. Revertir es una
 *   orden explícita de la persona (descartar lo no guardado) y puede no llevarla.
 * - `frame`: orígenes exactos que pueden enmarcar el editor (`framePolicy.ts`).
 * - `status`: editores conectados y revisión (pruebas y diagnóstico).
 * - eventos `changed` en cada commit del documento (`own` = lo confirmó el propio puente) para el «sucio» del IDE.
 *
 * Si la extensión desaparece (`disconnect`), el servidor se apaga solo: nunca queda huérfano.
 */
import type { EventEmitter } from "node:events";
import type { JavDocument } from "../../core/model/types.ts";
import { repairDocument, validateDocument } from "../../core/model/schema.ts";
import type { Exclusive } from "../api/docLocks.ts";
import { COMMITTED_EVENT, type CommitInfo, type CommittedEvent } from "../storage/documents.ts";
import { isFrameAncestor, isWebviewOrigin, MAX_FRAME_ANCESTORS } from "./framePolicy.ts";

/** Mismo tope que un `.jav` en disco (`MAX_DOCUMENT_FILE_BYTES`). */
export const MAX_IDE_TEXT_BYTES = 50 * 1024 * 1024;
const MAX_RID = 2 ** 31;
/** `headRevision` = `<epoch hex>-<contador>`; se acepta cualquier marca corta de ese alfabeto. */
const REVISION_RE = /^[A-Za-z0-9_-]{1,64}$/;
const REPLACE_KEYS = new Set(["t", "rid", "text", "reason", "expectedRevision"]);
const IDE_AGENT = "Jav Design";

export interface IdeStore extends Pick<EventEmitter, "on" | "off"> {
  active: string;
  get(id: string): Promise<JavDocument>;
  getVersioned(id: string): Promise<{ doc: JavDocument; revision: string }>;
  commit(id: string, next: JavDocument, info: CommitInfo): Promise<void>;
  /** Commit solo si el documento sigue siendo `expected` (`DocStore.commitIf`); sin él, `commit` bajo el candado. */
  commitIf?(id: string, expected: JavDocument, next: JavDocument, info: CommitInfo): Promise<boolean>;
  activate(id: string): Promise<void>;
  headRevision(id: string): string;
}

export interface IdeChannel {
  /** Con `callback` siempre: sin él, Node emite `error` en `process` si el canal ya se cerró (y lo tumba). */
  send(message: unknown, callback: (err: Error | null) => void): unknown;
  on(event: "message", fn: (message: unknown) => void): unknown;
  on(event: "disconnect", fn: () => void): unknown;
  on(event: "error", fn: (err: Error) => void): unknown;
  off(event: "message", fn: (message: unknown) => void): unknown;
  off(event: "disconnect", fn: () => void): unknown;
  off(event: "error", fn: (err: Error) => void): unknown;
}

export interface IdeBridgeDeps {
  store: IdeStore;
  exclusive: Exclusive;
  /** Editores conectados por WS a este servidor (`EditorHub.size`). */
  editors: () => number;
  docId: string;
  channel: IdeChannel;
  /** Se llama si la extensión se va (el servidor debe apagarse guardando, p. ej. con SIGTERM). */
  shutdown: () => void;
}

export interface IdeBridge {
  /** Orígenes que pueden enmarcar el editor ahora (vacío = `frame-ancestors 'none'`). */
  frameAncestors(): readonly string[];
  dispose(): void;
}

/** Texto canónico de un documento en disco: el mismo que escribe `DocStore`. */
export const ideDocText = (doc: JavDocument) => JSON.stringify(doc, null, 2) + "\n";

/** Documento validado desde el texto de un `.jav` (reparando valores inválidos como al abrirlo). Lanza si no vale. */
export function parseIdeDocument(text: string, where = "documento.jav"): JavDocument {
  if (Buffer.byteLength(text) > MAX_IDE_TEXT_BYTES) throw new Error("el archivo es demasiado grande (máx. 50 MB)");
  let parsed: JavDocument;
  try {
    parsed = JSON.parse(text) as JavDocument;
  } catch {
    throw new Error("el archivo no es un documento Jav (JSON inválido)");
  }
  let doc: JavDocument;
  try {
    doc = validateDocument(parsed, where);
  } catch {
    repairDocument(parsed);
    doc = validateDocument(parsed, where);
  }
  doc.variables ??= {};
  return doc;
}

type Request =
  | { t: "snapshot"; rid: number }
  | { t: "replace"; rid: number; text: string; reason: "revert" | "external"; expectedRevision?: string }
  | { t: "frame"; rid: number; origins: string[] }
  | { t: "status"; rid: number };

/** Mensaje de la extensión → petición válida, o `null` (se ignora; con `rid` válido se contesta con error). */
export function parseIdeRequest(raw: unknown): Request | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const m = raw as Record<string, unknown>;
  if (!Number.isInteger(m.rid) || (m.rid as number) < 1 || (m.rid as number) > MAX_RID) return null;
  const rid = m.rid as number;
  switch (m.t) {
    case "snapshot":
    case "status":
      return Object.keys(m).length === 2 ? { t: m.t, rid } : null;
    case "replace": {
      if (!Object.keys(m).every((k) => REPLACE_KEYS.has(k))) return null;
      if (typeof m.text !== "string" || (m.reason !== "revert" && m.reason !== "external")) return null;
      if (m.text.length > MAX_IDE_TEXT_BYTES) return null;
      if (m.expectedRevision !== undefined && (typeof m.expectedRevision !== "string" || !REVISION_RE.test(m.expectedRevision))) return null;
      return { t: "replace", rid, text: m.text, reason: m.reason, ...(m.expectedRevision !== undefined ? { expectedRevision: m.expectedRevision } : {}) };
    }
    case "frame": {
      // La unión de los orígenes de las vistas abiertas (cada una ya validada por la extensión con `frameOriginsOf`).
      // Aquí se revalida: solo webviews y el workbench, y al menos un webview si no está vacía.
      if (!Array.isArray(m.origins) || m.origins.length > MAX_FRAME_ANCESTORS) return null;
      const origins = m.origins as unknown[];
      if (!origins.every(isFrameAncestor)) return null;
      if (origins.length && !origins.some(isWebviewOrigin)) return null;
      return { t: "frame", rid, origins: [...new Set(origins as string[])] };
    }
    default:
      return null;
  }
}

export function createIdeBridge({ store, exclusive, editors, docId, channel, shutdown }: IdeBridgeDeps): IdeBridge {
  let ancestors: readonly string[] = [];
  /**
   * Documento que está confirmando el propio puente: su evento sale con `own: true` (revertir/recargar no ensucia).
   * Por identidad, no por una bandera: otro commit que se cuele mientras tanto sigue saliendo `own: false`.
   */
  let applying: JavDocument | null = null;
  let appliedRevision: string | null = null;
  let disposed = false;

  /**
   * El canal puede cerrarse con una respuesta en vuelo (la extensión pide `frame` al cerrar una vista y desconecta en
   * el mismo instante). Ese fallo (EPIPE, ERR_IPC_CHANNEL_CLOSED) es asíncrono: con callback llega aquí y no como
   * `error` sin oyente en `process`, que mataría el servidor antes de guardar documento e historial (P3). Un canal roto
   * es que la extensión se fue: apagado ordenado, como `disconnect`.
   */
  const lost = () => {
    if (!disposed) shutdown();
  };
  const send = (message: unknown) => {
    if (disposed) return;
    try {
      channel.send(message, (err) => {
        if (err) lost();
      });
    } catch {
      lost();
    }
  };
  const reply = (rid: number, result: unknown) => send({ t: "reply", rid, ok: true, result });
  const fail = (rid: number, err: unknown) => send({ t: "reply", rid, ok: false, error: err instanceof Error ? err.message : String(err) });

  const onCommitted = (event: CommittedEvent) => {
    if (event.docId !== docId) return;
    if (event.next === applying) appliedRevision = store.headRevision(docId);
    send({ t: "changed", revision: store.headRevision(docId), own: applying !== null && event.next === applying, via: event.via });
  };
  // El documento de la sesión es el único: si algo activa otro (crear, abrir, importar desde el editor), se vuelve
  // al de la sesión para que lo que se ve sea siempre lo que se guarda.
  const onActive = (id: string) => {
    if (id !== docId && !disposed) void store.activate(docId).catch(() => {});
  };

  async function handle(req: Request) {
    switch (req.t) {
      case "snapshot":
        return exclusive(docId, async () => {
          const { doc, revision } = await store.getVersioned(docId);
          return { text: ideDocText(doc), revision };
        });
      case "status":
        return { editors: editors(), docId, active: store.active, revision: store.headRevision(docId), frameAncestors: [...ancestors] };
      case "frame":
        ancestors = req.origins;
        return { frameAncestors: [...ancestors] };
      case "replace": {
        const next = parseIdeDocument(req.text, `${docId}.jav`);
        return exclusive(docId, async () => {
          const { doc: current, revision } = await store.getVersioned(docId);
          if (ideDocText(current) === ideDocText(next)) return { changed: false, revision };
          // Una recarga automática sin revisión no puede saber si pisa algo: nunca sustituye.
          if (req.reason === "external" && req.expectedRevision === undefined) throw new Error("una recarga externa necesita la revisión esperada");
          // Bajo el candado: una edición (de cualquier vista o agente) posterior a lo que la extensión vio no se pisa.
          if (req.expectedRevision !== undefined && store.headRevision(docId) !== req.expectedRevision) {
            return { changed: false, stale: true, revision: store.headRevision(docId) };
          }
          applying = next;
          appliedRevision = null;
          const info: CommitInfo = {
            agent: IDE_AGENT,
            summary: req.reason === "revert" ? "Revertir al archivo guardado" : "Recargar el archivo cambiado fuera",
            nodeIds: [],
          };
          try {
            // Mismo tick que la comprobación (`commitIf`): tampoco se cuela un escritor que no tome el candado.
            if (store.commitIf && req.expectedRevision !== undefined) {
              if (!(await store.commitIf(docId, current, next, info))) return { changed: false, stale: true, revision: store.headRevision(docId) };
            } else {
              await store.commit(docId, next, info);
            }
          } finally {
            applying = null;
          }
          return { changed: true, revision: appliedRevision ?? revision };
        });
      }
    }
  }

  const onMessage = (raw: unknown) => {
    const req = parseIdeRequest(raw);
    if (!req) {
      const rid = raw && typeof raw === "object" ? (raw as { rid?: unknown }).rid : undefined;
      if (Number.isInteger(rid) && (rid as number) > 0 && (rid as number) <= MAX_RID) fail(rid as number, new Error("mensaje IDE no válido"));
      return;
    }
    handle(req).then((result) => reply(req.rid, result), (err) => fail(req.rid, err));
  };
  const onDisconnect = () => {
    if (disposed) return;
    shutdown();
  };
  // Red de seguridad: cualquier otro error del canal tampoco tumba el proceso (sigue oyendo tras `dispose`).
  const onError = (err: Error) => {
    if (!disposed) console.error(`[jav] canal IDE: ${err.message}`);
    lost();
  };

  store.on(COMMITTED_EVENT, onCommitted);
  store.on("active", onActive);
  channel.on("message", onMessage);
  channel.on("disconnect", onDisconnect);
  channel.on("error", onError);
  send({ t: "ready", docId });

  return {
    frameAncestors: () => ancestors,
    dispose() {
      if (disposed) return;
      disposed = true;
      store.off(COMMITTED_EVENT, onCommitted);
      store.off("active", onActive);
      channel.off("message", onMessage);
      channel.off("disconnect", onDisconnect);
    },
  };
}

/**
 * Para `main.ts`: lo activa solo si el proceso lo lanzó la extensión (`JAV_IDE_DOC` + canal IPC). Si no, `null`
 * y el servidor se comporta como siempre (sin marco, sin canal).
 */
export function attachIdeBridge(deps: Omit<IdeBridgeDeps, "docId" | "channel" | "shutdown">, env: NodeJS.ProcessEnv = process.env): IdeBridge | null {
  const docId = env.JAV_IDE_DOC;
  if (!docId || !/^[a-z0-9][a-z0-9-]*$/.test(docId) || typeof process.send !== "function") return null;
  return createIdeBridge({
    ...deps,
    docId,
    channel: process as unknown as IdeChannel,
    shutdown: () => process.kill(process.pid, "SIGTERM"),
  });
}
