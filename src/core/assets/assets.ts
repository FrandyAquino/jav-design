// Contrato de la generación de assets con IA (spec 034). Puro: lo comparten el servidor (adaptadores, trabajos,
// RPC) y el editor (diálogos, placeholders). Los textos de terceros y los prompts son datos: se limpian aquí y los
// enlaces de atribución los construye Jav, nunca se copian de una respuesta.

export type AssetProviderId = "local" | "openai";
export type AssetJobKind = "image" | "stock" | "icon" | "removeBackground" | "vectorize";
export type AssetSize = "square" | "landscape" | "portrait";
export type IconStyle = "outline" | "filled";
export type VectorDetail = "low" | "medium" | "high";

export const ASSET_PROVIDER_IDS: readonly AssetProviderId[] = ["local", "openai"];
export const ASSET_JOB_KINDS: readonly AssetJobKind[] = ["image", "stock", "icon", "removeBackground", "vectorize"];
export const ASSET_SIZE_IDS: readonly AssetSize[] = ["square", "landscape", "portrait"];
export const ICON_STYLES: readonly IconStyle[] = ["outline", "filled"];
export const VECTOR_DETAILS: readonly VectorDetail[] = ["low", "medium", "high"];

/** Píxeles por formato y proveedor (OpenAI solo admite estos tres tamaños). */
export const ASSET_SIZES: Record<AssetSize, Record<AssetProviderId, readonly [number, number]>> = {
  square: { local: [1024, 1024], openai: [1024, 1024] },
  landscape: { local: [1216, 832], openai: [1536, 1024] },
  portrait: { local: [832, 1216], openai: [1024, 1536] },
};

export const ASSET_LIMITS = {
  promptChars: 1000,
  queryChars: 100,
  iconPromptChars: 300,
  /** Bytes de una imagen recibida (generada, foto o resultado del puente). */
  imageBytes: 5_242_880,
  /** Lo que admite el canvas para una imagen pegada; el editor recomprime por encima. */
  canvasBytes: 3_145_728,
  maxSide: 4096,
  maxPixels: 16_777_216,
  /** JSON de búsquedas y metadatos. */
  jsonBytes: 524_288,
  /** JSON de una generación (lleva la imagen en base64). */
  generationJsonBytes: 12_582_912,
  thumbBytes: 307_200,
  perPage: 12,
  headersMs: 10_000,
  localMs: 180_000,
  cloudMs: 90_000,
  stockMs: 20_000,
  iconMs: 300_000,
  processMs: 60_000,
  maxJobs: 4,
  cloudPerHour: 20,
  cloudPerHourChat: 6,
  unsplashPerHour: 45,
} as const;

export type AssetErrorCode =
  | "disabled" | "notConfigured" | "busy" | "rate" | "auth" | "rejected" | "provider" | "timeout" | "tooBig"
  | "badImage" | "network" | "canceled" | "notFound" | "forbidden" | "editor" | "model" | "target" | "agentQuit";

/** Catálogo fijo (§ Copy de errores). Nunca se añade el cuerpo de una respuesta del proveedor. */
export const ASSET_MESSAGES: Record<AssetErrorCode, string> = {
  disabled: "La generación de assets está desactivada (JAV_ASSETS=0).",
  notConfigured: "Ese proveedor no está configurado; añádelo en Ajustes › Proveedores de imágenes.",
  busy: "Ya hay una generación de este tipo en curso; espera o cancélala.",
  rate: "Has llegado al límite de usos por esta hora; prueba más tarde.",
  auth: "El proveedor rechazó la clave; revísala en Ajustes › Proveedores de imágenes.",
  rejected: "El proveedor rechazó la petición; revisa la descripción o el tamaño.",
  provider: "El proveedor respondió algo que Jav no acepta.",
  timeout: "El proveedor tardó demasiado.",
  tooBig: "La imagen es demasiado grande.",
  badImage: "La respuesta no es una imagen PNG, JPEG, GIF o WebP válida.",
  network: "No se pudo conectar con el proveedor.",
  canceled: "Generación cancelada.",
  notFound: "La capa ya no existe.",
  // Las guardas usan sus propios textos (ASSET_CHAT_MESSAGE, ASSET_GROUP_MESSAGE, READ_ONLY_MESSAGE).
  forbidden: "No tienes permiso para hacer esto.",
  editor: "Abre el editor para procesar imágenes.",
  model: "Instala el modelo con `npm run models:bg` y recarga.",
  target: "Solo se procesan imágenes guardadas en Jav.",
  agentQuit: "El agente terminó sin entregar el icono.",
};

export const ASSET_CHAT_MESSAGE =
  "Este agente no tiene permiso para generar imágenes ni buscar fotos; actívalo en Permisos › Imágenes con IA y fotos.";
export const ASSET_GROUP_MESSAGE = "Los agentes en paralelo no pueden generar imágenes ni buscar fotos.";

/**
 * Error con código del catálogo. `message` es siempre un texto de Jav: el del catálogo o, solo para `forbidden`,
 * el texto de la guarda que se pase en `detail`. Nada que venga del proveedor.
 */
export class AssetError extends Error {
  readonly code: AssetErrorCode;
  constructor(code: AssetErrorCode, detail?: string) {
    super(code === "forbidden" && detail ? detail : ASSET_MESSAGES[code]);
    this.name = "AssetError";
    this.code = code;
  }
}

export function isAssetError(e: unknown): e is AssetError {
  return e instanceof AssetError;
}

const BREAKS = /[\r\n\t\v\f\u0085\u2028\u2029]+/g;
const INVISIBLE = /[\p{Cc}\p{Cf}]+/gu;

/** NFC, sin \p{Cc}\p{Cf} (saltos → espacio), recortado; lanza AssetError("rejected") si vacío o > max. */
export function cleanPrompt(raw: unknown, max: number): string {
  if (typeof raw !== "string") throw new AssetError("rejected");
  // Tope previo (en bruto) para no normalizar megas de texto.
  if (raw.length > max * 4 + 64) throw new AssetError("rejected");
  const s = raw.normalize("NFC").replace(BREAKS, " ").replace(INVISIBLE, "").replace(/ {2,}/g, " ").trim();
  if (!s || [...s].length > max) throw new AssetError("rejected");
  return s;
}

/** Encaja en max×max sin agrandar; enteros ≥ 1. */
export function assetBox(pixelWidth: number, pixelHeight: number, max = 480): { width: number; height: number } {
  const w = Number.isFinite(pixelWidth) && pixelWidth > 0 ? pixelWidth : max;
  const h = Number.isFinite(pixelHeight) && pixelHeight > 0 ? pixelHeight : max;
  const scale = Math.min(1, max / w, max / h);
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

export const UNSPLASH_UTM = "utm_source=jav_design&utm_medium=referral" as const;
export const UNSPLASH_HOME = `https://unsplash.com/?${UNSPLASH_UTM}`;
export const UNSPLASH_USERNAME_RE = /^[A-Za-z0-9_]{1,64}$/;

/** Perfil del fotógrafo construido por Jav (nunca `user.links.html`); username raro → portada. */
export function unsplashProfileUrl(username: string | null): string {
  return typeof username === "string" && UNSPLASH_USERNAME_RE.test(username)
    ? `https://unsplash.com/@${username}?${UNSPLASH_UTM}`
    : UNSPLASH_HOME;
}

export interface StockPhoto {
  photoId: string;
  description: string;
  photographer: string;
  username: string | null;
  profileUrl: string;
  width: number;
  height: number;
  color: string | null;
}

export interface ProviderStatus {
  available: boolean;
  label: string;
  reason?: string;
  /** Solo el local: su origen (sin claves; es una dirección de este equipo). */
  origin?: string;
}

export interface AssetProvidersStatus {
  enabled: boolean;
  local: ProviderStatus;
  openai: ProviderStatus;
  unsplash: ProviderStatus;
  backgroundModel: ProviderStatus;
}

export interface AssetJobView {
  /** "a" + 12 hex */
  id: string;
  kind: AssetJobKind;
  docId: string;
  pageId: string;
  /** null = raíz de la página */
  parentId: string | null;
  /** procesos y «sustituir»: la imagen sobre la que va */
  targetId: string | null;
  /** null si targetId (se mide el nodo) */
  box: { x: number; y: number; width: number; height: number } | null;
  step: "queued" | "model" | "running";
  /** 0…1 o null (indeterminado) */
  progress: number | null;
  /** firma, una línea ≤ 60 («Tú», «Nova · Diseñador», «Claude») */
  by: string;
  startedAt: number;
}

export const ASSET_JOB_ID_RE = /^a[0-9a-f]{12}$/;

export const ASSET_JOB_TEXT: Record<AssetJobKind, string> = {
  image: "Generando imagen…",
  stock: "Descargando foto…",
  icon: "Dibujando icono…",
  removeBackground: "Quitando fondo…",
  vectorize: "Vectorizando…",
};

export const ASSET_BATCH_LABEL: Record<AssetJobKind, string> = {
  image: "Generar imagen",
  stock: "Insertar foto de Unsplash",
  icon: "Generar icono",
  removeBackground: "Quitar fondo",
  vectorize: "Vectorizar",
};

const NODE_NAME_MAX = 60;
const STOCK_PREFIX = "Foto de ";
const STOCK_SUFFIX = " en Unsplash";

/** «Foto de X en Unsplash», una línea, ≤ 60 (el nombre se recorta con «…»). */
export function stockNodeName(photographer: string): string {
  const room = NODE_NAME_MAX - STOCK_PREFIX.length - STOCK_SUFFIX.length;
  let name = oneLine(typeof photographer === "string" ? photographer : "", 200);
  if (!name) return "Foto de Unsplash";
  if ([...name].length > room) name = `${[...name].slice(0, room - 1).join("").trimEnd()}…`;
  return `${STOCK_PREFIX}${name}${STOCK_SUFFIX}`;
}

export const GENERATED_IMAGE_NAME = "Imagen generada" as const;

/** Texto de una línea acotado. Copia local de `agents/variants.ts · oneLine` para que el worker del editor no arrastre zod ni el resto de core. */
function oneLine(raw: string, max: number): string {
  return raw
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ")
    .replace(/[«»]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}
