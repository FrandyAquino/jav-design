/**
 * Contrato del WebSocket entre el editor y el servidor: límites y listas cerradas que los dos lados tienen que
 * cumplir igual (el servidor valida, el editor no manda lo que se rechazaría).
 */

/** Estado del archivo correspondiente a la revisión publicada al editor. */
export type DocumentSaveStatus = "pending" | "saved" | "failed";

export interface PresenceScan {
  id: string;
  method: "getNodes" | "searchNodes" | "screenshot";
  phase: "start" | "done" | "error" | "cancelled";
}
export const SCAN_TIMEOUT_MS = 125_000;
export const SCAN_RESULT_MS = 1500;

/** Presencia efímera tras un RPC. Solo el MCP externo nuevo identifica su proceso. */
export interface PresenceEntry {
  sessionId?: string;
  agent: string;
  action: string;
  detail?: string;
  nodeIds: string[];
  docId: string;
  pageId?: string;
  /** Primer frame para clientes antiguos; frameIds contiene los frames exteriores sin repetir. */
  frameId?: string;
  frameIds?: string[];
  frameTargets?: { pageId: string; frameId: string }[];
  scan?: PresenceScan;
  reading?: boolean;
  expiresAt?: number;
}
export type PresenceEvent = { type: "presence"; entry: PresenceEntry };
export const MAX_PRESENCE_ENTRIES = 64;
export const PRESENCE_READ_MS = 8000;
export const PRESENCE_WRITE_MS = 15000;

/** UUID v4 canónico del proceso. Solo correlaciona marcas visuales. */
export function presenceSessionId(value: unknown): string | undefined {
  return typeof value === "string" && value.length === 36
    && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value) ? value : undefined;
}

/** Los espacios de claves son disjuntos incluso si el agente antiguo se llama «mcp:…». */
export function presenceKey(entry: Pick<PresenceEntry, "agent" | "sessionId">): string {
  const id = presenceSessionId(entry.sessionId);
  return id ? `mcp:${id}` : `agent:${entry.agent}`;
}

/** Escrituras directas del diseño que la descarga espera antes de fijar su revisión. */
const documentWrites = new Set([
  "ops", "pen:paste", "pen:images", "undo", "redo", "kit", "variables", "fonts", "library:action",
  "assets:generate", "assets:stockInsert", "assets:icon", "assets:process",
  "agent:revert", "agent:pickVariant", "agent:launch", "web:import", "capture:take",
  "create", "open", "doc:import", "doc:rename", "doc:delete", "doc:trash", "doc:duplicate",
]);

export function isEditorDocumentEdit(type: unknown, body: { action?: unknown; operation?: unknown; keepAlive?: unknown; grants?: unknown; accept?: unknown } = {}) {
  if (typeof type !== "string") return false;
  switch (type) {
    case "capture:decide": return body.accept === true;
    case "history:request": return body.action === "restore";
    case "branch:request": return body.action === "merge";
    case "registry:request": return body.action === "install";
    case "team:request": return body.action === "revert";
    case "plugin:request": return body.action === "run" && Array.isArray(body.grants) && body.grants.includes("design:write");
    case "code:request": return body.operation === "configure" || (body.operation === "run" && body.keepAlive !== true)
      || (body.operation === "session" && body.action === "save");
    default: return documentWrites.has(type);
  }
}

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

/** ¿Cabe este mensaje ya serializado? En UTF-8 cada unidad ocupa de 1 a 3 bytes: solo se codifica lo dudoso. */
export const fitsSocket = (json: string): boolean =>
  json.length * 3 <= MAX_IMPORT_MESSAGE_BYTES || (json.length <= MAX_IMPORT_MESSAGE_BYTES && new TextEncoder().encode(json).byteLength <= MAX_IMPORT_MESSAGE_BYTES);

/** Valores descartados que devuelve `doc:imported` (un `.jav` con miles de valores rotos no da una respuesta enorme). */
export const MAX_IMPORT_DROPPED = 50;

/** Capturas (u otras peticiones) que el servidor puede tener pedidas al editor a la vez. */
export const MAX_PENDING_CAPTURES = 16;

export type DocumentAction = "rename" | "duplicate" | "delete" | "trash" | "reveal";
export const DOCUMENT_ACTIONS: Readonly<Record<`doc:${DocumentAction}`, DocumentAction>> = {
  "doc:rename": "rename", "doc:duplicate": "duplicate", "doc:delete": "delete", "doc:trash": "trash", "doc:reveal": "reveal",
};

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
export type CaptureStep = "prepare" | "snapshot" | "convert" | "images" | "insert";
export const CAPTURE_STEPS: readonly CaptureStep[] = Object.freeze(["prepare", "snapshot", "convert", "images", "insert"]);

/**
 * Región de `capture:take`: «Lo visible», «Página entera» (D7) o «Elemento» (fase 4, F4-T4: solo en la vista
 * integrada del escritorio y con algo elegido; el servidor rechaza `element` sin elemento).
 */
export type CaptureRegionKind = "viewport" | "page" | "element";
export const CAPTURE_REGIONS: readonly CaptureRegionKind[] = Object.freeze(["viewport", "page", "element"]);

/** Retardo de `capture:take` en ms (D9: al instante, 3 s, 5 s). */
export type CaptureDelay = 0 | 3000 | 5000;
export const CAPTURE_DELAYS: readonly CaptureDelay[] = Object.freeze([0, 3000, 5000]);

/**
 * `capture:take` lleva además `componentize: boolean` (spec 066 · D7, F3-T6): agrupar repeticiones en componentes.
 * Ausente = este valor; cualquier cosa que no sea booleana se rechaza. `capture:done` añade `components`.
 */
export const CAPTURE_COMPONENTIZE_DEFAULT = true;

/**
 * Resultado de `capture:take` (campo `output`): capas editables (por defecto) o una imagen fija de la misma región
 * («Como imagen»). Ausente = `layers`; cualquier otro valor se rechaza.
 */
export type CaptureOutput = "layers" | "image";
export const CAPTURE_OUTPUTS: readonly CaptureOutput[] = Object.freeze(["layers", "image"]);

export type CaptureBrowserState = "closed" | "opening" | "open" | "crashed";
export const CAPTURE_BROWSER_STATES: readonly CaptureBrowserState[] = Object.freeze(["closed", "opening", "open", "crashed"]);

/** Aviso de bloqueo de red (D11): `jav` = un puerto del propio Jav; `other` = cualquier otra dirección no permitida. */
export type CaptureBlockKind = "jav" | "other";
export const CAPTURE_BLOCK_KINDS: readonly CaptureBlockKind[] = Object.freeze(["jav", "other"]);

/** Códigos de error de la captura. Al editor solo llegan como los textos fijos de `core/web/captureCopy.ts`. */
export type CaptureErrorCode =
  | "disabled" | "chromeMissing" | "noPage" | "notHttp" | "pageTooBig" | "closedDuring" | "busy"
  | "notOwner" | "otherOwner" | "profileLocked" | "convert" | "tooComplex" | "batch" | "canceled" | "timeout" | "stale" | "disconnected"
  | "noEmbed";
export const CAPTURE_ERROR_CODES: readonly CaptureErrorCode[] = Object.freeze([
  "disabled", "chromeMissing", "noPage", "notHttp", "pageTooBig", "closedDuring", "busy",
  "notOwner", "otherOwner", "profileLocked", "convert", "tooComplex", "batch", "canceled", "timeout", "stale", "disconnected",
  "noEmbed",
]);

/**
 * Por qué el servidor cierra una propuesta de página parcial (`capture:proposalClosed.reason`): se acabó el tiempo de
 * decisión, o la vista/destino/dueño cambió. Escape en la vista nativa también notifica el descarte manual al editor.
 */
export type CaptureProposalCloseReason = "expired" | "stale" | "canceled";
export const CAPTURE_PROPOSAL_CLOSE_REASONS: readonly CaptureProposalCloseReason[] = Object.freeze(["expired", "stale", "canceled"]);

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

// ── Vista integrada del escritorio (spec 066 · fase 4, F4-T4). Solo por el WS del editor y solo para el socket del
// renderer nativo; nunca RPC ni MCP (D12, C9). ──
//
//   capture:viewRect {x, y, w, h}                 sin respuesta (≤ 1 por fotograma en el editor; el servidor reenvía
//                                                 el último cada `viewRectMs`; w = h = 0 → vista oculta)
//   capture:navigate {ref, url} · capture:nav {ref, op}   → capture:navigated {ref, ok, blocked?} (se fija aquí)
//   capture:pick {ref}                            → capture:picked {ref, ok, label?: "{etiqueta} · {w}×{h}"};
//                                                   `capture:cancel {ref}` con el mismo `ref` cancela la elección
//   capture:device {ref, device}                  → capture:deviceChanged {ref, ok} (se fija aquí)
//   capture:openFolder {ref}                      → capture:folder {ref, ok, label?}
//   capture:state gana {source, embedded, canBack, canForward, picked, devtools} cuando el servidor tiene puente
//   capture:opened gana `notice` (texto fijo) si el renderer nativo no tiene vista integrada
//   capture:open {embedded: true} (frame web del lienzo): sin vista integrada responde `noEmbed` y no abre nada

// ── Navegador integrado (spec 066 · «Navegador integrado», tras la fase 4). Mismo canal y mismas reglas: solo el WS
// del editor, campo a campo, firmado «Tú»; nunca RPC, MCP ni `ImportWebResult` (C8). ──
//
//   capture:search {ref, query}                   → capture:navigated {ref, ok, blocked?}. El servidor construye la URL
//                                                   con el buscador de los ajustes (`core/web/captureSearch.ts`).
//   capture:history {ref}                         → capture:history {ref, ok, entries: CaptureHistoryEntry[]}
//   capture:historyDelete {ref, id} | {ref, all: true} → capture:history {ref, ok, entries}
//   capture:parent {ref, levels?}                 → capture:picked {ref, ok, label?, path?}: sube `levels` niveles
//                                                   (1 si falta; entero de 1 a `pathDepth`) desde el elegido, hasta la
//                                                   primera miga disponible (en el inspector avanzado, `html`)
//   capture:parent {ref, targetKey} selecciona esa miga o hijo verificado. {action:"body"} elige el body principal.
//   {action:"children",targetKey} enumera hasta 32 hijos. {action:"clear"} limpia la inspección.
//   capture:state.inspection y capture:picked conservan la ruta de la hoja y activeKey en la vista nativa.
//   Sin claves, un adaptador anterior conserva la ruta de etiquetas que acaba en el elegido.
//   capture:saveSettings gana `engine` (lista cerrada) y `capture:settings` lo devuelve en `settings.engine`
//   capture:state gana {loading, loadError} con la vista integrada (`loadError` de `CAPTURE_LOAD_ERRORS` o null)

/** Fallo al cargar la página de la vista integrada: sin conexión a internet o cualquier otro. */
export type CaptureLoadError = "offline" | "failed";
export const CAPTURE_LOAD_ERRORS: readonly CaptureLoadError[] = Object.freeze(["offline", "failed"]);

/** Fuente del navegador de captura de un socket. */
export type CaptureSourceName = "headed" | "desktop";
export const CAPTURE_SOURCES: readonly CaptureSourceName[] = Object.freeze(["headed", "desktop"]);

/** Atrás, adelante y recargar de la vista integrada. */
export const CAPTURE_READINESS_PHASES = ["loading", "settling", "ready", "partial", "failed", "stopped", "empty"] as const;
export const CAPTURE_READINESS_REASONS = ["policy", "jav", "offline", "tls", "timeout", "http", "renderer", "network", "resources"] as const;
export type CaptureReadinessReason = typeof CAPTURE_READINESS_REASONS[number];
export interface CaptureReadiness {
  phase: typeof CAPTURE_READINESS_PHASES[number];
  generation: number;
  usable: boolean;
  pending: number;
  failed: number;
  reason?: CaptureReadinessReason;
  status?: number;
}

export function parseCaptureReadiness(value: unknown): CaptureReadiness | null {
  if (!value || typeof value !== "object") return null;
  const r = value as Record<string, unknown>;
  const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  if (!CAPTURE_READINESS_PHASES.includes(r.phase as CaptureReadiness["phase"]) || typeof r.usable !== "boolean" ||
      !count(r.generation) || !count(r.pending) || r.pending > 65535 || !count(r.failed) || r.failed > 65535 ||
      (r.reason !== undefined && !CAPTURE_READINESS_REASONS.includes(r.reason as CaptureReadinessReason)) ||
      (r.status !== undefined && (!count(r.status) || r.status < 400 || r.status > 599))) return null;
  return { phase: r.phase as CaptureReadiness["phase"], generation: r.generation, usable: r.usable, pending: r.pending, failed: r.failed,
    ...(r.reason !== undefined ? { reason: r.reason as CaptureReadinessReason } : {}), ...(r.status !== undefined ? { status: r.status } : {}) };
}
export type CaptureNavOp = "back" | "forward" | "reload" | "stop";
export const CAPTURE_NAV_OPS: readonly CaptureNavOp[] = Object.freeze(["back", "forward", "reload", "stop"]);

/** Aviso de `capture:opened` cuando el renderer nativo no tiene puente y se usa Chrome con ventana (se fija aquí). */
export const CAPTURE_EMBED_UNAVAILABLE = "La vista integrada no está disponible; se usará una ventana de Chrome.";

/** Deshacer o Rehacer cuyo resultado aún no se ha visto en esta ventana. */
export const TRAVEL_LOST = "No se confirmó Deshacer: espera a ver el documento y vuelve a pegar.";

/** Identidad opaca de una miga del inspector nativo; solo se usa con el socket dueño. */
export const isInspectionKey = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);

/** Proyección efímera, exclusiva del editor dueño; los identificadores del navegador nunca salen de la sesión. */
export interface CaptureInspection {
  /** Índice del último ancla antes de los antepasados omitidos de una ruta profunda. */
  omittedAfter?: number;
  path: string[];
  keys: string[];
  activeKey: string;
  label: string;
  locked: boolean;
}

export const DESKTOP_CAPTURE_LIMITS = Object.freeze({
  /** Reenvío del último `capture:viewRect` al escritorio. */
  viewRectMs: 16,
  /** Coordenadas del rectángulo de la vista (px CSS del editor). */
  viewRectMax: 100_000,
  /** URL de `capture:navigate`. */
  urlChars: 2048,
  /** Etiqueta HTML del elemento elegido (`[a-z0-9-]`). */
  tagChars: 32,
  /** Niveles de la ruta de `capture:picked` (y tope de `levels` de `capture:parent`). */
  pathDepth: 32,
  /** Nombre de la carpeta abierta (una línea). */
  folderLabelChars: 60,
});
