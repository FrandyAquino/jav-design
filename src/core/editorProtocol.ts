/**
 * Contrato del WebSocket entre el editor y el servidor: límites y listas cerradas que los dos lados tienen que
 * cumplir igual (el servidor valida, el editor no manda lo que se rechazaría).
 */

const MiB = 1024 * 1024;
export const NATIVE_RENDERER_QUERY = "nativeRenderer";
export const nativeRendererId = (value: unknown): string | null => typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value) ? value : null;

/** `ref` del cliente: solo sirve para emparejar la respuesta, así que corto y sin estructura (o nada). */
export const refOf = (raw: unknown): string | null => (typeof raw === "string" ? raw.slice(0, 64) : null);

/** Tope de un mensaje en el socket (`maxPayload` del servidor): uno mayor cierra la conexión. */
export const MAX_WS_MESSAGE_BYTES = 25 * MiB;

/**
 * Mensaje de `doc:import` ya serializado (spec 024 · D2): el socket corta a 25 MiB **cerrando la conexión**, así que lo
 * que se pase no se envía. 1 MiB de margen cubre `type`, `ref` y `name`.
 */
export const MAX_IMPORT_MESSAGE_BYTES = 24 * MiB;

/** Valores descartados que devuelve `doc:imported` (un `.jav` con miles de valores rotos no da una respuesta enorme). */
export const MAX_IMPORT_DROPPED = 50;

/** Capturas (u otras peticiones) que el servidor puede tener pedidas al editor a la vez. */
export const MAX_PENDING_CAPTURES = 16;

export type DocumentAction = "rename" | "duplicate" | "delete";
/** `doc:rename`, `doc:duplicate`, `doc:delete` → acción. */
export const DOCUMENT_ACTIONS: Readonly<Record<`doc:${DocumentAction}`, DocumentAction>> = { "doc:rename": "rename", "doc:duplicate": "duplicate", "doc:delete": "delete" };

/** Con el hilo trabajando: `queue` lo deja en cola (por defecto en el servidor) e `interrupt` corta el turno y lo envía ya. */
export type Delivery = "queue" | "interrupt";
export const DELIVERIES: readonly Delivery[] = ["queue", "interrupt"];

export type QueueAction = "remove" | "now" | "resume";
export const QUEUE_ACTIONS: readonly QueueAction[] = ["remove", "now", "resume"];

export type GroupRecoveryAction = "resume" | "cancel";
export const GROUP_RECOVERY_ACTIONS: readonly GroupRecoveryAction[] = ["resume", "cancel"];

/** Procesar una imagen en el editor (`assets:process`). */
export type AssetProcessKind = "removeBackground" | "vectorize";
export const ASSET_PROCESS_KINDS: readonly AssetProcessKind[] = ["removeBackground", "vectorize"];

/** Pasos de `web:progress` al importar una web, en orden. */
export type WebImportStep = "launch" | "load" | "settle" | "extract" | "images" | "insert";
export const WEB_IMPORT_STEPS: readonly WebImportStep[] = ["launch", "load", "settle", "extract", "images", "insert"];

// ── Captura en vivo (spec 066 · fase 2, F2-T1). Solo por el WS del editor (`capture:*`); nunca RPC ni MCP (D12). ──

/** Pasos de `capture:progress`, en orden. */
export type CaptureStep = "snapshot" | "convert" | "images" | "insert";
export const CAPTURE_STEPS: readonly CaptureStep[] = Object.freeze(["snapshot", "convert", "images", "insert"]);

/** Región de `capture:take`: «Lo visible» o «Página entera» (D7; «Elemento» llega en la fase 4). */
export type CaptureRegionKind = "viewport" | "page";
export const CAPTURE_REGIONS: readonly CaptureRegionKind[] = Object.freeze(["viewport", "page"]);

/** Retardo de `capture:take` en ms (D9: al instante, 3 s, 5 s). */
export type CaptureDelay = 0 | 3000 | 5000;
export const CAPTURE_DELAYS: readonly CaptureDelay[] = Object.freeze([0, 3000, 5000]);

/**
 * `capture:take` lleva además `componentize: boolean` (spec 066 · D7, F3-T6): agrupar repeticiones en componentes.
 * Ausente = este valor; cualquier cosa que no sea booleana se rechaza. `capture:done` añade `components`.
 */
export const CAPTURE_COMPONENTIZE_DEFAULT = true;

export type CaptureBrowserState = "closed" | "opening" | "open" | "crashed";
export const CAPTURE_BROWSER_STATES: readonly CaptureBrowserState[] = Object.freeze(["closed", "opening", "open", "crashed"]);

/** Aviso de bloqueo de red (D11): `jav` = un puerto del propio Jav; `other` = cualquier otra dirección no permitida. */
export type CaptureBlockKind = "jav" | "other";
export const CAPTURE_BLOCK_KINDS: readonly CaptureBlockKind[] = Object.freeze(["jav", "other"]);

/** Códigos de error de la captura. Al editor solo llegan como los textos fijos de `core/web/captureCopy.ts`. */
export type CaptureErrorCode =
  | "disabled" | "chromeMissing" | "noPage" | "notHttp" | "pageTooBig" | "closedDuring" | "busy"
  | "notOwner" | "otherOwner" | "profileLocked" | "convert" | "tooComplex" | "batch" | "canceled" | "disconnected";
export const CAPTURE_ERROR_CODES: readonly CaptureErrorCode[] = Object.freeze([
  "disabled", "chromeMissing", "noPage", "notHttp", "pageTooBig", "closedDuring", "busy",
  "notOwner", "otherOwner", "profileLocked", "convert", "tooComplex", "batch", "canceled", "disconnected",
]);

// `CAPTURE_LIMITS` ya existe en core/agents/toolLimits.ts (topes de jav_screenshot): este se llama distinto.
export const LIVE_CAPTURE_LIMITS = Object.freeze({
  /** `host + ruta` que se enseña en la barra; nunca query ni fragmento (pueden llevar tokens). */
  urlChars: 512,
  /** Fantasma: JPEG calidad 70, lado mayor ≤ 1280 px, ≤ 1,5 MiB en base64. */
  ghostMaxPx: 1280,
  ghostQuality: 70,
  ghostChars: 1.5 * MiB,
  /** `capture:state` al dueño, como mucho 4 por segundo (se agrupan). */
  stateMinMs: 250,
  /** `capture.json` y `capture-last.json` leídos. */
  settingsBytes: 4096,
  /** «Página entera»: espera acotada a las imágenes diferidas forzadas a `eager`. */
  eagerWaitMs: 2000,
});
