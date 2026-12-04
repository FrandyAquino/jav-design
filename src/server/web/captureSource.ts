/**
 * Contrato de las fuentes de captura (spec 066 · D1, D5; F1-T1). Solo tipos y constantes: ninguna lógica.
 *
 * Una `CaptureSource` controla un navegador y devuelve los bytes crudos de una captura (`RawCapture`); el resto del
 * pipeline (worker → `parseWebTree` → `webImportOp` → imágenes → fuentes → un `batch`) es el mismo para todas las
 * fuentes. En la fase 1 solo existe `HeadlessUrlSource`, que **es** `importer.ts` por dentro: el contrato público
 * `WebImporter.capture(req) → WebCapture` (`types.ts`) no cambia y nada de este archivo llega a editor, RPC ni MCP.
 *
 * Todo lo que trae una `RawCapture` es **dato hostil** (lo produce un navegador que ejecuta una página que no
 * controlamos): ni el snapshot ni la respuesta del ayudante se escriben en disco ni en el registro (C2).
 */
import { SNAPSHOT_LIMITS } from "../../core/web/snapshot/snapshotTypes.ts";

export type CaptureSourceKind = "headless" | "headed" | "desktop" | "extension";

/** Qué se captura. En vivo, `"viewport"` por defecto (D7). Selector y caja los valida quien los recibe. */
export type CaptureRegion =
  | "viewport"
  | "page"
  | { selector: string }
  | { rect: { x: number; y: number; w: number; h: number } };

export interface LiveCaptureRequest {
  region: CaptureRegion;
  /** Cuenta atrás para capturar hover y foco (fase 2). */
  delayMs?: 0 | 3000 | 5000;
  /** `Animation.setPlaybackRate 0` durante la captura (fase 2). */
  freezeAnimations?: boolean;
}

/** Pasos de la captura en vivo (fase 2). El importador por URL sigue con `WEB_IMPORT_STEPS` de 025. */
export type CaptureStep = "snapshot" | "convert" | "images" | "insert";

export interface RawCapture {
  /** Bytes crudos de la respuesta de `DOMSnapshot.captureSnapshot` (≤ `SNAPSHOT_LIMITS.maxBytes`). Se transfieren al worker. */
  snapshot: Uint8Array;
  /** JSON del ayudante del mundo aislado (≤ `SNAPSHOT_LIMITS.maxHelperChars`). */
  helper: string;
  /** PNG de la región (fases 2+; en la fase 1 solo lo piden los bancos). */
  screenshot?: Uint8Array;
  /** Por URL, lo que la página ya cargó (nunca una petición nueva). */
  resources: Map<string, { bytes: Uint8Array; contentType: string }>;
  viewport: { w: number; h: number; dpr: number; scrollX: number; scrollY: number };
}

export interface CaptureSource {
  readonly kind: CaptureSourceKind;
  capture(req: LiveCaptureRequest, hooks: { onStep?: (s: CaptureStep) => void; signal?: AbortSignal }): Promise<RawCapture>;
}

/** Extractor del importador (D5). `auto` = v2 con reserva a v1 en la misma pestaña; `v2` sin reserva (bancos). */
export type ExtractorMode = "v1" | "v2" | "auto";
export const EXTRACTOR_MODES: readonly ExtractorMode[] = Object.freeze(["v1", "v2", "auto"]);
/** `JAV_WEB_EXTRACTOR` sin definir o desconocido (lo lee solo `main.ts`, del entorno del servidor). */
export const DEFAULT_EXTRACTOR_MODE: ExtractorMode = "auto";

/**
 * Motivos de la reserva a v1 (D5), catálogo **cerrado**. Solo el código va a la consola del servidor y a los
 * informes de `bench`/`check`; nunca a `ImportWebResult` ni con texto de la página.
 * - `disabled`: v2 no se intenta en esta captura aunque el modo lo permita (el caso concreto lo fija F1-T9).
 * - `tooManyElements`: el sondeo pasa de `SNAPSHOT_LIMITS.maxElements`; no se pide el snapshot.
 * - `preferV1`: solo en `auto`, el sondeo pasa de `V2_AUTO_MAX_ELEMENTS` (`extractV2.ts`): con tantos elementos
 *   el snapshot entero cuesta más que lo que v2 puede ganar (criterio de tiempo de la fase 1, medido en F1-T10);
 *   no se pide el snapshot. Es una decisión de rendimiento, no un fallo.
 * - `cdpError`: `captureSnapshot`, `DOM.resolveNode` o `callFunctionOn` respondieron con error.
 * - `tooBig`: el snapshot o el ayudante se pasan de su tope antes de decodificar.
 * - `contract`: forma inesperada del snapshot (lector, F1-T2) o del ayudante.
 * - `workerUnavailable` / `workerTimeout` / `workerMemory`: el worker no arrancó, pasó de `SNAPSHOT_LIMITS.workerMs`
 *   o salió con `ERR_WORKER_OUT_OF_MEMORY`.
 * - `treeInvalid`: el `WebTree v2` del worker no pasa `parseWebTree` o vino vacío (`empty`/`invalid`).
 * - `selectorMap`: no se pudo llevar el selector a un `backendNodeId` del snapshot.
 * Un `tooBig` del canal CDP (mensaje de más de `maxMessage`) **no** es reserva: mata la sesión como en 025.
 */
export type V2FallbackReason =
  | "disabled"
  | "tooManyElements"
  | "preferV1"
  | "cdpError"
  | "tooBig"
  | "contract"
  | "workerUnavailable"
  | "workerTimeout"
  | "workerMemory"
  | "treeInvalid"
  | "selectorMap";

export const V2_FALLBACK_REASONS: readonly V2FallbackReason[] = Object.freeze([
  "disabled",
  "tooManyElements",
  "preferV1",
  "cdpError",
  "tooBig",
  "contract",
  "workerUnavailable",
  "workerTimeout",
  "workerMemory",
  "treeInvalid",
  "selectorMap",
]);

/** Tope de la respuesta del ayudante en `RawCapture.helper` (el mismo que la salida del worker). */
export const RAW_HELPER_MAX_CHARS = SNAPSHOT_LIMITS.maxHelperChars;
