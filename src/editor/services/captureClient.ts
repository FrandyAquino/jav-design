// Cliente del navegador de captura (spec 066 · fase 2, F2-T10). Solo el WS del editor (`capture:*`, D12): ni RPC
// ni MCP. Las peticiones con `ref` pasan por el registro de `pendingRequests.ts` que le da `net.ts` (el mismo de
// todas las demás: perder el socket las rechaza juntas); los empujes del servidor (`capture:state`, `ghost`,
// `progress`, `countdown`) se validan aquí campo a campo antes de llegar al estado. No importa `server/` ni
// `net.ts` en tiempo de ejecución: `net.ts` crea la instancia con su transporte.
import { PAGE_COMMIT_MS, PAGE_DECISION_MS, readPageCoverage, readPagePreparation, type PagePreparationProgress, type PageProposal } from "../../core/web/pageCoverage.ts";
import { webFrameUrl } from "../../core/model/webFrame.ts";
import {
  CAPTURE_BLOCK_KINDS,
  CAPTURE_COMPONENTIZE_DEFAULT,
  type CaptureOutput,
  CAPTURE_BROWSER_STATES,
  CAPTURE_DELAYS,
  CAPTURE_EMBED_UNAVAILABLE,
  CAPTURE_ERROR_CODES,
  CAPTURE_PROPOSAL_CLOSE_REASONS,
  type CaptureProposalCloseReason,
  CAPTURE_LOAD_ERRORS,
  CAPTURE_NAV_OPS,
  parseCaptureReadiness,
  type CaptureReadiness,
  type CaptureInspection,
  CAPTURE_REGIONS,
  isInspectionKey,
  CAPTURE_STEPS,
  DESKTOP_CAPTURE_LIMITS,
  LIVE_CAPTURE_LIMITS,
  type CaptureBlockKind,
  type CaptureBrowserState,
  type CaptureDelay,
  type CaptureErrorCode,
  type CaptureLoadError,
  type CaptureNavOp,
  type CaptureRegionKind,
  type CaptureSourceName,
  type CaptureStep,
} from "../../core/editorProtocol.ts";
import { previewSettingsOf, isPreviewZoom, type PreviewSettings, type PreviewZoom, isWebDevice, type WebDevice } from "../../core/web/devices.ts";
import { cleanQuery, DEFAULT_SEARCH_ENGINE, historyListOf, isSearchEngine, type CaptureHistoryEntry, type CaptureSearchEngine } from "../../core/web/captureSearch.ts";
import { CAPTURE_ERROR_MESSAGES, captureCopyOf } from "../../core/web/captureCopy.ts";
import type { ImportWebResult } from "./net.ts";
import type { createPendingRequests } from "./pendingRequests.ts";

/** Lo que el servidor manda a este editor con prefijo `capture:` (todo lo demás no es de la captura). */
export const CAPTURE_SERVER_TYPES = Object.freeze([
  "capture:opened",
  "capture:closed",
  "capture:countdown",
  "capture:ghost",
  "capture:progress",
  "capture:done",
  "capture:receipt",
  "capture:proposalClosed",
  "capture:settings",
  "capture:cleared",
  "capture:state",
  // Vista integrada del escritorio (spec 066 · fase 4, F4-T6): respuestas con `ref`.
  "capture:navigated",
  "capture:picked",
  "capture:zoomChanged",
  "capture:deviceChanged",
  "capture:folder",
  // Navegador integrado: historial (búsqueda y «Elemento padre» responden con `capture:navigated` y `capture:picked`).
  "capture:history",
] as const);
export type CaptureServerType = (typeof CAPTURE_SERVER_TYPES)[number];

/**
 * Resumen de `capture:done` (D12): el de `web:imported` ampliado con las cifras que el servidor ya manda en
 * `IMPORT_WEB_RESULT_KEYS`. Solo cifras y nombres construidos por Jav («{host} · Captura {w}×{h}»), nunca texto de
 * la página.
 */
export interface CaptureResult extends ImportWebResult {
  device: "desktop" | "tablet" | "mobile";
  width: number;
  height: number;
  svgs: number;
  placeholders: number;
  blocked: number;
  /**
   * Repeticiones agrupadas en componentes (spec 066 · D7, F3-T6/F3-T7: componentes principales + instancias). Solo
   * una cifra; ausente si el mensaje no la trae o no es un entero ≥ 0 (se lee como 0).
   */
  components?: number;
}

/** Fantasma (D9): captura JPEG en coordenadas del mundo, en el sitio donde caerá el lote. */
export interface CaptureGhost {
  x: number;
  y: number;
  w: number;
  h: number;
  /** `data:image/jpeg;base64,…` ya comprobado. */
  src: string;
}

export interface CaptureView {
  preview?: PreviewSettings;
  state: CaptureBrowserState;
  readiness?: CaptureReadiness;
  /** Host + ruta (sin query ni fragmento), ≤ `LIVE_CAPTURE_LIMITS.urlChars`. */
  url: string | null;
  blocked: CaptureBlockKind | null;
  /**
   * Fuente del navegador (F4-T4): `desktop` = vista integrada del escritorio. `captureViewOf` los rellena cuando el
   * servidor manda `source` (tiene puente); ausentes valen `headed`/false.
   */
  source?: CaptureSourceName;
  embedded?: boolean;
  canBack?: boolean;
  canForward?: boolean;
  /** Hay un elemento elegido con «Elegir elemento» (la región «Elemento» solo vale con esto). */
  picked?: boolean;
  hoverLabel?: string;
  hoverKey?: string;
  inspection?: CaptureInspection;
  inspectionEnd?: "escape" | "changed";
  /** DevTools abiertas en la vista integrada: no se puede capturar hasta cerrarlas. */
  devtools?: boolean;
  /** Navegador integrado: la página carga, o no cargó (sin conexión u otro fallo). */
  loading?: boolean;
  loadError?: CaptureLoadError | null;
  /** Dirección confirmada en forma canónica de frame web (`origen + ruta`), o null. Solo para guardar, nunca se pinta. */
  frameUrl?: string | null;
  /** Cuántas veces se pulsó Esc en la página de un frame web vivo (contador de la sesión): un cambio = salir. */
  canvasEscape?: number;
  /** Orden de navegación a la que pertenece la página (y `frameUrl`): se compara con `CaptureNavigated.navigationId`. */
  navigationId?: number;
}

/** Acuse de una navegación: bloqueada por la red, o enviada con su orden (`navigationId`, creciente en la sesión). */
export interface CaptureNavigated {
  blocked: CaptureBlockKind | null;
  navigationId?: number;
}

const isNavigationId = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0;

/** Respuesta de `capture:open`: el aviso fijo si el renderer nativo no tiene vista integrada (nunca otro texto). */
export interface CaptureOpenReply {
  notice: typeof CAPTURE_EMBED_UNAVAILABLE | null;
}

/** Rectángulo de la vista integrada en px CSS del editor; `w = h = 0` → vista oculta. */
export interface CaptureViewRect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** La vista la pinta un frame web vivo del lienzo: Esc en la página sale del modo vivo (y vuelve el foco al editor). */
  canvas?: boolean;
}

/** Elemento elegido: etiqueta «{etiqueta} · {w}×{h}» y ruta (`body` … elegido), ambas ya comprobadas. */
export interface CapturePicked {
  omittedAfter?: number;
  label: string;
  path: string[];
  keys?: string[];
  activeKey?: string;
}

export interface CaptureChild {
  key: string;
  label: string;
}

function inspectionName(x: unknown): x is string {
  return typeof x === "string" && x.length > 0 && x.length <= 64 && /^[a-z][a-z0-9-]*(?:[.#][a-z][a-z0-9-]*| \((?:[a-z][a-z-]{0,23}|[1-9]\d{0,5})\))?$/.test(x);
}

export function captureInspectionOf(x: unknown): CaptureInspection | undefined {
  if (!x || typeof x !== "object") return;
  const { path, keys, activeKey, label, locked, omittedAfter } = x as Record<string, unknown>;
  if (!Array.isArray(path) || !path.length || path.length > DESKTOP_CAPTURE_LIMITS.pathDepth || !path.every(inspectionName)) return;
  if (!Array.isArray(keys) || keys.length !== path.length || !keys.every(isInspectionKey) || new Set(keys).size !== keys.length) return;
  if (!isInspectionKey(activeKey) || !keys.includes(activeKey) || typeof locked !== "boolean") return;
  if (typeof label !== "string" || label.length > 82 || CONTROL.test(label) || !/^.{1,64} · \d{1,6}×\d{1,6}$/u.test(label)) return;
  if (label.split(" · ")[0] !== path[keys.indexOf(activeKey)]) return;
  if (omittedAfter !== undefined && ((omittedAfter !== 0 && omittedAfter !== 1) || omittedAfter >= path.length - 1)) return;
  return { path, keys, activeKey, label, locked, ...(omittedAfter === undefined ? {} : { omittedAfter }) };
}

function inspectionChildrenOf(x: unknown): CaptureChild[] | null {
  if (!Array.isArray(x) || x.length > 32) return null;
  const children: CaptureChild[] = [];
  for (const child of x) {
    if (!child || !isInspectionKey(child.key) || !inspectionName(child.label) || children.some(c => c.key === child.key)) return null;
    children.push({ key: child.key, label: child.label });
  }
  return children;
}

export interface CapturePickHandle {
  ref: string;
  promise: Promise<CapturePicked>;
  /** `capture:cancel` con el mismo `ref` y rechazo con `CaptureCanceled`. */
  cancel(): void;
}

export interface CaptureSettingsReply {
  remember: boolean;
  /** Buscador de la barra (lista cerrada); un servidor anterior sin él vale DuckDuckGo. */
  engine: CaptureSearchEngine;
  browserOpen: boolean;
}

/** Empujes de una captura concreta (su `ref`): llegan solo al que la pidió. */
export type CaptureTakeEvent =
  | { type: "receipt"; operationId: string; receipt: string }
  | { type: "countdown"; seconds: number }
  | { type: "ghost"; ghost: CaptureGhost }
  | { type: "progress"; step: CaptureStep; preparation?: PagePreparationProgress };

/** Empujes sin `ref`: el estado del navegador del dueño y la conexión perdida (aviso local). */
export type CapturePush = { type: "state"; view: CaptureView } | { type: "disconnected" } | { type: "proposalClosed"; id: string; reason: CaptureProposalCloseReason };

/** Rechazo con código del catálogo; `message` es siempre un texto fijo (o el de Chrome ausente del servidor). */
export class CaptureRequestError extends Error {
  readonly code: CaptureErrorCode | null;
  constructor(message: string, code: CaptureErrorCode | null) {
    super(message);
    this.name = "CaptureRequestError";
    this.code = code;
  }
}

/** Rechazo de `take` al cancelar desde el editor: no es un error que haya que enseñar. */
export class CaptureCanceled extends Error {
  constructor() {
    super("captura cancelada");
    this.name = "CaptureCanceled";
  }
}

type PendingRequests = ReturnType<typeof createPendingRequests>;

export interface CaptureTransport {
  requests: PendingRequests;
  /** Manda el mensaje por el socket abierto; false si no hay conexión. */
  send(message: Record<string, unknown>): boolean;
  isOpen(): boolean;
}

export interface CaptureTakeHandle {
  ref: string;
  promise: Promise<CaptureResult | PageProposal>;
  /** Con identidad espera el desenlace del servidor, incluso si el lote ganó la carrera con Cancelar. */
  cancel(): void;
}

/** Tiempos máximos del cliente (el servidor corta antes; esto es por si no responde). */
export const CAPTURE_CLIENT_TIMEOUTS = Object.freeze({
  open: 45_000,
  close: 15_000,
  /** Más el retardo elegido. */
  take: 90_000,
  settings: 10_000,
  clearData: 30_000,
  /** Vista integrada (F4-T6): el servidor espera ≤ 3 s al DNS y ≤ 120 s al clic de «Elegir elemento». */
  navigate: 20_000,
  pick: 125_000,
  device: 15_000,
  /** «Abrir carpeta…»: el diálogo nativo lo maneja la persona (el servidor espera 10 min). */
  openFolder: 610_000,
  /** Navegador integrado: historial (lectura y borrado en la carpeta privada). */
  history: 10_000,
  /** «Elemento padre»: unas pocas órdenes CDP. */
  parent: 15_000,
});

const OFFLINE_TEXT = CAPTURE_ERROR_MESSAGES.disconnected;
const LATE_TEXT = "El servidor no respondió a tiempo; vuelve a intentarlo.";
const FALLBACK_TEXT = CAPTURE_ERROR_MESSAGES.convert;
const MAX_WARNINGS = 8;
const MAX_TEXT = 300;
const MAX_COORD = 1e7;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const CONTROL = /[\p{Cc}\p{Cf}\u2028\u2029]/u;

export class CaptureUnknown extends CaptureRequestError {}
const lost = () => new CaptureUnknown(OFFLINE_TEXT, "disconnected");
const late = () => new CaptureUnknown(LATE_TEXT, null);
const count = (x: unknown): number => (typeof x === "number" && Number.isSafeInteger(x) && x >= 0 ? x : 0);
const finite = (x: unknown, min = -MAX_COORD): x is number => typeof x === "number" && Number.isFinite(x) && x >= min && x <= MAX_COORD;
const oneLine = (x: unknown, max = MAX_TEXT): string | null =>
  typeof x === "string" && x.trim() && !CONTROL.test(x) ? x.trim().slice(0, max) : null;

export const isCaptureRegion = (x: unknown): x is CaptureRegionKind => CAPTURE_REGIONS.includes(x as CaptureRegionKind);
export const isCaptureDelay = (x: unknown): x is CaptureDelay => CAPTURE_DELAYS.includes(x as CaptureDelay);
export const isCaptureServerType = (x: unknown): x is CaptureServerType => CAPTURE_SERVER_TYPES.includes(x as CaptureServerType);

/** Código del catálogo o null. */
export function captureCodeOf(x: unknown): CaptureErrorCode | null {
  return CAPTURE_ERROR_CODES.includes(x as CaptureErrorCode) ? (x as CaptureErrorCode) : null;
}

/**
 * Texto de un `ok: false`. Con un código que tiene texto fijo en el núcleo, ese texto (nunca el del servidor);
 * `chromeMissing` es el único que trae su texto del servidor (`CHROME_MISSING_MESSAGE`), de una línea y acotado.
 */
export function captureErrorText(code: CaptureErrorCode | null, error: unknown): string {
  if (code) {
    const fixed = captureCopyOf(code);
    if (fixed) return fixed;
    if (code === "chromeMissing") return oneLine(error) ?? FALLBACK_TEXT;
  }
  return FALLBACK_TEXT;
}

function errorOf(msg: Record<string, unknown>): CaptureRequestError {
  const code = captureCodeOf(msg.code);
  return new CaptureRequestError(captureErrorText(code, msg.error), code);
}

/**
 * `capture:state` con forma comprobada, o null. Los campos de la vista integrada son booleanos estrictos y solo
 * valen con `source: "desktop"`: cualquier otra cosa (o un servidor sin puente) es Chrome con ventana.
 */
export function captureViewOf(msg: Record<string, unknown>): CaptureView | null {
  if (!CAPTURE_BROWSER_STATES.includes(msg.state as CaptureBrowserState)) return null;
  const url = typeof msg.url === "string" && msg.url.length <= LIVE_CAPTURE_LIMITS.urlChars && !CONTROL.test(msg.url) && msg.url ? msg.url : null;
  const blocked = CAPTURE_BLOCK_KINDS.includes(msg.blocked as CaptureBlockKind) ? (msg.blocked as CaptureBlockKind) : null;
  // Servidor sin puente: la forma de la fase 2, sin los campos de la vista integrada (valen `headed`/false).
  const readiness = parseCaptureReadiness(msg.readiness);
  if (msg.readiness !== undefined && !readiness) return null;
  const observed = readiness ? { readiness } : {};
  if (msg.source === undefined) return { state: msg.state as CaptureBrowserState, url, blocked, ...observed };
  const desktop = msg.source === "desktop" && msg.embedded === true;
  const flag = (x: unknown) => desktop && x === true;
  return {
    state: msg.state as CaptureBrowserState,
    url,
    blocked,
    ...observed,
    source: desktop ? "desktop" : "headed",
    embedded: desktop,
    ...(desktop && previewSettingsOf(msg.preview) ? { preview: previewSettingsOf(msg.preview) } : {}),
    canBack: flag(msg.canBack),
    canForward: flag(msg.canForward),
    picked: flag(msg.picked),
    ...(desktop && msg.inspection ? { inspection: captureInspectionOf(msg.inspection) } : {}),
    ...(desktop && (msg.inspectionEnd === "escape" || msg.inspectionEnd === "changed") ? { inspectionEnd: msg.inspectionEnd } : {}),
    ...(desktop && capturePickLabelOf(msg.hoverLabel) && isInspectionKey(msg.hoverKey) ? { hoverLabel: String(msg.hoverLabel), hoverKey: msg.hoverKey } : {}),
    devtools: flag(msg.devtools),
    loading: flag(msg.loading),
    loadError: desktop && CAPTURE_LOAD_ERRORS.includes(msg.loadError as CaptureLoadError) ? (msg.loadError as CaptureLoadError) : null,
    ...(desktop && typeof msg.frameUrl === "string" && webFrameUrl(msg.frameUrl) === msg.frameUrl ? { frameUrl: msg.frameUrl } : {}),
    ...(desktop && Number.isSafeInteger(msg.canvasEscape) && (msg.canvasEscape as number) >= 0 ? { canvasEscape: msg.canvasEscape as number } : {}),
    ...(desktop && isNavigationId(msg.navigationId) ? { navigationId: msg.navigationId } : {}),
  };
}

/** Etiqueta de `capture:picked`: solo «{etiqueta HTML} · {w}×{h}» (sin id, clase ni texto de la página), o null. */
const PICK_LABEL = new RegExp(`^[a-z0-9-]{1,${DESKTOP_CAPTURE_LIMITS.tagChars}} · \\d{1,6}×\\d{1,6}$`);
export function capturePickLabelOf(x: unknown): string | null {
  return typeof x === "string" && PICK_LABEL.test(x) ? x : null;
}

/**
 * Ruta de `capture:picked`: solo nombres de etiqueta HTML (`[a-z0-9-]`), como mucho `pathDepth`. Si falta o no es
 * válida, la etiqueta del elegido sola (la ruta nunca sale vacía con un elegido).
 */
const PATH_TAG = new RegExp(`^[a-z][a-z0-9-]{0,${DESKTOP_CAPTURE_LIMITS.tagChars - 1}}$`);
export function capturePickPathOf(x: unknown, label: string): string[] {
  const own = [label.split(" · ")[0]!];
  if (!Array.isArray(x) || x.length === 0 || x.length > DESKTOP_CAPTURE_LIMITS.pathDepth) return own;
  if (!x.every((t) => typeof t === "string" && PATH_TAG.test(t))) return own;
  // La ruta acaba en el elegido: una que no coincide con la etiqueta no se enseña.
  if (x[x.length - 1] !== own[0]) return own;
  return x as string[];
}

/** Nombre de la carpeta de `capture:folder`: una línea, sin controles, ≤ `folderLabelChars`; si no, null. */
export function captureFolderLabelOf(x: unknown): string | null {
  if (typeof x !== "string" || !x.trim() || CONTROL.test(x) || x.length > DESKTOP_CAPTURE_LIMITS.folderLabelChars) return null;
  return x.trim();
}

/**
 * Rectángulo saneado para `capture:viewRect`: enteros dentro de `viewRectMax`, tamaños ≥ 0; un lado vacío (o un
 * número que no es finito) oculta la vista (`w = h = 0`). Nunca sale un número fuera de lo que valida el servidor.
 */
export function captureViewRectOf(rect: CaptureViewRect): CaptureViewRect {
  const max = DESKTOP_CAPTURE_LIMITS.viewRectMax;
  const int = (n: number, min: number) => (Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : NaN);
  const x = int(rect.x, -max);
  const y = int(rect.y, -max);
  const w = int(rect.w, 0);
  const h = int(rect.h, 0);
  const canvas = rect.canvas === true ? { canvas: true } : {};
  if (!Number.isFinite(x) || !Number.isFinite(y) || !(w > 0) || !(h > 0)) return { x: Number.isFinite(x) ? x : 0, y: Number.isFinite(y) ? y : 0, w: 0, h: 0, ...canvas };
  return { x, y, w, h, ...canvas };
}

const sameRect = (a: CaptureViewRect | null, b: CaptureViewRect) => !!a && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && a.canvas === b.canvas;

export interface FrameScheduler {
  request(fn: () => void): unknown;
  cancel(handle: unknown): void;
}

/** `requestAnimationFrame` si existe (editor); si no, un temporizador de ~1 fotograma (Node, pruebas sin DOM). */
export function animationFrames(): FrameScheduler {
  const g = globalThis as { requestAnimationFrame?: (fn: () => void) => number; cancelAnimationFrame?: (h: number) => void };
  if (typeof g.requestAnimationFrame === "function" && typeof g.cancelAnimationFrame === "function") {
    const raf = g.requestAnimationFrame.bind(globalThis);
    const caf = g.cancelAnimationFrame.bind(globalThis);
    return { request: (fn) => raf(fn), cancel: (h) => caf(h as number) };
  }
  return { request: (fn) => setTimeout(fn, 16), cancel: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };
}

/**
 * Fotograma o, si no llega, un temporizador corto: lo primero que ocurra. Con la vista nativa encima (y con el foco en
 * la página) Electron puede congelar los fotogramas del editor; solo con `requestAnimationFrame` el rectángulo se
 * quedaba pendiente y la vista no seguía el zoom del lienzo.
 */
export function framesOrTimeout(frames: FrameScheduler = animationFrames(), ms = 50): FrameScheduler {
  return {
    request(fn) {
      let done = false;
      const handle: { frame?: unknown; timer?: ReturnType<typeof setTimeout> } = {};
      const run = () => {
        if (done) return;
        done = true;
        if (handle.frame !== undefined) frames.cancel(handle.frame);
        clearTimeout(handle.timer);
        fn();
      };
      handle.timer = setTimeout(run, ms);
      handle.frame = frames.request(run);
      return handle;
    },
    cancel(h) {
      const handle = h as { frame?: unknown; timer?: ReturnType<typeof setTimeout> };
      if (handle.frame !== undefined) frames.cancel(handle.frame);
      clearTimeout(handle.timer);
    },
  };
}

/**
 * Publicador de `capture:viewRect` (D13): guarda el último rectángulo y lo manda **como mucho una vez por
 * fotograma**, desde el propio fotograma, y solo si cambió respecto al último enviado. Mientras `enabled()` es false
 * (sin vista integrada) no se programa nada, pero el último rectángulo se conserva: `resend()` lo vuelve a mandar en
 * el próximo fotograma (al aparecer la vista o tras reconectar, cuando el escritorio no sabe dónde está).
 */
export function createViewRectPublisher(send: (rect: CaptureViewRect) => boolean, enabled: () => boolean, frames: FrameScheduler = framesOrTimeout()) {
  let latest: CaptureViewRect | null = null;
  let sent: CaptureViewRect | null = null;
  let frame: unknown = null;
  const flush = () => {
    frame = null;
    if (!latest || !enabled() || sameRect(sent, latest)) return;
    if (send(latest)) sent = latest;
  };
  const schedule = () => {
    if (frame === null && enabled()) frame = frames.request(flush);
  };
  return {
    publish(rect: CaptureViewRect): void {
      latest = captureViewRectOf(rect);
      schedule();
    },
    resend(): void {
      sent = null;
      schedule();
    },
    /** Al perder la vista o el socket: nada pendiente y el próximo rectángulo se manda aunque sea el mismo. */
    reset(): void {
      if (frame !== null) frames.cancel(frame);
      frame = null;
      sent = null;
    },
    last(): CaptureViewRect | null {
      return latest;
    },
  };
}

export type CaptureViewRectPublisher = ReturnType<typeof createViewRectPublisher>;

/** `capture:ghost` con forma comprobada (JPEG en base64 ≤ `ghostChars`), o null. */
export function captureGhostOf(msg: Record<string, unknown>): CaptureGhost | null {
  const { x, y, w, h, data } = msg;
  if (!finite(x) || !finite(y) || !finite(w, 1) || !finite(h, 1)) return null;
  if (typeof data !== "string" || !data || data.length > LIVE_CAPTURE_LIMITS.ghostChars || !BASE64.test(data)) return null;
  return { x, y, w, h, src: `data:image/jpeg;base64,${data}` };
}

/** `capture:done {ok: true}` con forma comprobada; lo que no tenga forma se descarta (el servidor ya acota). */
export function captureResultOf(msg: Record<string, unknown>): CaptureResult | null {
  if (typeof msg.id !== "string" || !msg.id) return null;
  const warnings = Array.isArray(msg.warnings) ? msg.warnings.flatMap((w) => oneLine(w) ?? []).slice(0, MAX_WARNINGS) : [];
  const device = msg.device === "tablet" || msg.device === "mobile" ? msg.device : "desktop";
  return {
    id: msg.id,
    name: oneLine(msg.name, 200) ?? "Captura web",
    origin: typeof msg.origin === "string" ? msg.origin : "",
    device,
    width: count(msg.width),
    height: count(msg.height),
    nodes: count(msg.nodes),
    texts: count(msg.texts),
    images: count(msg.images),
    svgs: count(msg.svgs),
    placeholders: count(msg.placeholders),
    blocked: count(msg.blocked),
    ...(typeof msg.components === "number" && Number.isSafeInteger(msg.components) && msg.components >= 0 ? { components: msg.components } : {}),
    warnings,
  };
}

function settingsOf(msg: Record<string, unknown>): CaptureSettingsReply | null {
  const settings = msg.settings as { remember?: unknown; engine?: unknown } | null | undefined;
  if (!settings || typeof settings !== "object" || typeof settings.remember !== "boolean") return null;
  const engine = isSearchEngine(settings.engine) ? settings.engine : DEFAULT_SEARCH_ENGINE;
  return { remember: settings.remember, engine, browserOpen: msg.browserOpen === true };
}

const KIND = {
  open: "capture:open",
  close: "capture:close",
  take: "capture:take",
  settings: "capture:settings",
  clearData: "capture:clearData",
  navigate: "capture:navigate",
  pick: "capture:pick",
  children: "capture:children",
  clearInspection: "capture:clearInspection",
  zoom: "capture:zoom",
  device: "capture:device",
  openFolder: "capture:openFolder",
  history: "capture:history",
} as const;

const rejected = <T>() => Promise.reject<T>(new CaptureRequestError(FALLBACK_TEXT, null));

export function createCaptureClient(transport: CaptureTransport) {
  const { requests } = transport;
  let operationSeq = 0;
  const listeners = new Set<(push: CapturePush) => void>();
  const emit = (push: CapturePush) => {
    for (const fn of listeners) fn(push);
  };

  /** `{type, ref, ...body}` registrado en `pendingRequests`; sin socket rechaza sin registrar nada. */
  function start<T>(type: string, kind: string, body: Record<string, unknown>, timeoutMs: number, extra?: { data?: unknown; onTimeout?: () => void }) {
    if (!transport.isOpen()) return { ref: "", promise: Promise.reject<T>(lost()) };
    return requests.start<T>({ kind, timeoutMs, late, lost, ...extra }, (ref) => {
      if (!transport.send({ type, ref, ...body })) throw new Error("sin conexión");
    });
  }

  return {
    /** `capture:open`: abre (o reabre) el navegador; este socket pasa a ser el dueño. */
    open(options: { embedded?: boolean } = {}): Promise<CaptureOpenReply> {
      return start<CaptureOpenReply>("capture:open", KIND.open, options.embedded === true ? { embedded: true } : {}, CAPTURE_CLIENT_TIMEOUTS.open).promise;
    },
    close(): Promise<void> {
      return start<void>("capture:close", KIND.close, {}, CAPTURE_CLIENT_TIMEOUTS.close).promise;
    },
    /**
     * Campo a campo: el servidor fija documento, página, firma y sitio (nada de eso sale de aquí). `componentize`
     * (F3-T7) solo viaja si difiere de `CAPTURE_COMPONENTIZE_DEFAULT`: ausente vale lo mismo en el servidor.
     */
    take(input: { expectedGeneration?: number; operationId?: string; expectedDocId?: string; expectedPageId?: string; targetKey?: string; prepareOffscreen?: boolean; pane?: number; proposalId?: string; region: CaptureRegionKind; delayMs: CaptureDelay; componentize?: boolean; output?: CaptureOutput; fillFrame?: string; fillFrameUrl?: string }, onEvent: (event: CaptureTakeEvent) => void): CaptureTakeHandle {
      if (!isCaptureRegion(input.region) || !isCaptureDelay(input.delayMs) || (input.componentize !== undefined && typeof input.componentize !== "boolean")) {
        return { ref: "", promise: Promise.reject(new CaptureRequestError(FALLBACK_TEXT, null)), cancel: () => {} };
      }
      let ref = "";
      const cancelOnServer = () => void transport.send({ type: "capture:cancel", ref });
      const started = start<CaptureResult | PageProposal>(
        "capture:take",
        KIND.take,
        {
          ...(input.operationId ? { operationId: input.operationId, operationSeq: ++operationSeq, expectedGeneration: input.expectedGeneration } : {}),
          // #15: siempre el documento y la página que muestra la ventana; el servidor rechaza una toma sin ellos.
          ...(input.expectedDocId !== undefined ? { expectedDocId: input.expectedDocId } : {}),
          ...(input.expectedPageId !== undefined ? { expectedPageId: input.expectedPageId } : {}),
          region: input.region,
          delayMs: input.delayMs,
          ...(input.prepareOffscreen ? { prepareOffscreen: true } : {}),
          ...(input.pane !== undefined ? { pane: input.pane, proposalId: input.proposalId } : {}),
          ...(input.targetKey ? { targetKey: input.targetKey } : {}),
          ...(input.componentize !== undefined && input.componentize !== CAPTURE_COMPONENTIZE_DEFAULT ? { componentize: input.componentize } : {}),
          ...(input.output === "image" ? { output: "image" } : {}),
          // Frame web vivo: la imagen de lo visible pasa a ser el relleno de ese frame (solo con «Como imagen»).
          ...(input.output === "image" && input.fillFrame ? { fillFrame: input.fillFrame, fillFrameUrl: input.fillFrameUrl } : {}),
        },
        CAPTURE_CLIENT_TIMEOUTS.take + input.delayMs,
        { data: onEvent, onTimeout: cancelOnServer },
      );
      ref = started.ref;
      return {
        ref,
        promise: started.promise,
        cancel: () => {
          if (!ref || !requests.has(ref, KIND.take)) return;
          cancelOnServer();
          // Con identidad, el resultado autoritativo también llega si el commit ganó la cancelación.
          if (!input.operationId) requests.settle(ref, { ok: false, error: new CaptureCanceled() }, KIND.take);
        },
      };
    },
    decidePage(id: string, accept: boolean, onEvent?: (event: CaptureTakeEvent) => void): CaptureTakeHandle {
      let ref = "";
      const cancel = () => void transport.send({ type: "capture:cancel", ref });
      const started = start<CaptureResult>("capture:decide", KIND.take, { id, accept }, PAGE_COMMIT_MS + 5000, { data: onEvent, onTimeout: cancel });
      ref = started.ref;
      return { ref, promise: started.promise, cancel };
    },
    recover(operationId: string, receipt: string): Promise<CaptureResult> {
      return start<CaptureResult>("capture:recover", KIND.take, { operationId, receipt }, CAPTURE_CLIENT_TIMEOUTS.take).promise;
    },
    settings(): Promise<CaptureSettingsReply> {
      return start<CaptureSettingsReply>("capture:settings", KIND.settings, {}, CAPTURE_CLIENT_TIMEOUTS.settings).promise;
    },
    /** «Recordar sesiones» (booleano) o el buscador (`{engine}`), campo a campo. */
    saveSettings(patch: boolean | { engine: CaptureSearchEngine }): Promise<CaptureSettingsReply> {
      if (typeof patch === "boolean") return start<CaptureSettingsReply>("capture:saveSettings", KIND.settings, { remember: patch }, CAPTURE_CLIENT_TIMEOUTS.settings).promise;
      if (!patch || !isSearchEngine(patch.engine)) return Promise.reject(new CaptureRequestError(FALLBACK_TEXT, null));
      return start<CaptureSettingsReply>("capture:saveSettings", KIND.settings, { engine: patch.engine }, CAPTURE_CLIENT_TIMEOUTS.settings).promise;
    },
    clearData(): Promise<void> {
      return start<void>("capture:clearData", KIND.clearData, {}, CAPTURE_CLIENT_TIMEOUTS.clearData).promise;
    },
    /**
     * Campo «Dirección» de la vista integrada: la URL ya normalizada y comprobada en el editor; el servidor la vuelve a
     * pasar por `decideLive`. Resuelve `blocked` si la red de la captura la bloqueó (no es un error de la barra).
     */
    navigate(url: string): Promise<CaptureNavigated> {
      if (typeof url !== "string" || !url || url.length > DESKTOP_CAPTURE_LIMITS.urlChars || CONTROL.test(url)) return rejected();
      return start<CaptureNavigated>("capture:navigate", KIND.navigate, { url }, CAPTURE_CLIENT_TIMEOUTS.navigate).promise;
    },
    /**
     * Texto de la barra que no es una dirección: el servidor construye la URL con el buscador de los ajustes (aquí solo
     * viaja el texto, en una línea y con tope). Misma respuesta que `navigate`.
     */
    search(raw: string): Promise<CaptureNavigated> {
      const query = cleanQuery(raw);
      if (!query) return rejected();
      return start<CaptureNavigated>("capture:search", KIND.navigate, { query }, CAPTURE_CLIENT_TIMEOUTS.navigate).promise;
    },
    /** «Elemento padre» / ruta: el antepasado `levels` niveles arriba (1 por defecto) pasa a ser el elegido. */
    parent(levels = 1, targetKey?: string): Promise<CapturePicked> {
      if (!Number.isSafeInteger(levels) || levels < 1 || levels > DESKTOP_CAPTURE_LIMITS.pathDepth) return rejected();
      return start<CapturePicked>("capture:parent", KIND.pick, { ...(levels === 1 ? {} : { levels }), ...(targetKey ? { targetKey } : {}) }, CAPTURE_CLIENT_TIMEOUTS.parent).promise;
    },
    body(): Promise<CapturePicked> {
      return start<CapturePicked>("capture:parent", KIND.pick, { action: "body" }, CAPTURE_CLIENT_TIMEOUTS.parent).promise;
    },
    children(targetKey: string): Promise<CaptureChild[]> {
      if (!isInspectionKey(targetKey)) return rejected();
      return start<CaptureChild[]>("capture:parent", KIND.children, { action: "children", targetKey }, CAPTURE_CLIENT_TIMEOUTS.parent).promise;
    },
    clearInspection(): Promise<void> {
      return start<void>("capture:parent", KIND.clearInspection, { action: "clear" }, CAPTURE_CLIENT_TIMEOUTS.parent).promise;
    },
    /** Historial (más recientes primero). */
    history(): Promise<CaptureHistoryEntry[]> {
      return start<CaptureHistoryEntry[]>("capture:history", KIND.history, {}, CAPTURE_CLIENT_TIMEOUTS.history).promise;
    },
    /** Quita una entrada (`id`) o todo (`"all"`); resuelve con la lista que queda. */
    historyDelete(target: string | "all"): Promise<CaptureHistoryEntry[]> {
      if (typeof target !== "string" || !target) return rejected();
      const body = target === "all" ? { all: true } : { id: target };
      return start<CaptureHistoryEntry[]>("capture:historyDelete", KIND.history, body, CAPTURE_CLIENT_TIMEOUTS.history).promise;
    },
    /** Atrás, Adelante y Recargar (misma respuesta `capture:navigated`). */
    nav(op: CaptureNavOp): Promise<void> {
      if (!CAPTURE_NAV_OPS.includes(op)) return rejected();
      return start<{ blocked: CaptureBlockKind | null }>("capture:nav", KIND.navigate, { op }, CAPTURE_CLIENT_TIMEOUTS.navigate).promise.then(() => undefined);
    },
    /** «Elegir elemento»: espera al clic en la vista; `cancel()` (Esc) manda `capture:cancel` con el mismo `ref`. */
    pick(): CapturePickHandle {
      let ref = "";
      const cancelOnServer = () => void transport.send({ type: "capture:cancel", ref });
      const started = start<CapturePicked>("capture:pick", KIND.pick, {}, CAPTURE_CLIENT_TIMEOUTS.pick, { onTimeout: cancelOnServer });
      ref = started.ref;
      return {
        ref,
        promise: started.promise,
        cancel: () => {
          if (!ref || !requests.has(ref, KIND.pick)) return;
          cancelOnServer();
          requests.settle(ref, { ok: false, error: new CaptureCanceled() }, KIND.pick);
        },
      };
    },
    zoom(mode: PreviewZoom): Promise<void> {
      if (!isPreviewZoom(mode)) return rejected();
      return start<void>("capture:zoom", KIND.zoom, { mode }, CAPTURE_CLIENT_TIMEOUTS.device).promise;
    },
    device(device: WebDevice): Promise<void> {
      if (!isWebDevice(device)) return rejected();
      return start<void>("capture:device", KIND.device, { device }, CAPTURE_CLIENT_TIMEOUTS.device).promise;
    },
    /** «Abrir carpeta…»: `label` null si la persona cerró el diálogo o la carpeta no valía (lo dice el escritorio). */
    openFolder(): Promise<{ label: string | null }> {
      return start<{ label: string | null }>("capture:openFolder", KIND.openFolder, {}, CAPTURE_CLIENT_TIMEOUTS.openFolder).promise;
    },
    /**
     * `capture:viewRect` sin respuesta (el servidor ignora a quien no es dueño de la vista integrada). Llamarlo solo
     * desde `createViewRectPublisher`: ese es el que garantiza uno por fotograma como mucho.
     */
    viewRect(rect: CaptureViewRect): boolean {
      if (!transport.isOpen()) return false;
      const r = captureViewRectOf(rect);
      return transport.send({ type: "capture:viewRect", x: r.x, y: r.y, w: r.w, h: r.h, ...(r.canvas ? { canvas: true } : {}) });
    },
    /** Suscripción a `capture:state` y a la conexión perdida. */
    onPush(fn: (push: CapturePush) => void): () => void {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    /** `net.ts` lo llama al perder o cerrar el socket (las peticiones ya las rechaza `rejectAll`). */
    disconnected(): void {
      emit({ type: "disconnected" });
    },
    /** Un mensaje `capture:*` del servidor. Devuelve false si no es de la captura o no tiene forma. */
    receive(msg: { type: string } & Record<string, unknown>): boolean {
      const ref = typeof msg.ref === "string" ? msg.ref : "";
      const reply = (kind: string, ok: boolean, value: unknown) =>
        requests.settle(ref, ok ? { ok: true, value } : { ok: false, error: errorOf(msg) }, kind);
      switch (msg.type) {
        case "capture:opened":
          // El aviso solo si es el texto fijo del núcleo: ningún otro texto del servidor llega a la barra.
          return reply(KIND.open, msg.ok === true, { notice: msg.notice === CAPTURE_EMBED_UNAVAILABLE ? CAPTURE_EMBED_UNAVAILABLE : null });
        case "capture:closed":
          return reply(KIND.close, msg.ok === true, undefined);
        case "capture:cleared":
          return reply(KIND.clearData, msg.ok === true, undefined);
        case "capture:settings": {
          const value = msg.ok === true ? settingsOf(msg) : null;
          return reply(KIND.settings, value !== null, value);
        }
        case "capture:receipt": {
          const onEvent = requests.data<(event: CaptureTakeEvent) => void>(ref, KIND.take);
          if (!onEvent || typeof msg.operationId !== "string" || typeof msg.receipt !== "string" || !/^[0-9a-f]{32}$/.test(msg.receipt)) return false;
          onEvent({ type: "receipt", operationId: msg.operationId, receipt: msg.receipt });
          return true;
        }
        case "capture:proposalClosed":
          if (typeof msg.id !== "string" || !/^[0-9a-f]{32}$/.test(msg.id) || !CAPTURE_PROPOSAL_CLOSE_REASONS.includes(msg.reason as CaptureProposalCloseReason)) return false;
          emit({ type: "proposalClosed", id: msg.id, reason: msg.reason as CaptureProposalCloseReason });
          return true;
        case "capture:done": {
          if (msg.ok === true && msg.proposal && typeof msg.proposal === "object") {
            const p = msg.proposal as Record<string, unknown>;
            const coverage = readPageCoverage(p.coverage);
            if (coverage && typeof p.id === "string" && /^[0-9a-f]{32}$/.test(p.id) &&
                typeof p.decisionMs === "number" && Number.isInteger(p.decisionMs) && p.decisionMs >= 0 && p.decisionMs <= PAGE_DECISION_MS)
              return reply(KIND.take, true, { id: p.id, decisionMs: p.decisionMs, coverage } satisfies PageProposal);
          }
          const value = msg.ok === true ? captureResultOf(msg) : null;
          if (msg.unknown === true || (msg.ok === true && !value)) {
            return requests.settle(ref, { ok: false, error: new CaptureUnknown(LATE_TEXT, null) }, KIND.take);
          }
          return reply(KIND.take, value !== null, value);
        }
        case "capture:countdown":
        case "capture:ghost":
        case "capture:progress": {
          // Solo la captura pendiente con ese `ref`: un empuje de otra (o ya cancelada) se ignora.
          const onEvent = requests.data<(event: CaptureTakeEvent) => void>(ref, KIND.take);
          if (!onEvent) return false;
          const event = takeEventOf(msg);
          if (!event) return false;
          onEvent(event);
          return true;
        }
        case "capture:navigated": {
          // Bloqueada por la red de la captura: respuesta válida con su tipo (la barra muestra el aviso de bloqueo).
          const blocked = CAPTURE_BLOCK_KINDS.includes(msg.blocked as CaptureBlockKind) ? (msg.blocked as CaptureBlockKind) : null;
          if (msg.ok !== true && blocked) return requests.settle(ref, { ok: true, value: { blocked } }, KIND.navigate);
          return reply(KIND.navigate, msg.ok === true, { blocked: null, ...(isNavigationId(msg.navigationId) ? { navigationId: msg.navigationId } : {}) });
        }
        case "capture:picked": {
          if (requests.has(ref, KIND.children)) {
            const children = inspectionChildrenOf(msg.children);
            return reply(KIND.children, msg.ok === true && children !== null, children);
          }
          if (requests.has(ref, KIND.clearInspection)) return reply(KIND.clearInspection, msg.ok === true && msg.cleared === true, undefined);
          if (msg.activeKey !== undefined) {
            const choice = captureInspectionOf({ ...msg, locked: true });
            return reply(KIND.pick, msg.ok === true && !!choice, choice);
          }
          const label = msg.ok === true ? capturePickLabelOf(msg.label) : null;
          if (label === null) return reply(KIND.pick, false, null);
          const path = capturePickPathOf(msg.path, label);
          const keys = msg.keys;
          if (keys !== undefined && (!Array.isArray(keys) || keys.length !== path.length || !keys.every(isInspectionKey))) return reply(KIND.pick, false, null);
          return reply(KIND.pick, true, { label, path, ...(keys ? { keys } : {}) });
        }
        case "capture:zoomChanged":
          return reply(KIND.zoom, msg.ok === true, undefined);
        case "capture:deviceChanged":
          return reply(KIND.device, msg.ok === true, undefined);
        case "capture:folder": {
          // `ok: false` sin código = diálogo cerrado o carpeta rechazada por el escritorio: no es un error de la barra.
          if (msg.ok !== true && !captureCodeOf(msg.code)) return requests.settle(ref, { ok: true, value: { label: null } }, KIND.openFolder);
          return reply(KIND.openFolder, msg.ok === true, { label: captureFolderLabelOf(msg.label) });
        }
        case "capture:history":
          return reply(KIND.history, msg.ok === true, historyListOf(msg.entries));
        case "capture:state": {
          const view = captureViewOf(msg);
          if (!view) return false;
          emit({ type: "state", view });
          return true;
        }
        default:
          return false;
      }
    },
  };
}

function takeEventOf(msg: { type: string } & Record<string, unknown>): CaptureTakeEvent | null {
  if (msg.type === "capture:countdown") {
    const s = msg.seconds;
    return typeof s === "number" && Number.isSafeInteger(s) && s >= 0 && s <= Math.max(...CAPTURE_DELAYS) / 1000 ? { type: "countdown", seconds: s } : null;
  }
  if (msg.type === "capture:progress") {
    const step = CAPTURE_STEPS.find((s) => s === msg.step);
    if (!step) return null;
    const preparation = step === "prepare" ? readPagePreparation(msg.preparation) : null;
    return { type: "progress", step, ...(preparation ? { preparation } : {}) };
  }
  const ghost = captureGhostOf(msg);
  return ghost ? { type: "ghost", ghost } : null;
}

export type CaptureClient = ReturnType<typeof createCaptureClient>;
