import { EDITOR_CONTEXT, type EditorContextScope } from "../collaboration/context.ts";
import { isAbsolute } from "node:path";
import {
  ATTACHMENT_ID,
  MAX_ATTACHMENTS,
  API_PROVIDER,
  PROVIDERS,
  cleanAttachmentName,
  isAttachmentSource,
  type AgentProvider,
  type AgentRole,
  type ChatAttachment,
  type ChatThread,
  type ProviderInfo,
  type QueuedMessage,
} from "../../core/agents/chat.ts";
import type { AttachmentStore } from "../storage/attachments.ts";
import { queuedAttachmentIds } from "./queue.ts";

// Entrada de un turno del chat: límites del mensaje, proveedor instalado y adjuntos (validar los que pide el
// editor contra el store, preparar las imágenes de cada proveedor y calcular qué ids siguen citados para el gc).
// Factoría con el store explícito; el runner la compone.

/**
 * Tope del mensaje al agente. Va por stdin (sin límite de línea de comandos): solo protege de mensajes
 * absurdos. ~500k caracteres ≈ 125k tokens, dentro de la ventana de contexto de los modelos.
 */
export const MAX_PROMPT = 500_000;

export function assertPromptSize(text: string) {
  if (text.length > MAX_PROMPT) throw new Error(`el mensaje es demasiado largo (${text.length.toLocaleString("es")} caracteres; máx. ${MAX_PROMPT.toLocaleString("es")})`);
}

/** Proveedor pedido por el cliente: uno de `PROVIDERS` y con su binario encontrado. */
export function installedProvider(bins: Record<AgentProvider, string | null>, id: unknown): Omit<ProviderInfo, "available"> {
  // Sprint 7 · R3: «instalado» = hay runtime de API (los perfiles se comprueban al resolver el modelo).
  if (id === "api") {
    if (!bins.api) throw new Error("los proveedores por API no están disponibles en este servidor");
    return API_PROVIDER;
  }
  const provider = PROVIDERS.find((p) => p.id === id);
  if (!provider) throw new Error(`proveedor desconocido "${id}"`);
  if (!bins[provider.id]) throw new Error(`${provider.label} no está instalado (no se encontró "${provider.id}" en el PATH)`);
  return provider;
}

/** El binario del proveedor de un hilo que ya existe sigue instalado. */
export function assertInstalled(bins: Record<AgentProvider, string | null>, provider: AgentProvider) {
  if (!bins[provider]) throw new Error(provider === "api" ? "los proveedores por API no están disponibles en este servidor" : `${PROVIDERS.find((p) => p.id === provider)?.label ?? provider} no está instalado`);
}

/** Tope del base64 de imágenes que se manda a Claude por turno. */
export const MAX_TURN_BASE64 = 30 * 1024 * 1024;

/** Lo que el runner necesita del `AttachmentStore` (permite dobles en pruebas). */
export type AttachmentAccess = Pick<AttachmentStore, "info" | "read" | "gc">;

/** Adjunto tal como llega del editor: solo el id y un nombre sugerido. Tipo y medidas los deriva el servidor. */
export interface AttachmentInput {
  id: string;
  name?: string;
  source?: ChatAttachment["source"];
}

/** Imagen lista para un turno: ruta absoluta (Codex) y, para Claude, el base64. */
export interface TurnImage {
  attachment: ChatAttachment;
  path: string;
  data?: string;
}

export interface TurnAttachments {
  /** Valida los adjuntos pedidos contra el store: máx. 6, ids existentes, tipo y medidas del disco, nombre limpio. */
  resolve(requested: readonly AttachmentInput[]): Promise<ChatAttachment[]>;
  /** Prepara las imágenes de un turno: rutas absolutas del store y, para Claude y API, el base64 (tope por turno). */
  load(provider: AgentProvider, attachments: readonly ChatAttachment[] | undefined): Promise<TurnImage[]>;
  /** `resolve` + `load` sin tocar nada (el lanzador, antes del lote de contenedores). */
  check(provider: AgentProvider, requested: readonly AttachmentInput[] | undefined): Promise<void>;
  /** Borra del disco los adjuntos que ya no cita ningún hilo, cola ni mensaje que espera a interrumpir. */
  gc(threads: Iterable<ChatThread>, waiting: Iterable<QueuedMessage>, olderThanMs?: number): Promise<string[]>;
}

const UNAVAILABLE = "los adjuntos no están disponibles en este servidor";
const gone = (id: string) => `el adjunto "${id}" no existe (¿se borró la conversación?)`;

export function createTurnAttachments(store: AttachmentAccess | undefined): TurnAttachments {
  const resolve: TurnAttachments["resolve"] = async (requested) => {
    if (!requested.length) return [];
    if (requested.length > MAX_ATTACHMENTS) throw new Error(`máximo ${MAX_ATTACHMENTS} imágenes por mensaje`);
    if (!store) throw new Error(UNAVAILABLE);
    const out: ChatAttachment[] = [];
    for (const req of requested) {
      const id = typeof req?.id === "string" ? req.id : "";
      if (!ATTACHMENT_ID.test(id)) throw new Error("adjunto inválido");
      if (out.some((a) => a.id === id)) continue;
      const info = await store.info(id);
      if (!info) throw new Error(gone(id));
      out.push({
        id,
        type: info.type,
        width: info.width,
        height: info.height,
        bytes: info.bytes,
        name: cleanAttachmentName(typeof req.name === "string" ? req.name : "", info.type),
        source: isAttachmentSource(req.source) ? req.source : "upload",
      });
    }
    return out;
  };

  const load: TurnAttachments["load"] = async (provider, attachments) => {
    if (!attachments?.length) return [];
    if (!store) throw new Error(UNAVAILABLE);
    const out: TurnImage[] = [];
    let total = 0;
    for (const attachment of attachments) {
      const info = await store.info(attachment.id);
      if (!info) throw new Error(gone(attachment.id));
      if (!isAbsolute(info.path)) throw new Error("ruta de adjunto inválida");
      // Codex recibe la ruta; Claude y los proveedores por API, el base64.
      if (provider === "codex") {
        out.push({ attachment, path: info.path });
        continue;
      }
      const bytes = await store.read(attachment.id);
      if (!bytes) throw new Error(gone(attachment.id));
      const data = bytes.toString("base64");
      total += data.length;
      if (total > MAX_TURN_BASE64) throw new Error("las imágenes de este mensaje pesan demasiado para el agente (máx. 30 MB en total)");
      out.push({ attachment, path: info.path, data });
    }
    return out;
  };

  return {
    resolve,
    load,
    async check(provider, requested) {
      if (requested === undefined) return;
      if (!Array.isArray(requested)) throw new Error("adjuntos inválidos");
      await load(provider, await resolve(requested));
    },
    async gc(threads, waiting, olderThanMs) {
      if (!store) return [];
      const referenced = new Set<string>();
      for (const t of threads) {
        for (const i of t.items) for (const a of i.attachments ?? []) referenced.add(a.id);
        // Los mensajes en cola (y el que espera a que se corte el turno) aún no están en el hilo.
        for (const id of queuedAttachmentIds(t)) referenced.add(id);
      }
      for (const m of waiting) for (const a of m.attachments ?? []) referenced.add(a.id);
      return store.gc(referenced, olderThanMs);
    },
  };
}

export interface SendInput {
  [EDITOR_CONTEXT]?: EditorContextScope;
  threadId?: string;
  provider: AgentProvider;
  /** Compatibilidad: si no llegan `settings`, se usa este modelo. */
  model?: string;
  settings?: unknown;
  prompt: string;
  role?: AgentRole;
  /** Rondas de crítica automática tras el encargo (0 = sin crítica). */
  review?: number;
  /** false = no mandar la selección del usuario como contexto. */
  withSelection?: boolean;
  /** Imágenes subidas con `POST /api/attachments` (máx. `MAX_ATTACHMENTS`). */
  attachments?: AttachmentInput[];
  /** Nombres propios para los agentes (se validan con `parseAgentNames`); sin ellos, el banco por defecto. */
  agentNames?: unknown;
  /** Skill elegida con `/` (spec 022 · D4): solo el nombre; el cuerpo lo lee el servidor al usarla. */
  skill?: unknown;
  /** Con el hilo trabajando (D5): "queue" (por defecto) lo pone en cola; "interrupt" corta el turno y lo envía ya. */
  delivery?: unknown;
}

/** Resultado de `submit`: el hilo y, si el mensaje quedó en cola, su id (para `agent:queued`). */
export interface SubmitResult {
  thread: ChatThread;
  queueId?: string;
}
