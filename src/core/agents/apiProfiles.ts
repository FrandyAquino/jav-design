/**
 * Proveedores por API del chat (Sprint 7 · requisito 3): perfiles que la persona configura en el editor
 * (Gemini, OpenRouter, endpoints compatibles con OpenAI o con Anthropic y OpenAI Responses). Puro: contrato,
 * validación de lo que llega del editor y la vista sin secretos. La clave nunca forma parte de un perfil ni de
 * la vista: vive solo en el almacén privado del servidor (`server/agents/api/profileStore.ts`).
 */
import { BAD_PORTS, JAV_FIXED_PORTS, hostClass, isLocalhostName } from "../web/urlPolicy.ts";

/** Formato de la petición: decide la ruta, las cabeceras, el cuerpo y cómo se lee el stream. */
export type ApiProtocol = "openai-chat" | "openai-responses" | "anthropic" | "gemini";

/** Tipo de perfil que elige la persona; cada uno fija su protocolo y su URL base por defecto. */
export type ApiKind = "gemini" | "openrouter" | "openai-responses" | "openai-compatible" | "anthropic-compatible";

export interface ApiKindInfo {
  id: ApiKind;
  label: string;
  protocol: ApiProtocol;
  /** URL base por defecto (la persona puede cambiarla). */
  baseUrl: string;
  /** Modelo de ejemplo para el campo de texto (nunca se elige solo). */
  modelHint: string;
  /** Cómo se autentica (para la ayuda del formulario). */
  auth: string;
}

export const API_KINDS: readonly ApiKindInfo[] = [
  { id: "gemini", label: "Google Gemini", protocol: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta", modelHint: "gemini-3-pro", auth: "x-goog-api-key" },
  { id: "openrouter", label: "OpenRouter", protocol: "openai-chat", baseUrl: "https://openrouter.ai/api/v1", modelHint: "anthropic/claude-sonnet-5-5", auth: "Bearer" },
  { id: "openai-responses", label: "OpenAI (Responses)", protocol: "openai-responses", baseUrl: "https://api.openai.com/v1", modelHint: "gpt-6.1-sol", auth: "Bearer" },
  { id: "openai-compatible", label: "Compatible con OpenAI (Chat Completions)", protocol: "openai-chat", baseUrl: "http://127.0.0.1:11434/v1", modelHint: "qwen3-coder", auth: "Bearer" },
  { id: "anthropic-compatible", label: "Compatible con Anthropic (Messages)", protocol: "anthropic", baseUrl: "https://api.anthropic.com/v1", modelHint: "claude-sonnet-5-5", auth: "x-api-key" },
];

export const kindInfo = (kind: ApiKind): ApiKindInfo => API_KINDS.find((k) => k.id === kind)!;
const isKind = (x: unknown): x is ApiKind => typeof x === "string" && API_KINDS.some((k) => k.id === x);

/** Perfil guardado (sin clave). */
export interface ApiProfile {
  /** `p-` + 10 [a-z0-9]: lo genera el servidor. Va en `settings.model` de los hilos `api`. */
  id: string;
  label: string;
  kind: ApiKind;
  /** URL base normalizada (sin barra final, sin query ni fragmento). */
  baseUrl: string;
  /** Modelo tal como lo espera el proveedor (texto libre acotado). */
  model: string;
  /** Ventana de contexto que indica la persona (solo para el medidor); ausente = desconocida. */
  contextTokens?: number;
  /** Tope de salida por llamada (Anthropic lo exige); ausente = `DEFAULT_MAX_OUTPUT`. */
  maxOutputTokens?: number;
}

/** Destino de la conexión, para mostrarlo en Ajustes y para la política de red del servidor. */
export interface ApiDestination {
  /** `loopback` = este equipo (http o https); `remote` = Internet (solo https). */
  kind: "loopback" | "remote";
  /** host[:puerto] tal como se conecta (sin ruta). */
  host: string;
  scheme: "http" | "https";
}

/** Lo que ve el editor: el perfil, su destino y si hay clave (nunca la clave). */
export interface ApiProfileView extends ApiProfile {
  destination: ApiDestination;
  keyConfigured: boolean;
}

export const API_PROFILE_ID = /^p-[a-z0-9]{10}$/;
export const MAX_API_PROFILES = 20;
export const API_LABEL_MAX = 40;
export const API_MODEL_MAX = 120;
export const API_URL_MAX = 300;
/** Claves: ASCII imprimible sin espacios. La mayoría miden 30–200; se admite margen. */
export const API_KEY_RE = /^[\x21-\x7e]{8,512}$/;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,119}$/;
const LABEL_RE = /^[\p{L}\p{N}][\p{L}\p{N} ._()'+-]{0,39}$/u;
export const DEFAULT_MAX_OUTPUT = 16_000;

/** Textos fijos: nunca repiten lo que escribió la persona (podría ser una clave pegada en el campo equivocado). */
export const API_MESSAGES = {
  invalid: "Los datos del proveedor no son válidos.",
  kind: "Elige un tipo de proveedor.",
  label: "El nombre debe tener entre 1 y 40 letras, números o espacios.",
  model: "Escribe el modelo tal como lo llama el proveedor (letras, números y . _ : / @ + -; máx. 120).",
  url: "La URL base debe empezar por https:// (o http:// solo en este equipo, como http://127.0.0.1:11434/v1).",
  urlCredentials: "La URL no puede llevar usuario ni contraseña; la clave va en su campo.",
  urlQuery: "La URL base no puede llevar parámetros (?…) ni fragmentos (#…).",
  urlHttp: "Por Internet solo se admite https://. http:// solo vale para este equipo (localhost o 127.0.0.1).",
  urlPort: "Ese puerto no es válido para un proveedor.",
  urlJav: "Esa dirección es la del propio Jav Design; usa el puerto de tu servidor de modelos.",
  urlHost: "Esa dirección no está permitida (red local, 0.0.0.0 o reservada). Usa este equipo o un servidor https de Internet.",
  key: "La clave no tiene un formato válido (sin espacios, entre 8 y 512 caracteres).",
  keyRequired: "Este proveedor requiere una clave.",
  tooMany: `Máximo ${MAX_API_PROFILES} proveedores.`,
  missing: "Ese proveedor ya no existe.",
  numbers: "La ventana de contexto y el tope de salida deben ser números enteros positivos.",
} as const;

/** Error de validación con texto fijo de Jav. */
export class ApiProfileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApiProfileError";
  }
}

/**
 * Valida una URL base. Pura (sin DNS): https a cualquier nombre o IP pública; http solo a este equipo
 * (localhost o loopback literal). Sin credenciales, query ni fragmento, sin puertos de Jav en loopback ni
 * puertos «malos». La resolución DNS (que un nombre público no apunte a la red local) la repite el servidor
 * en cada conexión.
 */
export function parseEndpoint(raw: unknown, javPorts: ReadonlySet<number> = new Set()): { url: string; destination: ApiDestination } {
  if (typeof raw !== "string") throw new ApiProfileError(API_MESSAGES.url);
  const s = raw.trim();
  if (!s || s.length > API_URL_MAX) throw new ApiProfileError(API_MESSAGES.url);
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    throw new ApiProfileError(API_MESSAGES.url);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new ApiProfileError(API_MESSAGES.url);
  if (url.username || url.password) throw new ApiProfileError(API_MESSAGES.urlCredentials);
  if (url.search || url.hash || s.includes("?") || s.includes("#")) throw new ApiProfileError(API_MESSAGES.urlQuery);
  const host = url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname;
  const cls = isLocalhostName(host) ? "loopback" : hostClass(url.hostname);
  const loopback = cls === "loopback";
  if (cls !== null && cls !== "loopback" && cls !== "public") throw new ApiProfileError(API_MESSAGES.urlHost);
  if (!loopback && url.protocol !== "https:") throw new ApiProfileError(API_MESSAGES.urlHttp);
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  if (!Number.isInteger(port) || port < 1 || port > 65535 || BAD_PORTS.has(port)) throw new ApiProfileError(API_MESSAGES.urlPort);
  if (loopback && (javPorts.has(port) || JAV_FIXED_PORTS.includes(port))) throw new ApiProfileError(API_MESSAGES.urlJav);
  const path = url.pathname.replace(/\/+$/, "");
  return {
    url: `${url.protocol}//${url.host}${path}`,
    destination: { kind: loopback ? "loopback" : "remote", host: url.host, scheme: url.protocol === "https:" ? "https" : "http" },
  };
}

/** Lo que manda el editor para crear o editar un perfil. `key`: ausente/vacía = no tocar, `null` = borrar. */
export interface ApiProfilePatch {
  id?: string;
  label: string;
  kind: ApiKind;
  baseUrl: string;
  model: string;
  contextTokens?: number;
  maxOutputTokens?: number;
  key?: string | null;
}

const posInt = (x: unknown, max: number): number | undefined => {
  if (x === undefined || x === null || x === "") return undefined;
  const n = typeof x === "string" ? Number(x) : x;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > max) throw new ApiProfileError(API_MESSAGES.numbers);
  return n;
};

/** Valida campo a campo lo que llega del editor (no toca nada; la URL la normaliza `parseEndpoint`). */
export function parseProfilePatch(raw: unknown, javPorts: ReadonlySet<number> = new Set()): ApiProfilePatch {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new ApiProfileError(API_MESSAGES.invalid);
  const r = raw as Record<string, unknown>;
  const own = (k: string) => (Object.prototype.hasOwnProperty.call(r, k) ? r[k] : undefined);
  const id = own("id");
  if (id !== undefined && (typeof id !== "string" || !API_PROFILE_ID.test(id))) throw new ApiProfileError(API_MESSAGES.missing);
  const kind = own("kind");
  if (!isKind(kind)) throw new ApiProfileError(API_MESSAGES.kind);
  const label = typeof own("label") === "string" ? (own("label") as string).replace(/\s+/g, " ").trim() : "";
  if (!LABEL_RE.test(label)) throw new ApiProfileError(API_MESSAGES.label);
  const model = typeof own("model") === "string" ? (own("model") as string).trim() : "";
  if (!MODEL_RE.test(model)) throw new ApiProfileError(API_MESSAGES.model);
  const { url } = parseEndpoint(own("baseUrl"), javPorts);
  const key = own("key");
  let parsedKey: string | null | undefined;
  if (key === null) parsedKey = null;
  else if (key === undefined) parsedKey = undefined;
  else if (typeof key !== "string") throw new ApiProfileError(API_MESSAGES.key);
  else if (!key.trim()) parsedKey = undefined;
  else if (!API_KEY_RE.test(key.trim())) throw new ApiProfileError(API_MESSAGES.key);
  else parsedKey = key.trim();
  const contextTokens = posInt(own("contextTokens"), 10_000_000);
  const maxOutputTokens = posInt(own("maxOutputTokens"), 1_000_000);
  return {
    ...(typeof id === "string" ? { id } : {}),
    label,
    kind,
    baseUrl: url,
    model,
    ...(contextTokens ? { contextTokens } : {}),
    ...(maxOutputTokens ? { maxOutputTokens } : {}),
    ...(parsedKey !== undefined ? { key: parsedKey } : {}),
  };
}

/** Perfil guardado leído del disco: lo que no cumple se descarta (null). */
export function cleanProfile(raw: unknown, javPorts: ReadonlySet<number> = new Set()): ApiProfile | null {
  try {
    const p = parseProfilePatch(raw, javPorts);
    if (!p.id) return null;
    const { key: _key, ...profile } = p;
    return profile as ApiProfile;
  } catch {
    return null;
  }
}

/** Vista para el editor. `keyConfigured` lo decide el servidor. */
export function profileView(p: ApiProfile, keyConfigured: boolean): ApiProfileView {
  return { ...p, destination: parseEndpoint(p.baseUrl).destination, keyConfigured };
}

/** Los endpoints compatibles pueden usar autenticación externa o no requerir clave, también por HTTPS. */
export function profileUsable(view: Pick<ApiProfileView, "kind" | "destination" | "keyConfigured">): boolean {
  return view.keyConfigured || view.destination.kind === "loopback" || view.kind === "openai-compatible" || view.kind === "anthropic-compatible";
}

/** «openrouter.ai · HTTPS» / «Este equipo · 127.0.0.1:11434 · HTTP». */
export function destinationLabel(d: ApiDestination): string {
  return d.kind === "loopback" ? `Este equipo · ${d.host} · ${d.scheme.toUpperCase()}` : `${d.host} · ${d.scheme.toUpperCase()}`;
}

/** Vista recibida por el editor, campo a campo (lo que sobre no entra). null si no es válida. */
export function parseProfileView(raw: unknown): ApiProfileView | null {
  if (!raw || typeof raw !== "object") return null;
  const { key: _key, ...r } = raw as Record<string, unknown>;
  const profile = cleanProfile(r);
  if (!profile) return null;
  try {
    return profileView(profile, r.keyConfigured === true);
  } catch {
    return null;
  }
}
