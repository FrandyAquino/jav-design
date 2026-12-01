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
