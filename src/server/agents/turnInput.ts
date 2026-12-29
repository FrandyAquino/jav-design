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

/** Lo que el runner necesita del `AttachmentStore` (permite dobles en pruebas; `get` evita leer dos veces). */
export type AttachmentAccess = Pick<AttachmentStore, "info" | "read" | "gc"> & Partial<Pick<AttachmentStore, "get">>;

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

/** Adjuntos validados con una lectura cada uno; `images` construye el base64 sin volver al disco. */
export interface PreparedAttachments {
  attachments: ChatAttachment[];
  images(): TurnImage[];
}

export interface TurnAttachments {
  /**
   * Una lectura validada por adjunto (existencia, tipo, medidas y tope agregado), sin codificar. El base64 solo se
   * construye si el turno arranca ya (`images`); un mensaje que va a la cola lo descarta y `load` revalida al arrancar.
   */
  prepare(provider: AgentProvider, requested: readonly AttachmentInput[]): Promise<PreparedAttachments>;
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

const TOO_HEAVY = "las imágenes de este mensaje pesan demasiado para el agente (máx. 30 MB en total)";
const base64Length = (bytes: number) => Math.ceil(bytes / 3) * 4;

type Fetched = { type: ChatAttachment["type"]; width: number; height: number; bytes: number; path: string; data?: Buffer };

export function createTurnAttachments(store: AttachmentAccess | undefined): TurnAttachments {
  /** Una sola carga validada del store; con `content`, también los bytes (de la misma lectura si hay `get`). */
  const fetch = async (s: AttachmentAccess, id: string, content: boolean): Promise<Fetched> => {
    if (s.get) {
      const found = await s.get(id);
      if (!found) throw new Error(gone(id));
      return content ? found : { ...found, data: undefined };
    }
    const info = await s.info(id);
    if (!info) throw new Error(gone(id));
    if (!content) return info;
    const data = await s.read(id);
    if (!data) throw new Error(gone(id));
    return { ...info, data };
  };

  const encode = (provider: AgentProvider, items: readonly { attachment: ChatAttachment; found: Fetched }[]): TurnImage[] => {
    const out: TurnImage[] = [];
    let total = 0;
    for (const { attachment, found } of items) {
      if (!isAbsolute(found.path)) throw new Error("ruta de adjunto inválida");
      // Codex recibe la ruta; Claude y los proveedores por API, el base64.
      if (provider === "codex") { out.push({ attachment, path: found.path }); continue; }
      if (!found.data) throw new Error(gone(attachment.id));
      total += base64Length(found.data.byteLength);
      if (total > MAX_TURN_BASE64) throw new Error(TOO_HEAVY);
      out.push({ attachment, path: found.path, data: found.data.toString("base64") });
    }
    return out;
  };

  const collect = async (requested: readonly AttachmentInput[], content: boolean) => {
    if (!requested.length) return [];
    if (requested.length > MAX_ATTACHMENTS) throw new Error(`máximo ${MAX_ATTACHMENTS} imágenes por mensaje`);
    if (!store) throw new Error(UNAVAILABLE);
    const out: { attachment: ChatAttachment; found: Fetched }[] = [];
    for (const req of requested) {
      const id = typeof req?.id === "string" ? req.id : "";
      if (!ATTACHMENT_ID.test(id)) throw new Error("adjunto inválido");
      if (out.some((a) => a.attachment.id === id)) continue;
      const info = await fetch(store, id, content);
      out.push({ found: info, attachment: {
        id,
        type: info.type,
        width: info.width,
        height: info.height,
        bytes: info.bytes,
        name: cleanAttachmentName(typeof req.name === "string" ? req.name : "", info.type),
        source: isAttachmentSource(req.source) ? req.source : "upload",
      } });
    }
    return out;
  };

  const resolve: TurnAttachments["resolve"] = async (requested) => (await collect(requested, false)).map((a) => a.attachment);

  const prepare: TurnAttachments["prepare"] = async (provider, requested) => {
    const items = await collect(requested, provider !== "codex");
    // El tope agregado se comprueba al aceptar, por el tamaño del base64 que saldría, sin construirlo.
    if (provider !== "codex" && items.reduce((sum, a) => sum + base64Length(a.found.bytes), 0) > MAX_TURN_BASE64) throw new Error(TOO_HEAVY);
    for (const { found } of items) if (!isAbsolute(found.path)) throw new Error("ruta de adjunto inválida");
    let encoded: TurnImage[] | undefined;
    return { attachments: items.map((a) => a.attachment), images: () => (encoded ??= encode(provider, items)) };
  };

  // Al arrancar se vuelve a leer y validar: el archivo pudo cambiar o desaparecer mientras el mensaje esperaba.
  const load: TurnAttachments["load"] = async (provider, attachments) => {
    if (!attachments?.length) return [];
    if (!store) throw new Error(UNAVAILABLE);
    const items: { attachment: ChatAttachment; found: Fetched }[] = [];
    for (const attachment of attachments) items.push({ attachment, found: await fetch(store, attachment.id, provider !== "codex") });
    return encode(provider, items);
  };

  return {
    prepare,
    resolve,
    load,
    async check(provider, requested) {
      if (requested === undefined) return;
      if (!Array.isArray(requested)) throw new Error("adjuntos inválidos");
      await prepare(provider, requested);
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
