/**
 * Contrato de las fuentes de captura (spec 066 · D1, D5; F1-T1) y de las sesiones vivas (fase 2, F2-T1). Tipos y
 * constantes, más la tabla pura `liveErrorOf` (motivo de reserva → error en vivo).
 *
 * Una `CaptureSource` controla un navegador y devuelve los bytes crudos de una captura (`RawCapture`); el resto del
 * pipeline (worker → `parseWebTree` → `webImportOp` → imágenes → fuentes → un `batch`) es el mismo para todas las
 * fuentes. En la fase 1 solo existe `HeadlessUrlSource`, que **es** `importer.ts` por dentro: el contrato público
 * `WebImporter.capture(req) → WebCapture` (`types.ts`) no cambia y nada de este archivo llega a editor, RPC ni MCP.
 *
 * Todo lo que trae una `RawCapture` es **dato hostil** (lo produce un navegador que ejecuta una página que no
 * controlamos): ni el snapshot ni la respuesta del ayudante se escriben en disco ni en el registro (C2).
 */
import type { PagePreparationProgress } from "../../core/web/pageCoverage.ts";
import type { LivePageInfo } from "./livePage.ts";
import type { CaptureBlockKind, CaptureBrowserState, CaptureErrorCode, CaptureInspection, CaptureLoadError, CaptureReadiness, CaptureRegionKind, CaptureStep } from "../../core/editorProtocol.ts";
import { captureCopyOf, type CaptureWarningCode } from "../../core/web/captureCopy.ts";
import { SNAPSHOT_LIMITS } from "../../core/web/snapshot/snapshotTypes.ts";
import type { WebTree } from "../../core/web/webTree.ts";
import { CHROME_MISSING_MESSAGE } from "./chrome.ts";
import type { V2Output } from "./extractV2.ts";
import type { CapturedFont, CapturedImage } from "./types.ts";
import type { LiveRaster } from "./liveRaster.ts";

/** El mismo tipo que el núcleo: el editor no puede importar `server/` y los dos lados validan contra `CAPTURE_STEPS`. */
export type { CaptureStep } from "../../core/editorProtocol.ts";

export type CaptureSourceKind = "headless" | "headed" | "desktop" | "extension";

/** Qué se captura. En vivo, `"viewport"` por defecto (D7). Selector y caja los valida quien los recibe. */
export type CaptureRegion =
  | "viewport"
  | "page"
  | { selector: string }
  | { rect: { x: number; y: number; w: number; h: number } };

/**
 * Petición genérica de una `CaptureSource` (diseño de la fase 1, sin usuarios). En la fase 2 la cuenta atrás la
 * lleva `captureRpc` y la congelación de animaciones es siempre (`liveExtract`): la sesión viva recibe
 * `LiveCaptureRequest` (abajo).
 */
export interface CaptureSourceRequest {
  region: CaptureRegion;
  delayMs?: 0 | 3000 | 5000;
  freezeAnimations?: boolean;
}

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
  capture(req: CaptureSourceRequest, hooks: { onStep?: (s: CaptureStep) => void; signal?: AbortSignal }): Promise<RawCapture>;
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

// ── Sesiones vivas (fase 2, F2-T1): contrato antes que sus usuarios (F2-T4, F2-T7, F2-T8). ──

/** Lo que ve la barra del dueño. `url` = host + ruta (≤ `LIVE_CAPTURE_LIMITS.urlChars`), nunca query ni fragmento. */
export interface CaptureView {
  preview?: import("../../core/web/devices.ts").PreviewSettings;
  state: CaptureBrowserState;
  url: string | null;
  blocked?: CaptureBlockKind;
  /** Vista integrada (fase 4, F4-T4): navegación, elemento elegido y DevTools abiertas (sin depurador). */
  canBack?: boolean;
  canForward?: boolean;
  picked?: boolean;
  inspection?: CaptureInspection;
  inspectionEnd?: "escape" | "changed";
  hoverLabel?: string;
  hoverKey?: string;
  devtools?: boolean;
  /** Navegador integrado: la página carga, o no cargó (sin conexión u otro fallo). */
  loading?: boolean;
  readiness?: CaptureReadiness;
  loadError?: CaptureLoadError | null;
  /**
   * `origen + ruta` (http(s), sin query, fragmento ni credenciales) para el historial del servidor. Nunca sale hacia
   * el editor: `captureStateMessage*` solo copia sus campos.
   */
  href?: string | null;
  /** Esc en la página de un frame web vivo (contador de la sesión del escritorio; solo crece). */
  canvasEscape?: number;
  /** Orden de navegación (creciente) a la que corresponde la página informada: liga `href` a su navegación. */
  navigationId?: number;
}

export interface LiveCaptureRequest {
  operationId?: string;
  targetKey?: string;
  paneId?: number;
  prepareOffscreen?: boolean;
  region: CaptureRegionKind;
  /**
   * Fase 4 («Elegir elemento», F4-T4): raíz de la región `element`. Solo la pone la sesión del escritorio con el
   * elemento que eligió la persona; nunca el cliente.
   */
  backendNodeId?: number;
}

/** Resultado de «Como imagen»: franjas validadas y el host (nunca el título ni la URL). */
export interface LiveRasterResult {
  kind: "raster";
  host: string;
  raster: LiveRaster;
}

export interface LiveCaptureHooks {
  signal: AbortSignal;
  onStep(step: CaptureStep): void;
  onPageProgress?(progress: PagePreparationProgress): void;
  /** JPEG de la región visible (`jpeg`), su tamaño en píxeles (`w`, `h`) y en px CSS (`cssW`, `cssH`). */
  onGhost(ghost: { jpeg: Uint8Array; w: number; h: number; cssW: number; cssH: number }): void;
}

export interface LiveCaptureResult {
  /** Ya validado por `parseWebTree` (`V2Output.tree`). */
  tree: WebTree;
  extras: V2Output["extras"];
  /** Por índice de `tree.images`, de lo que la página ya cargó (`liveResources`). */
  images: Map<number, CapturedImage>;
  fonts: CapturedFont[];
  /** Host de la pestaña (para el nombre y `origin`); nunca el título. */
  host: string;
  viewport: { w: number; h: number; dpr: number };
  blocked: number;
  notes: CaptureWarningCode[];
  resourceWarnings?: string[];
  page?: LivePageInfo;
}

/** Un navegador vivo por servidor con un socket dueño (`owner`). Implementaciones: `headedSource.ts` (F2-T7), escritorio (F4). */
export interface LiveCaptureSession {
  readonly kind: "headed" | "desktop";
  view(): CaptureView;
  owner(): symbol | null;
  /** Fija la generación navegada y comprueba su vigencia sin esperas. */
  captureGuard?(owner: symbol): () => void;
  validateSelection?(owner: symbol, key: string): Promise<void>;
  open(owner: symbol): Promise<void>;
  close(owner: symbol): Promise<void>;
  /** Destruye la vista de escritorio retenida al apagar «Recordar sesiones». */
  discardParked?(): void;
  /** Socket muerto: cierra el navegador si era el dueño. Idempotente. */
  release(owner: symbol): Promise<void>;
  take(owner: symbol, req: LiveCaptureRequest, hooks: LiveCaptureHooks): Promise<LiveCaptureResult>;
  /** «Como imagen» (solo el escritorio): mismas guardas que `take`, sin snapshot ni conversión. */
  takeImage?(owner: symbol, req: LiveCaptureRequest, hooks: LiveCaptureHooks): Promise<LiveRasterResult>;
  clearData(owner: symbol | null): Promise<void>;
  onView(fn: (v: CaptureView) => void): () => void;
  dispose(): Promise<void>;
}

/**
 * Error de la captura en vivo con su código del catálogo cerrado. Su `message` es **siempre** el texto fijo del
 * código (nunca un texto de Chrome, del worker ni de la página): quien lo reenvíe al editor no puede filtrar nada.
 */
/**
 * `message` de un `CaptureError("notOwner")`. `notOwner` no se enseña en la barra (`captureErrorMessage` → `null`),
 * pero el `message` de un error nunca es el código crudo: si algo lo registra o lo reenvía, lleva este texto neutro.
 */
export const NOT_OWNER_MESSAGE = "Esta ventana no controla el navegador de captura.";

export class CaptureError extends Error {
  readonly code: CaptureErrorCode;
  constructor(code: CaptureErrorCode) {
    super(captureErrorMessage(code) ?? NOT_OWNER_MESSAGE);
    this.name = "CaptureError";
    this.code = code;
  }
}

/** Texto fijo para el editor: el de `captureCopy`, o `CHROME_MISSING_MESSAGE`; `null` para `notOwner` (no se enseña). */
export function captureErrorMessage(code: CaptureErrorCode): string | null {
  return code === "chromeMissing" ? CHROME_MISSING_MESSAGE : captureCopyOf(code);
}

/**
 * Motivo de reserva de v2 → error en vivo (en vivo no hay reserva a v1: `extract.ts` mueve el scroll). `disabled`
 * y `preferV1` no pueden ocurrir en vivo (`preferV1Above` sin definir) y caen a `convert`.
 */
export function liveErrorOf(reason: V2FallbackReason, region: CaptureRegionKind): CaptureErrorCode {
  switch (reason) {
    case "tooManyElements":
      return region === "page" ? "pageTooBig" : "tooComplex";
    case "tooBig":
    case "workerMemory":
    case "workerTimeout":
      return "tooComplex";
    case "cdpError":
    case "contract":
    case "treeInvalid":
    case "workerUnavailable":
    case "selectorMap":
    case "disabled":
    case "preferV1":
      return "convert";
  }
}
