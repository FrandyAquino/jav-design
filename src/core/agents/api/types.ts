/**
 * Contrato de los adaptadores de protocolo (Sprint 7 · R3). Puro: construyen la petición y leen el stream, sin red.
 * La conversación se guarda en el formato **nativo** de cada proveedor (`Native`), tal como lo devolvió: así los
 * bloques opacos que exige la continuación (firmas de `thinking` de Anthropic, `thoughtSignature` de Gemini,
 * `reasoning` cifrado de Responses, `reasoning_details` de OpenRouter) vuelven sin tocar.
 */
import type { ApiProtocol } from "../apiProfiles.ts";
import type { ApiCallUsage } from "../usage.ts";
import type { SseEvent } from "./sse.ts";

/** Mensaje o elemento nativo del proveedor (dato opaco: se reenvía igual). */
export type Native = Record<string, unknown>;

/** Herramienta tal como la ofrece el MCP de Jav (ya filtrada por los permisos del turno). */
export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema de los argumentos (`inputSchema` del MCP). */
  schema: Record<string, unknown>;
}

export interface ImageInput {
  /** image/png, image/jpeg, image/webp o image/gif. */
  mediaType: string;
  /** Base64 sin prefijo. */
  data: string;
}

/** Llamada a herramienta leída del stream. `args` null = JSON inválido (`argsError` dice por qué). */
export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown> | null;
  argsError?: string;
}

/** Resultado de ejecutar (o rechazar) una llamada, para devolverlo al modelo. */
export interface ToolOutcome {
  call: ToolCall;
  ok: boolean;
  text: string;
  images: ImageInput[];
}

export type FinishReason = "stop" | "tool" | "length" | "filter" | "other";

export interface CallResult {
  text: string;
  calls: ToolCall[];
  /** Lo que se añade a la conversación (respuesta del modelo, nativa y completa). */
  assistant: Native[];
  /** null = el proveedor no informó uso (queda desconocido; nunca se estima). */
  usage: ApiCallUsage | null;
  finish: FinishReason;
}

/** Trozo que se enseña mientras llega (texto) o una llamada que empieza. */
export type StreamDelta = { type: "text"; text: string } | { type: "tool"; id: string; name: string }
  /** Argumentos escritos hasta ahora (JSON a medias); solo para la vista en vivo. */
  | { type: "args"; index: number; name: string; json: string };

export type ProviderErrorKind = "auth" | "rate" | "server" | "request" | "stream" | "filter" | "length";

/** Error del proveedor con texto ya limpio (sin claves) y acotado. */
export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  constructor(kind: ProviderErrorKind, message: string) {
    super(message);
    this.name = "ProviderError";
    this.kind = kind;
  }
}

export interface StreamParser {
  /** Un evento SSE; devuelve lo que se puede enseñar ya. Lanza `ProviderError` con un error a mitad del stream. */
  feed(ev: SseEvent): StreamDelta[];
  /** Fin del stream: la llamada completa. Lanza si el stream acabó a medias. */
  finish(): CallResult;
}

export interface RequestInput {
  baseUrl: string;
  model: string;
  /** null = sin clave (endpoints locales). */
  key: string | null;
  system: string;
  history: readonly Native[];
  tools: readonly ToolSpec[];
  maxOutputTokens: number;
  /** Solo `maxOutputTokens` explícito del perfil se manda en los protocolos donde es opcional. */
  explicitMaxOutput: boolean;
}

export interface BuiltRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

export interface ProtocolAdapter {
  protocol: ApiProtocol;
  request(input: RequestInput): BuiltRequest;
  parser(): StreamParser;
  user(text: string, images: readonly ImageInput[]): Native[];
  /** Resultados de herramientas de una llamada (en el orden de las llamadas). */
  toolResults(results: readonly ToolOutcome[]): Native[];
}

/** Recorta un texto del proveedor para el chat (sin saltos de más). */
export function clip(text: string, max = 300): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

export const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
export const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : null);

/** Argumentos de una llamada: un objeto JSON o el motivo del rechazo. */
export function parseArgs(raw: string): { args: Record<string, unknown> | null; argsError?: string } {
  const text = raw.trim() === "" ? "{}" : raw;
  try {
    const v: unknown = JSON.parse(text);
    if (isObj(v)) return { args: v };
    return { args: null, argsError: "los argumentos no son un objeto JSON" };
  } catch {
    return { args: null, argsError: "los argumentos no son JSON válido" };
  }
}

/** Mensaje de error de un cuerpo JSON de proveedor (`{error:{message}}`, `{error:"…"}`, `{message}`), o "". */
export function errorBodyMessage(body: string): string {
  try {
    const v: unknown = JSON.parse(body);
    const first = Array.isArray(v) ? v[0] : v;
    if (!isObj(first)) return "";
    const e = first.error;
    if (typeof e === "string") return e;
    if (isObj(e) && typeof e.message === "string") return e.message;
    if (typeof first.message === "string") return first.message;
  } catch {
    // No es JSON: no se repite el cuerpo (podría ser una página HTML entera).
  }
  return "";
}
