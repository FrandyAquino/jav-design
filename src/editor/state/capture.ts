import type { PagePreparationProgress, PageProposal } from "../../core/web/pageCoverage.ts";
import {
  CAPTURE_COMPONENTIZE_DEFAULT,
  type CaptureOutput,
  type CaptureBlockKind,
  type CaptureBrowserState,
  type CaptureDelay,
  type CaptureErrorCode,
  type CaptureLoadError,
  type CaptureNavOp,
  type CaptureReadiness,
  type CaptureInspection,
  type CaptureRegionKind,
  type CaptureSourceName,
  type CaptureStep,
} from "../../core/editorProtocol.ts";
import { CAPTURE_ERROR_MESSAGES, CAPTURE_PROPOSAL_EXPIRED, CAPTURE_PROPOSAL_STALE } from "../../core/web/captureCopy.ts";
import { type PreviewZoom, type PreviewSettings, isWebDevice, type WebDevice } from "../../core/web/devices.ts";
import { normalizeUrlInput, parseCaptureAddress, WebUrlError } from "../../core/web/urlPolicy.ts";
import {
  addressIntent,
  DEFAULT_SEARCH_ENGINE,
  historySuggestions,
  isSearchEngine,
  type CaptureHistoryEntry,
  type CaptureSearchEngine,
} from "../../core/web/captureSearch.ts";
import { locate } from "../../core/model/tree.ts";
import {
  CaptureCanceled,
  CaptureUnknown,
  CaptureRequestError,
  createViewRectPublisher,
  isCaptureDelay,
  isCaptureRegion,
  type CaptureGhost,
  type CaptureChild,
  type CapturePickHandle,
  type CapturePush,
  type CaptureResult,
  type CaptureTakeEvent,
  type CaptureTakeHandle,
  type CaptureNavigated,
  type CaptureView,
  type CaptureViewRect,
} from "../services/captureClient.ts";
import { captureClient, confirmSiteRevision, hasSynchronizedDocument } from "../services/net.ts";
import { useEditor } from "./store.ts";
import { pushToast } from "./toasts.ts";
import { editorOriginPorts } from "./webImport.ts";

/**
 * Navegador de captura (spec 066 · fase 2, F2-T10). Estado externo (como `webImport.ts`, sin tocar store.ts) que
 * leen la barra y el fantasma con `useSyncExternalStore`. Las transiciones son una función pura (`reduceCapture`);
 * este módulo solo las conecta con el cliente WS, el store del editor y los avisos.
 */

export interface CaptureTarget {
  docId: string;
  pageId: string;
}

export interface CaptureState {
  bar: "hidden" | "shown";
  /**
   * Quién enseña la vista: el lateral del navegador (`panel`) o un frame web vivo del lienzo (`canvas`, que publica
   * su propio rectángulo). Con `canvas` no se pinta ni el lateral ni la barra flotante.
   */
  host: "panel" | "canvas";
  browser: CaptureBrowserState;
  /** Host + ruta de la pestaña (para la barra); nunca query ni fragmento. */
  url: string | null;
  /**
   * Dirección confirmada por la navegación en la forma canónica de un frame web (`origen + ruta`), o null. Es la que
   * se guarda al salir de un frame vivo; `url` es solo la etiqueta (sin esquema y recortada).
   */
  frameUrl: string | null;
  /** Contador de Esc en la página de un frame web vivo (lo sube el escritorio): el frame sale cuando cambia. */
  canvasEscape: number;
  /** Orden de navegación a la que pertenecen `url` y `frameUrl` (el escritorio la sube con cada navegación pedida). */
  navigationId: number | null;
  /**
   * Orden del último acuse de navegación (`capture:navigated`), o null desde que empieza otra. El acuse puede llegar
   * antes que el estado de la página nueva: `frameUrl` solo es de esa navegación con `navigationId >= navAck`.
   */
  navAck: number | null;
  readiness: CaptureReadiness | null;
  uncertain: CaptureTarget | null;
  recovery: "waiting" | "checking" | "review";
  canceling: boolean;
  retry: { region: CaptureRegionKind; key?: string; generation?: number; target: CaptureTarget } | null;
  region: CaptureRegionKind;
  delayMs: CaptureDelay;
  prepareOffscreen: boolean;
  pageProposal: (PageProposal & { deadline: number }) | null;
  preparation: PagePreparationProgress | null;
  /** «Agrupar repeticiones en componentes» (D7, F3-T7): preferencia del editor, recordada en este equipo. */
  componentize: boolean;
  /** «Capas editables» o «Como imagen» (se recuerda por equipo). */
  output: CaptureOutput;
  phase: "idle" | "countdown" | "running";
  step: CaptureStep | null;
  /** Inicio de la captura (para los segundos del paso); null en cuenta atrás. */
  startedAt: number | null;
  /** Segundos que quedan de cuenta atrás. */
  seconds: number | null;
  /** Documento y página fijados al pulsar «Capturar»: el lote va ahí aunque la persona cambie. */
  target: CaptureTarget | null;
  /** Fantasma en el lienzo, solo mientras el documento siga siendo el fijado. */
  ghost: (CaptureGhost & CaptureTarget) | null;
  /** Texto fijo listo para el bloque `role="alert"`. */
  error: string | null;
  errorCode: CaptureErrorCode | null;
  /** Último aviso de bloqueo de red del navegador. */
  blocked: CaptureBlockKind | null;
  settings: { remember: boolean; engine: CaptureSearchEngine } | null;
  /** «Recordar sesiones» cambiado con el navegador abierto: vale en la próxima apertura (la ayuda lo dice). */
  pendingRemember: boolean | null;
  // ── Vista integrada del escritorio (spec 066 · fase 4, F4-T6) ──
  /** Fuente del navegador de este editor: `desktop` solo en el renderer nativo con puente (lo decide el servidor). */
  source: CaptureSourceName;
  /** El servidor ya dijo qué fuente tiene esta apertura (primer `capture:state` o aviso de `capture:opened`). */
  sourceKnown: boolean;
  embedded: boolean;
  canBack: boolean;
  canForward: boolean;
  /** DevTools abiertas en la vista: no se captura hasta cerrarlas. */
  devtools: boolean;
  /** Etiqueta «{etiqueta} · {w}×{h}» del elemento elegido; null sin elemento (la región «Elemento» exige uno). */
  picked: string | null;
  /** Ruta retenida hasta la hoja original; activeKey identifica el segmento que se captura. */
  pickedPath: readonly string[];
  pickedKeys: readonly string[];
  omittedAfter?: number;
  activeKey: string | null;
  candidate: CaptureInspection | null;
  inspectionEnd?: CaptureView["inspectionEnd"];
  hoverLabel: string | null;
  hoverKey: string | null;
  /** «Elegir elemento» en curso (Esc lo cancela sin cerrar la barra). */
  picking: boolean;
  preview?: PreviewSettings;
  device: WebDevice;
  /** Nombre de la carpeta abierta con «Abrir carpeta…» (una línea, ≤ 60). */
  folderLabel: string | null;
  /** Borrador del campo «Dirección»; null = el campo enseña `url`. */
  address: string | null;
  /** Problema local del borrador (texto de 025, con mayúscula), o null. */
  addressProblem: string | null;
  navigating: boolean;
  /** Aviso fijo de `capture:opened` (vista integrada no disponible → Chrome con ventana). */
  notice: string | null;
  // ── Navegador integrado ──
  /** La página de la vista integrada carga (lo dice el escritorio). */
  loading: boolean;
  /** La página no cargó: sin conexión a internet o cualquier otro fallo. */
  loadError: CaptureLoadError | null;
  /** Historial (más recientes primero); null hasta pedirlo. Dato privado: solo del servidor por el WS. */
  history: CaptureHistoryEntry[] | null;
  /** Sugerencias bajo «Dirección» abiertas y la activa (−1 = ninguna). */
  suggestOpen: boolean;
  suggestActive: number;
  /** «Elemento padre» en curso. */
  parenting: boolean;
  /** La conexión se perdió con una captura en curso: el aviso lo dice (sobrevive al cambio de panel a barra). */
  interrupted: boolean;
}

export type CaptureEvent =
  | { type: "show" }
  | { type: "host"; host: CaptureState["host"] }
  | { type: "hide" }
  | { type: "opening" }
  | { type: "opened"; notice?: string | null }
  | { type: "openFailed"; error: string; code: CaptureErrorCode | null }
  | { type: "closed" }
  | { type: "view"; view: CaptureView }
  | { type: "field"; region?: unknown; delayMs?: unknown; componentize?: unknown; prepareOffscreen?: unknown; output?: unknown }
  | { type: "pageProposal"; proposal: CaptureState["pageProposal"] }
  | { type: "commitPage"; target: CaptureTarget; now: number }
  | { type: "take"; target: CaptureTarget; now: number; immediate?: boolean }
  | { type: "countdown"; seconds: number }
  | { type: "ghost"; ghost: CaptureGhost }
  | { type: "progress"; step: CaptureStep; now: number; preparation?: PagePreparationProgress }
  | { type: "done" }
  | { type: "cancelRequested" }
  | { type: "uncertain"; target: CaptureTarget; recovery: CaptureState["recovery"] }
  | { type: "reconciled" }
  | { type: "failed"; error: string; code: CaptureErrorCode | null; stale?: boolean; target?: CaptureTarget; noRetry?: boolean }
  | { type: "canceled" }
  | { type: "disconnected" }
  | { type: "docChanged"; docId: string }
  | { type: "settings"; remember: boolean; engine?: CaptureSearchEngine; browserOpen: boolean; saved?: boolean }
  | { type: "cleared" }
  | { type: "inspectionClear" }
  | { type: "candidateClear"; key: string }
  | { type: "pickStart" }
  | { type: "pickDone"; label: string; path: readonly string[]; keys?: readonly string[]; activeKey?: string; omittedAfter?: number }
  | { type: "pickEnd"; error?: string; code?: CaptureErrorCode | null }
  | { type: "address"; value: string }
  | { type: "addressDiscard" }
  | { type: "addressProblem"; url: string; message: string }
  | { type: "navigateStart"; url?: string; stop?: boolean }
  | { type: "navigated"; blocked: CaptureBlockKind | null; navigationId?: number }
  | { type: "navFailed"; error: string; code: CaptureErrorCode | null }
  | { type: "device"; device: unknown }
  | { type: "folder"; label: string | null }
  | { type: "history"; entries: CaptureHistoryEntry[] }
  | { type: "suggest"; open?: boolean; active?: number }
  | { type: "parentStart"; body?: boolean }
  | { type: "parentDone"; label: string; path: readonly string[]; keys?: readonly string[]; activeKey?: string; omittedAfter?: number }
  | { type: "parentEnd"; error?: string; code?: CaptureErrorCode | null };

export const CAPTURE_EVENT = "jav:capture-web";
export const CAPTURE_TOAST_GROUP = "web-capture";
const ECHO_MS = 5000;

export const INITIAL_CAPTURE_STATE: CaptureState = Object.freeze({
  bar: "hidden",
  host: "panel",
  browser: "closed",
  url: null,
  frameUrl: null,
  canvasEscape: 0,
  navigationId: null,
  navAck: null,
  readiness: null,
  uncertain: null,
  recovery: "waiting",
  canceling: false,
  retry: null,
  region: "viewport",
  delayMs: 0,
  prepareOffscreen: false,
  pageProposal: null,
  preparation: null,
  componentize: CAPTURE_COMPONENTIZE_DEFAULT,
  output: "layers",
  phase: "idle",
  step: null,
  startedAt: null,
  seconds: null,
  target: null,
  ghost: null,
  error: null,
  errorCode: null,
  blocked: null,
  settings: null,
  pendingRemember: null,
  source: "headed",
  sourceKnown: false,
  embedded: false,
  canBack: false,
  canForward: false,
  devtools: false,
  picked: null,
  pickedPath: [],
  pickedKeys: [], omittedAfter: undefined,
  activeKey: null,
  candidate: null,
  inspectionEnd: undefined,
  hoverLabel: null,
  hoverKey: null,
  picking: false,
  preview: undefined,
  device: "desktop",
  folderLabel: null,
  address: null,
  addressProblem: null,
  navigating: false,
  notice: null,
  loading: false,
  loadError: null,
  history: null,
  suggestOpen: false,
  suggestActive: -1,
  parenting: false,
  interrupted: false,
});

/** Lo que vive mientras vive la vista integrada: se borra al cerrar el navegador, al perder el socket o al borrar datos. */
const NO_EMBED = {
  readiness: null,
  frameUrl: null,
  navigationId: null,
  navAck: null,
  retry: null,
  source: "headed",
  sourceKnown: false,
  embedded: false,
  canBack: false,
  canForward: false,
  devtools: false,
  picked: null,
  pickedPath: [],
  pickedKeys: [], omittedAfter: undefined,
  activeKey: null,
  candidate: null,
  inspectionEnd: undefined,
  hoverLabel: null,
  hoverKey: null,
  picking: false,
  preview: undefined,
  device: "desktop",
  folderLabel: null,
  address: null,
  addressProblem: null,
  navigating: false,
  loading: false,
  loadError: null,
  suggestOpen: false,
  suggestActive: -1,
  parenting: false,
} as const;

/** La región «Elemento» solo vale en la vista integrada abierta y con un elemento elegido. */
export const canUseElement = (s: Pick<CaptureState, "embedded" | "browser" | "picked">): boolean => s.embedded && s.browser === "open" && s.picked !== null;

const IDLE = { pageProposal: null, preparation: null, canceling: false, phase: "idle", step: null, startedAt: null, seconds: null, target: null, ghost: null } as const;
export function captureSourceBlocked(s: Pick<CaptureState, "readiness" | "navigating" | "loading" | "loadError">): boolean {
  const r = s.readiness;
  return s.navigating || (r ? !(r.usable && ["ready", "partial", "stopped"].includes(r.phase)) : s.loading || !!s.loadError);
}

const busy = (s: CaptureState) => s.phase !== "idle";

/** Transiciones puras del navegador de captura. Un evento que no aplica devuelve el mismo objeto. */
export function reduceCapture(s: CaptureState, e: CaptureEvent): CaptureState {
  const next = step(s, e);
  // Sin elemento elegido (o sin vista integrada) «Elemento» vuelve a «Lo visible»; nunca a mitad de una captura.
  return next !== s && next.region === "element" && !busy(next) && !canUseElement(next) ? { ...next, region: "viewport" } : next;
}

function step(s: CaptureState, e: CaptureEvent): CaptureState {
  switch (e.type) {
    case "show":
      return { ...s, bar: "shown" };
    case "host":
      return s.host === e.host ? s : { ...s, host: e.host };
    case "hide":
      return { ...s, ...IDLE, bar: "hidden", host: "panel", interrupted: false, error: null, errorCode: null, blocked: null, picking: false, address: null, addressProblem: null, notice: null, suggestOpen: false, suggestActive: -1 };
    case "opening":
      // La barra nace con la apertura (un solo cambio): la presentación (lateral o flotante) se decide en `capturePresentation`.
      return { ...s, ...NO_EMBED, bar: "shown", browser: "opening", interrupted: false, error: null, errorCode: null, pendingRemember: null, notice: null };
    case "opened":
      // Con aviso, el servidor ya confirmó Chrome externo; sin él la fuente llega en el primer `capture:state`.
      return s.browser === "opening" ? { ...s, browser: "open", notice: e.notice ?? null, sourceKnown: s.sourceKnown || !!e.notice } : s;
    case "openFailed":
      return { ...s, ...NO_EMBED, browser: "closed", url: null, error: e.error, errorCode: e.code };
    case "closed":
      return { ...s, ...IDLE, ...NO_EMBED, browser: "closed", url: null, blocked: null };
    case "view": {
      const v = e.view;
      const open = v.state === "open";
      const embedded = open && v.source === "desktop" && v.embedded === true;
      const changed = !!v.readiness && s.readiness?.generation !== v.readiness.generation;
      const lock = embedded && !changed && v.picked === true && v.inspection?.locked ? v.inspection : null;
      const ended = embedded && v.inspectionEnd !== s.inspectionEnd ? v.inspectionEnd : undefined;
      const retain = embedded && !changed && v.picked === true;
      const candidate = embedded && !changed && s.picking && !v.inspectionEnd && !v.inspection?.locked ? v.inspection ?? null : null;
      const next: CaptureState = {
        ...s,
        browser: v.state,
        readiness: open ? v.readiness ?? null : null,
        retry: changed ? null : s.retry,
        url: open ? v.url : null,
        blocked: v.blocked ?? s.blocked,
        source: v.source === "desktop" ? "desktop" : "headed",
        sourceKnown: open,
        embedded,
        preview: embedded ? v.preview : undefined,
        canBack: embedded && v.canBack === true,
        canForward: embedded && v.canForward === true,
        devtools: embedded && v.devtools === true,
        // El servidor dice si sigue habiendo elemento (navegar lo suelta); la etiqueta es la de la última elección.
        picked: lock?.label ?? (retain ? s.picked : null),
        inspectionEnd: embedded ? v.inspectionEnd : undefined,
        activeKey: lock?.activeKey ?? (retain ? s.activeKey : null),
        candidate,
        hoverKey: embedded ? v.hoverKey ?? null : null,
        hoverLabel: embedded ? v.hoverLabel ?? null : null,
        omittedAfter: lock ? lock.omittedAfter : retain ? s.omittedAfter : undefined,
        pickedKeys: lock?.keys ?? (retain ? s.pickedKeys : []),
        pickedPath: lock?.path ?? (retain ? s.pickedPath : []),
        picking: embedded && !changed && s.picking,
        loading: embedded && v.loading === true,
        loadError: embedded ? (v.loadError ?? null) : null,
        frameUrl: embedded ? v.frameUrl ?? null : null,
        navigationId: embedded ? v.navigationId ?? null : null,
        canvasEscape: embedded && typeof v.canvasEscape === "number" ? v.canvasEscape : s.canvasEscape,
        ...(embedded ? {} : { folderLabel: null, navigating: false, suggestOpen: false, suggestActive: -1, parenting: false }),
        // Sin elegido (navegó, otra página): una subida pendiente ya no vale; su respuesta tardía se ignora.
        ...(embedded && (changed || ended || (v.picked !== true && s.picked && !s.picking)) ? { parenting: false } : {}),
        ...(!changed && ended === "changed" ? { error: "El elemento cambió. Vuelve a elegirlo.", errorCode: null } : {}),
      };
      // El navegador cerrado no deja una captura a medias en la barra (el servidor contesta `closedDuring`).
      return v.state === "closed" || v.state === "crashed" ? { ...next, ...NO_EMBED, ghost: null } : next;
    }
    case "field": {
      if (busy(s)) return s;
      const region = isCaptureRegion(e.region) && (e.region !== "element" || canUseElement(s)) ? e.region : s.region;
      const delayMs = isCaptureDelay(e.delayMs) ? e.delayMs : s.delayMs;
      const componentize = typeof e.componentize === "boolean" ? e.componentize : s.componentize;
      const prepareOffscreen = typeof e.prepareOffscreen === "boolean" ? e.prepareOffscreen : s.prepareOffscreen;
      const output = e.output === "layers" || e.output === "image" ? e.output : s.output;
      return region === s.region && delayMs === s.delayMs && componentize === s.componentize && prepareOffscreen === s.prepareOffscreen && output === s.output ? s : { ...s, region, delayMs, componentize, prepareOffscreen, output };
    }
    case "pageProposal":
      return { ...s, ...IDLE, pageProposal: e.proposal };
    case "commitPage":
      return { ...s, ...IDLE, pageProposal: null, phase: "running", step: "insert", target: e.target, startedAt: e.now };
    case "take":
      if (busy(s) || s.picking || s.uncertain || captureSourceBlocked(s)) return s;
      return s.delayMs > 0 && !e.immediate
        ? { ...s, retry: null, phase: "countdown", step: null, startedAt: null, seconds: s.delayMs / 1000, target: e.target, ghost: null, error: null, errorCode: null }
        : { ...s, retry: null, phase: "running", step: "snapshot", startedAt: e.now, seconds: null, target: e.target, ghost: null, error: null, errorCode: null };
    case "countdown":
      return s.phase === "countdown" ? { ...s, seconds: e.seconds } : s;
    case "ghost":
      // Solo en el documento fijado: si la persona ya cambió, el fantasma no se pinta en otro sitio.
      if (!busy(s) || s.canceling || !s.target) return s;
      return { ...s, ghost: { ...e.ghost, ...s.target } };
    case "progress":
      if (!busy(s)) return s;
      return { ...s, phase: "running", step: e.step, preparation: e.step === "prepare" ? e.preparation ?? s.preparation : null, seconds: null, startedAt: s.startedAt ?? e.now };
    case "uncertain":
      return { ...s, ...IDLE, uncertain: e.target, recovery: e.recovery, retry: null, error: null, errorCode: null };
    case "reconciled":
      return { ...s, uncertain: null, error: null, errorCode: null, interrupted: false };
    case "cancelRequested":
      return busy(s) ? { ...s, canceling: true, ghost: null } : s;
    case "done":
      return busy(s) ? { ...s, ...IDLE } : s;
    case "failed":
      return { ...s, ...IDLE, error: e.error, errorCode: e.code, retry: (s.target ?? e.target) && !e.stale && !e.noRetry ? { region: s.region, key: s.activeKey ?? undefined, generation: s.readiness?.generation, target: (s.target ?? e.target)! } : null };
    case "canceled":
      return busy(s) ? { ...s, ...IDLE } : s;
    case "disconnected": {
      // El servidor cierra el navegador al morir el socket dueño: la barra lo refleja y quita el fantasma.
      const wasActive = busy(s) || s.browser !== "closed";
      return {
        ...s,
        // Un segundo aviso (el reintento de conexión también falla) no borra el primero.
        interrupted: s.interrupted || busy(s),
        ...IDLE,
        ...NO_EMBED,
        browser: "closed",
        url: null,
        blocked: null,
        // El historial es de la conexión perdida (otro servidor al volver): se pide otra vez a la nueva.
        history: null,
        ...(wasActive ? { error: CAPTURE_ERROR_MESSAGES.disconnected, errorCode: "disconnected" as const } : {}),
      };
    }
    case "docChanged":
      return s.ghost && s.ghost.docId !== e.docId ? { ...s, ghost: null } : s;
    case "settings":
      return {
        ...s,
        settings: { remember: e.remember, engine: isSearchEngine(e.engine) ? e.engine : DEFAULT_SEARCH_ENGINE },
        pendingRemember: e.saved && e.browserOpen ? e.remember : e.browserOpen ? s.pendingRemember : null,
        history: e.saved && s.settings?.remember !== e.remember ? null : s.history,
      };
    case "cleared":
      // Borrar datos también vacía el historial (el servidor lo borra con lo demás).
      return { ...s, ...IDLE, ...NO_EMBED, bar: "hidden", browser: "closed", url: null, blocked: null, pendingRemember: null, history: [] };
    case "candidateClear":
      return s.picking && (s.candidate?.activeKey ?? s.hoverKey) === e.key ? { ...s, candidate: null, hoverKey: null, hoverLabel: null } : s;
    case "inspectionClear":
      return { ...s, picked: null, activeKey: null, pickedPath: [], pickedKeys: [], omittedAfter: undefined, candidate: null, hoverKey: null, hoverLabel: null, picking: false, parenting: false };
    case "pickStart":
      return s.embedded && s.browser === "open" && !busy(s) && !s.picking && !s.parenting && !s.devtools && !captureSourceBlocked(s) ? { ...s, picked: null, activeKey: null, pickedPath: [], pickedKeys: [], omittedAfter: undefined, candidate: null, hoverLabel: null, hoverKey: null, picking: true, error: null, errorCode: null } : s;
    case "pickDone":
      // Elegir rellena la región: «Elemento» queda seleccionada.
      return s.picking ? { ...s, picking: false, picked: e.label, pickedPath: e.path, pickedKeys: e.keys ?? [], omittedAfter: e.omittedAfter, activeKey: e.activeKey ?? e.keys?.at(-1) ?? null, candidate: null, hoverLabel: null, hoverKey: null, ...(busy(s) ? {} : { region: "element" as const }) } : s;
    case "pickEnd":
      if (!s.picking) return s;
      return { ...s, candidate: null, hoverLabel: null, hoverKey: null, picking: false, ...(e.error ? { error: e.error, errorCode: e.code ?? null } : {}) };
    case "address":
      // Escribir abre las sugerencias sin ninguna activa (Enter usa lo escrito).
      return s.address === e.value && s.addressProblem === null && s.suggestOpen && s.suggestActive === -1
        ? s
        : { ...s, address: e.value, addressProblem: null, suggestOpen: true, suggestActive: -1 };
    case "addressDiscard":
      return s.address === null && s.addressProblem === null && !s.suggestOpen ? s : { ...s, address: null, addressProblem: null, suggestOpen: false, suggestActive: -1 };
    case "addressProblem":
      return { ...s, address: e.url, addressProblem: e.message };
    case "navigateStart":
      if (!s.embedded || s.browser !== "open") return s;
      if (e.stop) return { ...s, navigating: true, suggestOpen: false, suggestActive: -1 };
      return { ...s, retry: null, blocked: null, picking: false, parenting: false, picked: null, activeKey: null, candidate: null, pickedPath: [], pickedKeys: [], omittedAfter: undefined, navigating: true, navAck: null, error: null, errorCode: null, loadError: null, suggestOpen: false, suggestActive: -1, ...(e.url !== undefined ? { address: e.url, addressProblem: null } : {}) };
    case "navigated":
      if (!s.navigating) return s;
      // Bloqueada: el campo conserva lo escrito y la barra enseña el aviso de bloqueo.
      return e.blocked ? { ...s, navigating: false, blocked: e.blocked } : { ...s, navigating: false, navAck: e.navigationId ?? null, address: null, addressProblem: null };
    case "navFailed":
      return s.navigating ? { ...s, navigating: false, error: e.error, errorCode: e.code } : s;
    case "device":
      return isWebDevice(e.device) && e.device !== s.device && s.embedded ? { ...s, device: e.device } : s;
    case "folder":
      return e.label === s.folderLabel ? s : { ...s, folderLabel: e.label };
    case "history": {
      const active = Math.min(s.suggestActive, captureSuggestions({ ...s, history: e.entries }).length - 1);
      return { ...s, history: e.entries, suggestActive: active };
    }
    case "suggest": {
      const open = e.open ?? s.suggestOpen;
      const n = captureSuggestions(s).length;
      const want = typeof e.active === "number" && Number.isInteger(e.active) ? e.active : s.suggestActive;
      const active = !open || want < 0 || want >= n ? -1 : want;
      return open === s.suggestOpen && active === s.suggestActive ? s : { ...s, suggestOpen: open, suggestActive: active };
    }
    case "parentStart":
      return s.embedded && s.browser === "open" && !busy(s) && !s.devtools && !s.parenting && !captureSourceBlocked(s) && (s.picked !== null || !!s.candidate || e.body) ? { ...s, parenting: true, error: null, errorCode: null } : s;
    case "parentDone":
      return s.parenting ? { ...s, picking: false, parenting: false, picked: e.label, pickedPath: e.path, pickedKeys: e.keys ?? [], omittedAfter: e.omittedAfter, activeKey: e.activeKey ?? e.keys?.at(-1) ?? null, candidate: null, hoverLabel: null, hoverKey: null, ...(busy(s) ? {} : { region: "element" as const }) } : s;
    case "parentEnd":
      return s.parenting ? { ...s, parenting: false, ...(e.error ? { error: e.error, errorCode: e.code ?? null } : {}) } : s;
  }
}

/** El campo de dirección consume Escape mientras se edita. En los demás controles lo consume antes el inspector. */
export function captureEscapeAction(
  s: Pick<CaptureState, "picking" | "address" | "addressProblem"> &
    Partial<Pick<CaptureState, "parenting" | "candidate" | "hoverKey" | "picked">> & { suggestions?: number },
  addressFocused = false,
): "cancelPick" | "clearCandidate" | "repick" | "leaveInspection" | "keepInspection" | "closeSuggestions" | "discardAddress" | "close" {
  const addressAction = (s.suggestions ?? 0) > 0 ? "closeSuggestions" : s.address !== null || s.addressProblem !== null ? "discardAddress" : "close";
  if (addressFocused && addressAction !== "close") return addressAction;
  if (addressFocused && (s.picking || s.parenting || s.picked)) return "keepInspection";
  if (s.parenting) return "leaveInspection";
  if (s.picking) return s.candidate || s.hoverKey ? "clearCandidate" : "cancelPick";
  if (s.picked) return "repick";
  return addressAction;
}

/** Flechas en las sugerencias: de la última a «ninguna» (−1, lo escrito) y vuelta a la primera. */
export function nextSuggestion(active: number, count: number, dir: 1 | -1): number {
  if (count <= 0) return -1;
  const slots = count + 1; // −1 = lo escrito
  return ((active + 1 + dir + slots) % slots) - 1;
}

/**
 * Sugerencias bajo «Dirección» (navegador integrado): entradas del historial que contienen lo escrito. Solo con la
 * vista integrada abierta, sin captura en curso y con historial cargado.
 */
export function captureSuggestions(s: Pick<CaptureState, "history" | "address" | "embedded" | "browser" | "phase">): CaptureHistoryEntry[] {
  if (!s.history || !s.embedded || s.browser !== "open" || s.phase !== "idle") return [];
  return historySuggestions(s.history, s.address ?? "");
}

/**
 * Problema local de lo escrito en «Dirección», con el mismo `normalizeUrlInput` y los mismos textos de 025 (puerto
 * de Jav en local, esquema, credenciales…). Devuelve la URL normalizada y el problema (o null).
 */
export function captureAddressProblem(raw: string, javPorts: ReadonlySet<number>): { url: string; problem: string | null } {
  const url = normalizeUrlInput(raw);
  try {
    parseCaptureAddress(url, javPorts);
    return { url, problem: null };
  } catch (err) {
    if (!(err instanceof WebUrlError)) throw err;
    return { url, problem: err.message[0]!.toUpperCase() + err.message.slice(1) };
  }
}

/**
 * Aviso `components` del catálogo (`WEB_WARNINGS.components` de `core/web/webImport.ts`, que es del servidor y no entra
 * en el bundle del editor): el mensaje del aviso ya lo dice, así que no se cuenta dos veces. La prueba del modelo
 * comprueba que esta forma casa con el catálogo.
 */
export const COMPONENTS_NOTICE = /^\d[\d.\u00a0\u202f ]* repetici(?:ón|ones) se agrup(?:ó|aron) como componentes?\.$/u;

/** « · {k} repeticiones como componentes» (§ Experiencia, fase 3); vacío sin repeticiones agrupadas. */
export const componentsSuffix = (k: number): string =>
  !Number.isSafeInteger(k) || k <= 0 ? "" : k === 1 ? " · 1 repetición como componente" : ` · ${k} repeticiones como componentes`;

/**
 * Aviso de éxito: «Captura creada: «{nombre}» · {n} capas» (+ « · {k} repeticiones como componentes» y « · {n} avisos»,
 * lista en el `tip`). El aviso `components` del catálogo ya lo dice el mensaje: no cuenta como aviso aparte.
 */
export function captureSuccessToast(
  result: Pick<CaptureResult, "name" | "nodes" | "warnings"> & Partial<Pick<CaptureResult, "components">>,
): { message: string; tip?: string; duration: number } {
  const layers = result.nodes === 1 ? "1 capa" : `${result.nodes} capas`;
  const k = result.components ?? 0;
  const suffix = componentsSuffix(k);
  const warnings = suffix ? result.warnings.filter((w) => !COMPONENTS_NOTICE.test(w)) : result.warnings;
  const head = `Captura creada: «${result.name}» · ${layers}${suffix}`;
  const n = warnings.length;
  if (n === 0) return { message: head, duration: suffix ? 6000 : 4000 };
  return { message: `${head} · ${n === 1 ? "1 aviso" : `${n} avisos`}`, tip: warnings.join("\n"), duration: 8000 };
}

/** Clave de la preferencia «Agrupar repeticiones en componentes» (por equipo, como las demás `jav.*` del lienzo). */
export const COMPONENTIZE_KEY = "jav.capture.componentize";

/** Lee la preferencia guardada; sin almacenamiento o sin valor, `CAPTURE_COMPONENTIZE_DEFAULT`. */
export function loadComponentize(storage: Pick<Storage, "getItem"> | null): boolean {
  try {
    const v = storage?.getItem(COMPONENTIZE_KEY);
    return v === "0" ? false : v === "1" ? true : CAPTURE_COMPONENTIZE_DEFAULT;
  } catch {
    return CAPTURE_COMPONENTIZE_DEFAULT;
  }
}

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Clave de «Capas editables» / «Como imagen». */
export const OUTPUT_KEY = "jav.capture.output";

export function loadOutput(storage: Pick<Storage, "getItem"> | null): CaptureOutput {
  try {
    return storage?.getItem(OUTPUT_KEY) === "image" ? "image" : "layers";
  } catch {
    return "layers";
  }
}

function saveOutput(value: CaptureOutput): void {
  try {
    browserStorage()?.setItem(OUTPUT_KEY, value);
  } catch {
    // Almacenamiento lleno o bloqueado: vale para esta sesión.
  }
}

function saveComponentize(value: boolean): void {
  try {
    browserStorage()?.setItem(COMPONENTIZE_KEY, value ? "1" : "0");
  } catch {
    // Almacenamiento lleno o bloqueado: vale para esta sesión.
  }
}

// ── Almacén externo ───────────────────────────────────────────────────────────────────────────────

let state: CaptureState = { ...INITIAL_CAPTURE_STATE, componentize: loadComponentize(browserStorage()), output: loadOutput(browserStorage()) };
const listeners = new Set<() => void>();
let job: CaptureTakeHandle | null = null;
let proposalAttempt: Attempt | null = null;
let proposalTimer: ReturnType<typeof setTimeout> | null = null;
type Attempt = {
  operationId: string; receipt?: string; lookup?: symbol; cancelReason?: "manual" | "source" | "destination"; target: CaptureTarget;
  /** Frame web vivo: la imagen es su relleno; `settled` avisa del desenlace (true = guardada). */
  fillFrame?: string;
  /** `id`: la raíz insertada o rellenada, cuando se guardó. */
  settled?: (ok: boolean, id?: string) => void;
  /** «Capas» del frame web: capas editables aunque el lateral prefiera imagen; lo hereda el panel de su propuesta. */
  layers?: boolean;
};
let attempt: Attempt | null = null;
let navSequence = 0;

function reportCapture(result: CaptureResult, target: CaptureTarget, cancelRequested = false, fillFrame?: string): void {
  if (fillFrame) {
    // Relleno de un frame web: el frame ya está a la vista; sin seleccionar ni encuadrar.
    pushToast({ message: "Captura guardada en el frame web", tip: "Se puede deshacer en un paso.", tone: "info", actions: [], duration: 3000, group: CAPTURE_TOAST_GROUP });
    return;
  }
  const toast = captureSuccessToast(result);
  if (cancelRequested) toast.message += ". La captura se insertó antes de cancelarla.";
  toast.tip = [toast.tip, "La importación se puede deshacer en un paso."].filter(Boolean).join("\n");
  pushToast({ ...toast, tone: "info", actions: [], group: CAPTURE_TOAST_GROUP });
  revealWhenPresent(result.id, target);
}

const staleText = (reason: "source" | "destination" | "manual") => {
  const cause = reason === "source" ? "cambió la página de origen" : reason === "destination" ? "cambió el documento o la página de destino" : "el origen o el destino dejó de estar disponible";
  return `La captura se canceló porque ${cause}. Revisa la selección antes de importar.`;
};

function finishCaptureFailure(current: Attempt, err: unknown): void {
  const code = errorCode(err);
  // Cancelar (botón o Escape en la vista nativa) no es un fallo; un plazo agotado ni un origen cambiado son «cancelaciones».
  if (err instanceof CaptureCanceled || code === "canceled") {
    if (!current.cancelReason || current.cancelReason === "manual") return dispatch({ type: "canceled" });
    return dispatch({ type: "failed", error: staleText(current.cancelReason), code: "stale", stale: true });
  }
  if (code === "stale") {
    dispatch({ type: "failed", error: current.cancelReason ? staleText(current.cancelReason) : CAPTURE_ERROR_MESSAGES.stale, code: "stale", stale: true });
    return;
  }
  if (errorCode(err) === "disconnected") {
    dispatch({ type: "failed", error: "La conexión se perdió antes de insertar la captura.", code: null, ...(current.fillFrame ? { noRetry: true } : {}) });
    return;
  }
  dispatch({ type: "failed", error: errorText(err), code: errorCode(err), ...(current.fillFrame ? { noRetry: true } : {}) });
}

function recoverAttempt(): void {
  const current = attempt;
  const editor = useEditor.getState();
  if (!current || !state.uncertain || state.recovery !== "waiting" || !editor.connected ||
      editor.docId !== current.target.docId || editor.pageId !== current.target.pageId) return;
  if (!current.receipt) {
    dispatch({ type: "uncertain", target: current.target, recovery: "review" });
    return;
  }
  const lookup = Symbol();
  current.lookup = lookup;
  dispatch({ type: "uncertain", target: current.target, recovery: "checking" });
  void captureClient.recover(current.operationId, current.receipt).then(
    result => {
      if (attempt !== current || current.lookup !== lookup) return;
      attempt = null;
      dispatch({ type: "reconciled" });
      // Un relleno de frame web que el servidor ya guardó se informa como tal y cierra su espera (`settled`).
      reportCapture(result, current.target, !!current.cancelReason, current.fillFrame);
      current.settled?.(true, result.id);
    },
    (err: unknown) => {
      if (attempt !== current || current.lookup !== lookup) return;
      if (err instanceof CaptureUnknown && err.code === "disconnected" && !useEditor.getState().connected) {
        dispatch({ type: "uncertain", target: current.target, recovery: "waiting" });
      } else if (err instanceof CaptureUnknown) {
        dispatch({ type: "uncertain", target: current.target, recovery: "review" });
      } else {
        attempt = null;
        dispatch({ type: "reconciled" });
        finishCaptureFailure(current, err);
        current.settled?.(false);
      }
    },
  );
}

type CaptureReview = "layers" | "missingDocument" | "missingPage";

/** El catálogo pertenece al documento visible. Las páginas de otro documento solo se comprueban al volver a él. */
export function availableCaptureReview(s: Pick<CaptureState, "uncertain" | "recovery">, editor = useEditor.getState()): CaptureReview | null {
  const target = s.uncertain;
  if (!target || !editor.connected || !editor.doc || !hasSynchronizedDocument()) return null;
  if (editor.docId === target.docId) {
    if (!editor.doc.pages.some(page => page.id === target.pageId)) return "missingPage";
    return s.recovery === "review" && editor.pageId === target.pageId ? "layers" : null;
  }
  const catalog = editor.documents;
  return catalog.some(d => d.id === editor.docId) && !catalog.some(d => d.id === target.docId) ? "missingDocument" : null;
}

export async function confirmCaptureReviewed(review: CaptureReview = "layers"): Promise<void> {
  const current = attempt;
  const editor = useEditor.getState();
  if (!current || availableCaptureReview(state, editor) !== review) return;
  try {
    const confirmed = await confirmSiteRevision(editor.docId);
    confirmed.assertCurrent();
    if (attempt !== current || availableCaptureReview(state) !== review) return;
  } catch {
    if (attempt === current) dispatch({ type: "failed", error: "Espera a que se sincronice el documento y vuelve a confirmar la revisión.", code: null });
    return;
  }
  attempt = null;
  dispatch({ type: "reconciled" });
}

let pickJob: CapturePickHandle | null = null;
/** Turno de la última subida por la ruta: una respuesta de una anterior (o de antes de soltar el elegido) no cuenta. */
let parentSeq = 0;
/** `capture:viewRect` uno por fotograma como mucho, y solo con la vista integrada abierta. */
const viewRects = createViewRectPublisher(
  (rect) => captureClient.viewRect(rect),
  () => state.embedded && state.browser === "open",
);

function dispatch(event: CaptureEvent): void {
  const next = reduceCapture(state, event);
  if (next === state) return;
  const before = state;
  state = next;
  // La vista integrada aparece: el escritorio no sabe aún dónde ponerla (se manda el último rectángulo); desaparece:
  // nada pendiente.
  const live = (x: CaptureState) => x.embedded && x.browser === "open";
  if (live(next) && !live(before)) viewRects.resend();
  else if (!live(next) && live(before)) viewRects.reset();
  if (before.picking && !next.picking && pickJob) {
    // La barra dejó de elegir por otro motivo (cerrada, socket perdido): el servidor también deja de esperar.
    const current = pickJob;
    pickJob = null;
    current.cancel();
  }
  listeners.forEach((fn) => fn());
}

export function getCapture(): CaptureState {
  return state;
}

export function subscribeCapture(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

const errorText = (err: unknown) => (err instanceof CaptureRequestError ? err.message : CAPTURE_ERROR_MESSAGES.convert);
const errorCode = (err: unknown) => (err instanceof CaptureRequestError ? err.code : null);

/** Turno de la última apertura: la respuesta (o el fallo) de una anterior, cerrada o sustituida, no pisa la actual. */
let openSeq = 0;
let historySeq = 0;

function requestOpen(embedded = false): void {
  if (state.browser === "opening" || state.browser === "open") return;
  if (!useEditor.getState().connected) {
    dispatch({ type: "show" });
    dispatch({ type: "openFailed", error: CAPTURE_ERROR_MESSAGES.disconnected, code: "disconnected" });
    return;
  }
  const seq = ++openSeq;
  dispatch({ type: "opening" });
  captureClient.open(embedded ? { embedded: true } : {}).then(
    (reply) => seq === openSeq && dispatch({ type: "opened", notice: reply?.notice ?? null }),
    (err: unknown) => seq === openSeq && dispatch({ type: "openFailed", error: errorText(err), code: errorCode(err) }),
  );
}

/**
 * Frame web vivo (escritorio): la misma sesión de la vista integrada, sin lateral; el frame publica el rectángulo.
 * Devuelve false sin conexión. La red, los permisos y el aislamiento son los de siempre (no cambia nada en el puente).
 */
export function openCaptureOnCanvas(): number {
  if (!useEditor.getState().connected) return 0;
  const token = ++canvasSeq;
  canvasOwner = token;
  dispatch({ type: "host", host: "canvas" });
  // Solo la vista integrada: sin puente el servidor responde `noEmbed` en vez de abrir Chrome con ventana.
  if (state.browser === "open" || state.browser === "opening") dispatch({ type: "show" });
  requestOpen(true);
  return token;
}

/**
 * Turno del frame web que abrió la vista en el lienzo (`openCaptureOnCanvas`): navegar, guardar la dirección y cerrar
 * solo valen para ese turno. Otro frame, el lateral o un cierre ajeno (que devuelve `host` a `panel`) lo invalidan.
 */
let canvasSeq = 0;
let canvasOwner = 0;
export function ownsCaptureCanvas(token: number): boolean {
  return token !== 0 && token === canvasOwner && state.host === "canvas";
}

/** Cierra la vista solo si sigue siendo del frame `token` (un frame que se desmonta nunca cierra la de otro). */
export function closeCaptureFor(token: number): void {
  if (!ownsCaptureCanvas(token)) return;
  canvasOwner = 0;
  closeCapture();
}

/** Abre una dirección ya comprobada en la vista integrada (frame web vivo). */
export function navigateCaptureTo(url: string): boolean {
  if (!canNavigate()) return false;
  return navigateTo(url, javPortsHere());
}

/** Texto de la barra del frame web: dirección o búsqueda, como «Dirección» del navegador integrado. */
export function submitCaptureText(text: string): boolean {
  if (!canNavigate()) return false;
  const intent = addressIntent(text);
  if (intent.kind === "empty") return false;
  return intent.kind === "url" ? navigateTo(intent.url, javPortsHere()) : searchFor(intent.query);
}

/** «Capturar web…»: abre el navegador (si no lo está ya) y muestra la barra en el mismo cambio de estado. */
export function openCapture(): void {
  // Ya abierto o abriéndose, solo se vuelve a mostrar; si no, `opening` trae la barra y no hay un cuadro intermedio.
  if (state.browser === "open" || state.browser === "opening") dispatch({ type: "show" });
  requestOpen();
}

/** «Abrir de nuevo» tras `closed`/`crashed` o un error al abrir. */
export function reopenBrowser(): void {
  requestOpen();
}

/** X «Cerrar navegador de captura» (o Escape): cancela lo que esté en curso, cierra Chrome y oculta la barra. */
export function closeCapture(): void {
  cancelCapturePick();
  cancelCapture();
  // Lo que conteste una apertura anterior a este cierre ya no aplica.
  openSeq++;
  const wasOpen = state.browser === "open" || state.browser === "opening";
  dispatch({ type: "hide" });
  dispatch({ type: "closed" });
  if (wasOpen) captureClient.close().catch(() => {});
}

export function setCaptureField(patch: { region?: CaptureRegionKind; delayMs?: CaptureDelay; componentize?: boolean; prepareOffscreen?: boolean; output?: CaptureOutput }): void {
  const before = state.componentize;
  const beforeOutput = state.output;
  dispatch({ type: "field", ...patch });
  // Solo se recuerda lo que el estado aceptó (en curso, el cambio se ignora y no se guarda).
  if (state.componentize !== before) saveComponentize(state.componentize);
  if (state.output !== beforeOutput) saveOutput(state.output);
}

/**
 * «Capturar». Devuelve false si no se envió nada (sin conexión, sin página o ya en curso). El documento y la
 * página activos quedan fijados aquí: el servidor fija los mismos del socket dueño.
 */
export function takeCapture(region = state.region, pane?: number, frame?: { fillFrame: string; fillFrameUrl: string; settled?: (ok: boolean) => void }, opts?: { layers?: boolean; settled?: (ok: boolean, id?: string) => void }): boolean {
  const editor = useEditor.getState();
  if (state.phase !== "idle" || state.browser !== "open" || !state.url || !editor.connected || !editor.docId) return false;
  // Vista integrada: ni con DevTools abiertas, ni eligiendo, ni «Elemento» sin elemento (el servidor también lo rechaza).
  if (state.picking || state.parenting || (state.embedded && state.devtools) || (region === "element" && !canUseElement(state))) return false;
  if (state.uncertain || attempt || captureSourceBlocked(state)) return false;
  const proposalId = state.pageProposal?.id;
  if (pane !== undefined && (!proposalId || region !== "page")) return false;
  if (proposalId && pane === undefined) return false;
  const target = { docId: editor.docId, pageId: editor.pageId };
  if (frame && (region !== "viewport" || pane !== undefined || !state.embedded)) return false;
  if (frame && opts?.layers) return false;
  // Elegir un panel de la propuesta es otra toma de la misma petición: conserva sus capas y su desenlace.
  const inherited = pane !== undefined ? proposalAttempt : null;
  const layers = !!(opts?.layers ?? inherited?.layers);
  const settled = frame?.settled ?? opts?.settled ?? inherited?.settled;
  const current: Attempt = { operationId: crypto.randomUUID(), target, ...(frame ? { fillFrame: frame.fillFrame } : {}), ...(settled ? { settled } : {}), ...(layers ? { layers } : {}) };
  // Un frame web siempre «Como imagen», solo en esta toma: la preferencia del lateral no cambia. «Capas» del frame
  // web vivo fuerza capas editables, también solo en esta toma.
  const imageOutput = !layers && (!!frame || (state.output === "image" && state.embedded && pane === undefined));
  const handle = captureClient.take({
    operationId: current.operationId, expectedGeneration: state.readiness?.generation,
    expectedDocId: target.docId, expectedPageId: target.pageId, region,
    targetKey: region === "element" ? state.activeKey ?? undefined : undefined,
    // «Como imagen» solo existe en la vista integrada; con Chrome externo se importan capas y la preferencia queda.
    delayMs: frame ? 0 : state.delayMs, componentize: state.componentize, output: imageOutput ? "image" : "layers",
    ...(frame ? { fillFrame: frame.fillFrame, fillFrameUrl: frame.fillFrameUrl } : {}),
    prepareOffscreen: region === "page" && !imageOutput && state.prepareOffscreen,
    pane, proposalId: pane !== undefined ? proposalId : undefined,
  }, event => captureEvent(handle, current, event));
  if (!handle.ref) {
    handle.promise.catch(() => {});
    return false;
  }
  if (proposalId) clearPageProposal();
  // La región es parámetro de la toma; solo las del lateral la recuerdan (un frame web no cambia «Lo visible»).
  if (!frame && !layers) dispatch({ type: "field", region });
  job = handle;
  attempt = current;
  dispatch({ type: "take", target, now: Date.now(), ...(frame ? { immediate: true } : {}) });
  settleTake(handle, current);
  return true;
}

function captureEvent(handle: CaptureTakeHandle, current: Attempt, event: CaptureTakeEvent): void {
  if (job !== handle) return;
  if (event.type === "receipt") {
    if (event.operationId === current.operationId) current.receipt = event.receipt;
  } else if (event.type === "countdown") dispatch({ type: "countdown", seconds: event.seconds });
  else if (event.type === "progress") dispatch({ type: "progress", step: event.step, now: Date.now(), preparation: event.preparation });
  else {
    dispatch({ type: "ghost", ghost: event.ghost });
    dispatch({ type: "docChanged", docId: useEditor.getState().docId });
  }
}

function settleTake(handle: CaptureTakeHandle, current: Attempt): void {
  const { target } = current;
  handle.promise.then(
    (result) => {
      if (job !== handle) return;
      job = null;
      attempt = null;
      if ("coverage" in result) {
        if (current.cancelReason) {
          // La cancelación pedida ganó la carrera a la propuesta: se libera sin enseñarla.
          void captureClient.decidePage(result.id, false).promise.catch(() => {});
          if (current.cancelReason === "manual") dispatch({ type: "done" });
          else dispatch({ type: "failed", error: staleText(current.cancelReason), code: "stale", stale: true });
          return;
        }
        proposalAttempt = current;
        if (proposalTimer) clearTimeout(proposalTimer);
        proposalTimer = setTimeout(() => closePageProposal("expired"), result.decisionMs);
        dispatch({ type: "pageProposal", proposal: { ...result, deadline: Date.now() + result.decisionMs } });
        return;
      }
      dispatch({ type: "done" });
      reportCapture(result, target, !!current.cancelReason, current.fillFrame);
      current.settled?.(true, result.id);
    },
    (err: unknown) => {
      if (job !== handle) return;
      job = null;
      if (err instanceof CaptureUnknown) {
        dispatch({ type: "uncertain", target, recovery: "waiting" });
        recoverAttempt();
        return;
      }
      attempt = null;
      finishCaptureFailure(current, err);
      current.settled?.(false);
    },
  );
}

function clearPageProposal(): void {
  proposalAttempt = null;
  if (proposalTimer) clearTimeout(proposalTimer);
  proposalTimer = null;
  dispatch({ type: "pageProposal", proposal: null });
}

/**
 * Cierra la propuesta de página parcial sin importar nada y dice por qué: la persona la descartó (`manual`, sin
 * aviso), se acabó el tiempo de decisión (`expired`, con «Reintentar») o la vista/destino cambió (`stale`).
 */
function closePageProposal(reason: "manual" | "expired" | "stale", notifyServer = true): void {
  const proposal = state.pageProposal;
  const current = proposalAttempt;
  if (!proposal) return;
  clearPageProposal();
  if (notifyServer) void captureClient.decidePage(proposal.id, false).promise.catch(() => {});
  current?.settled?.(false);
  if (reason === "expired") dispatch({ type: "failed", error: CAPTURE_PROPOSAL_EXPIRED, code: "timeout", target: current?.target });
  else if (reason === "stale") dispatch({ type: "failed", error: CAPTURE_PROPOSAL_STALE, code: "stale", stale: true });
}

export function decideCapturePage(accept: boolean): void {
  const proposal = state.pageProposal;
  const current = proposalAttempt;
  if (!proposal || !current || job) return;
  if (proposal.deadline <= Date.now()) return closePageProposal("expired");
  if (!accept) return closePageProposal("manual");
  clearPageProposal();
  const handle = captureClient.decidePage(proposal.id, true, event => captureEvent(handle, current, event));
  job = handle;
  attempt = current;
  dispatch({ type: "commitPage", target: current.target, now: Date.now() });
  settleTake(handle, current);
}

/** «Cancelar» en la cuenta atrás o durante la captura. */
export function cancelCapture(reason: NonNullable<Attempt["cancelReason"]> = "manual"): void {
  if (state.pageProposal) return closePageProposal(reason === "manual" ? "manual" : "stale");
  const current = job;
  if (!current || state.canceling) return;
  if (attempt) attempt.cancelReason = reason;
  dispatch({ type: "cancelRequested" });
  current.cancel();
}

// ── Vista integrada del escritorio (F4-T6) ─────────────────────────────────────────────────────────────

/** Rectángulo de la zona de la vista (px CSS); `w = h = 0` la oculta. Se agrupa a uno por fotograma. */
export function publishCaptureViewRect(rect: CaptureViewRect): void {
  viewRects.publish(state.host === "canvas" ? { ...rect, canvas: true } : rect);
}

/** «Elegir elemento»: el elemento que la persona pulse en la vista rellena la región «Elemento». */
export function pickCaptureElement(): boolean {
  if (!useEditor.getState().connected) return false;
  const before = state;
  dispatch({ type: "pickStart" });
  if (state === before) return false;
  const handle = captureClient.pick();
  if (!handle.ref) {
    handle.promise.catch(() => {});
    dispatch({ type: "pickEnd" });
    return false;
  }
  pickJob = handle;
  handle.promise.then(
    ({ label, path, keys, activeKey, omittedAfter }) => {
      if (pickJob !== handle) return;
      pickJob = null;
      dispatch({ type: "pickDone", label, path, keys, activeKey, omittedAfter });
    },
    (err: unknown) => {
      if (pickJob !== handle) return;
      pickJob = null;
      if (err instanceof CaptureCanceled || errorCode(err) === "canceled") dispatch({ type: "pickEnd" });
      else if (errorCode(err) === "disconnected") dispatch({ type: "disconnected" });
      else dispatch({ type: "pickEnd", error: errorText(err), code: errorCode(err) });
    },
  );
  return true;
}

/** Esc o «Elegir elemento» otra vez durante la elección: la cancela sin cerrar la barra. */
export function cancelCapturePick(): void {
  const current = pickJob;
  pickJob = null;
  current?.cancel();
  dispatch({ type: "pickEnd" });
}

/** Escape durante una importación siempre cancela primero la operación en curso. */
export function escapeCapture(addressFocused = false): void {
  if (state.pageProposal || busy(state)) return cancelCapture();
  const action = captureEscapeAction({ ...state, suggestions: state.suggestOpen ? captureSuggestions(state).length : 0 }, addressFocused);
  switch (action) {
    case "leaveInspection": return leaveCaptureInspection();
    case "keepInspection": return;
    case "clearCandidate": {
      const key = state.candidate?.activeKey ?? state.hoverKey;
      if (key) void captureClient.clearInspection().then(
        () => dispatch({ type: "candidateClear", key }),
        () => {},
      );
      return;
    }
    case "repick": pickCaptureElement(); return;
    case "cancelPick": return cancelCapturePick();
    case "closeSuggestions": return dispatch({ type: "suggest", open: false });
    case "discardAddress": return dispatch({ type: "addressDiscard" });
    case "close": return closeCapture();
  }
}

/** Escribir en «Dirección»: solo el borrador (no navega). */
export function setCaptureAddress(value: string): void {
  dispatch({ type: "address", value });
}

/** La validación final de los puertos de Jav ocurre en la fuente de captura. */
function javPortsHere(): ReadonlySet<number> {
  return editorOriginPorts(typeof location === "undefined" ? undefined : location);
}

/** Respuesta de una navegación pedida desde la barra (dirección, búsqueda o historial). */
function navigationReply(promise: Promise<CaptureNavigated>, refreshHistory: boolean): void {
  const seq = ++navSequence;
  promise.then(
    (reply) => {
      if (seq !== navSequence) return;
      dispatch({ type: "navigated", blocked: reply.blocked, ...(reply.navigationId !== undefined ? { navigationId: reply.navigationId } : {}) });
      if (refreshHistory) void loadCaptureHistory().catch(() => {});
    },
    (err: unknown) => {
      if (seq === navSequence) dispatch(errorCode(err) === "disconnected" ? { type: "disconnected" } : { type: "navFailed", error: errorText(err), code: errorCode(err) });
    },
  );
}

const canNavigate = () => state.embedded && state.browser === "open" && !state.navigating;

/** Abre una dirección (ya normalizada o no) con la comprobación local de 025. Devuelve false si no se envió. */
function navigateTo(raw: string, javPorts: ReadonlySet<number>): boolean {
  const { url, problem } = captureAddressProblem(raw, javPorts);
  if (problem) {
    dispatch({ type: "addressProblem", url, message: problem });
    return false;
  }
  if (!useEditor.getState().connected) return false;
  cancelCapture("source");
  dispatch({ type: "navigateStart", url });
  navigationReply(captureClient.navigate(url), false);
  return true;
}

/** Busca el texto con el buscador de los ajustes (la URL la construye el servidor). */
function searchFor(query: string): boolean {
  if (!useEditor.getState().connected) return false;
  cancelCapture("source");
  dispatch({ type: "navigateStart", url: query });
  navigationReply(captureClient.search(query), true);
  return true;
}

/**
 * Enter en «Dirección». Con una sugerencia activa, la abre. Si lo escrito es una dirección, la normaliza como 025 y,
 * con problema local, lo deja bajo el campo sin mandar nada; si es texto, lo busca. El servidor vuelve a decidir
 * todo (`decideLive`, buscador de los ajustes). Devuelve false si no se envió.
 */
export function submitCaptureAddress(javPorts: ReadonlySet<number> = javPortsHere()): boolean {
  if (!canNavigate()) return false;
  const suggestion = state.suggestOpen && state.suggestActive >= 0 ? captureSuggestions(state)[state.suggestActive] : undefined;
  if (suggestion) return openCaptureHistoryEntry(suggestion, javPorts);
  const intent = addressIntent(state.address ?? "");
  if (intent.kind === "empty") return false;
  return intent.kind === "url" ? navigateTo(intent.url, javPorts) : searchFor(intent.query);
}

/** Reabre una entrada del historial: la página (`origen + ruta`) o la misma búsqueda. */
export function openCaptureHistoryEntry(entry: CaptureHistoryEntry, javPorts: ReadonlySet<number> = javPortsHere()): boolean {
  if (!canNavigate()) return false;
  return entry.kind === "visit" ? navigateTo(entry.text, javPorts) : searchFor(entry.text);
}

/** Sugerencias: abrir/cerrar y cuál está activa (flechas). */
export function setCaptureSuggest(patch: { open?: boolean; active?: number }): void {
  dispatch({ type: "suggest", ...patch });
}

/** Pide el historial al servidor (al enfocar «Dirección» o abrir «Historial»). */
export function loadCaptureHistory(): Promise<void> {
  if (!useEditor.getState().connected) return Promise.resolve();
  const seq = ++historySeq;
  return captureClient.history().then((entries) => {
    if (seq === historySeq) dispatch({ type: "history", entries });
  });
}

/** Quita una entrada (`id`) o todo el historial (`"all"`). Rechaza con texto fijo. */
export function deleteCaptureHistory(target: string | "all"): Promise<void> {
  const seq = ++historySeq;
  return captureClient.historyDelete(target).then((entries) => {
    if (seq === historySeq) dispatch({ type: "history", entries });
  });
}

/** Volver a navegar espera la confirmación nativa antes de liberar un bloqueo. */
export function leaveCaptureInspection(): void {
  const seq = ++parentSeq;
  if (!state.picked && !state.parenting) {
    cancelCapturePick();
    dispatch({ type: "inspectionClear" });
    return;
  }
  dispatch({ type: "parentStart" });
  cancelCapturePick();
  void captureClient.clearInspection().then(
    () => { if (seq === parentSeq && state.parenting) dispatch({ type: "inspectionClear" }); },
    (err: unknown) => { if (seq === parentSeq) dispatch({ type: "parentEnd", error: errorText(err), code: errorCode(err) }); },
  );
}

/** La lista de hijos usa el mismo turno nativo que cambiar de segmento. */
export async function loadCaptureChildren(key: string): Promise<CaptureChild[]> {
  const before = state;
  if (!useEditor.getState().connected || !(before.candidate?.keys ?? before.pickedKeys).includes(key)) throw new CaptureCanceled();
  dispatch({ type: "parentStart" });
  if (state === before) throw new CaptureCanceled();
  const seq = ++parentSeq;
  try {
    const entries = await captureClient.children(key);
    if (seq !== parentSeq || !state.parenting) throw new CaptureCanceled();
    return entries;
  } finally {
    if (seq === parentSeq && state.parenting) dispatch({ type: "parentEnd" });
  }
}

export function pickCaptureParent(levels = 1): boolean {
  const current = state.pickedKeys.indexOf(state.activeKey ?? "");
  return selectCaptureSegment(state.pickedKeys[current - levels], levels);
}

export function selectCaptureSegment(targetKey: string | undefined, levels = 1, body = false): boolean {
  if (!useEditor.getState().connected) return false;
  const before = state;
  dispatch({ type: "parentStart", body });
  if (state === before) return false;
  const seq = ++parentSeq;
  const live = () => seq === parentSeq && state.parenting;
  const request = body ? captureClient.body() : captureClient.parent(levels, targetKey);
  request.then(
    ({ label, path, keys, activeKey, omittedAfter }) => {
      if (!live()) return;
      if (!body && targetKey && activeKey && activeKey !== targetKey) {
        dispatch({ type: "parentEnd", error: "El elemento cambió. Vuelve a elegirlo." });
        return;
      }
      dispatch({ type: "parentDone", label, path, keys, activeKey, omittedAfter });
    },
    (err: unknown) => {
      if (!live()) return;
      if (errorCode(err) === "disconnected") dispatch({ type: "disconnected" });
      else if (errorCode(err) === "canceled") dispatch({ type: "parentEnd" });
      else dispatch({ type: "parentEnd", error: errorText(err), code: errorCode(err) });
    },
  );
  return true;
}

/** Ajustes › «Buscador». Rechaza con texto fijo. */
export function saveCaptureEngine(engine: CaptureSearchEngine): Promise<void> {
  // Sin `saved`: el aviso de «vale en la próxima apertura» es solo de «Recordar sesiones».
  return captureClient.saveSettings({ engine }).then((reply) => dispatch({ type: "settings", ...reply }));
}

/** Una dirección bloqueada requiere otro destino. Repetir la petición siempre fallaría. */
export function captureReloadBlocked(readiness: CaptureReadiness | null): boolean {
  return readiness?.reason === "policy" || readiness?.reason === "jav";
}

/** Atrás, Adelante y Recargar de la vista integrada. */
export function navigateCapture(op: CaptureNavOp): boolean {
  if (!state.embedded || state.browser !== "open" || (state.navigating && op !== "stop")) return false;
  if (op === "stop" && !(state.navigating || state.loading || state.readiness?.phase === "loading" || state.readiness?.phase === "settling")) return false;
  if ((op === "back" && !state.canBack) || (op === "forward" && !state.canForward)) return false;
  if (!useEditor.getState().connected) return false;
  if (op === "reload" && captureReloadBlocked(state.readiness)) return false;
  if (op !== "stop") cancelCapture("source");
  dispatch({ type: "navigateStart", stop: op === "stop" });
  navigationReply(captureClient.nav(op).then(() => ({ blocked: null })), false);
  return true;
}

/** Selector «Dispositivo» de la vista integrada. El estado cambia al confirmarlo el servidor. */
export async function setCaptureZoom(mode: PreviewZoom): Promise<void> {
  if (!state.preview || !state.embedded || busy(state)) return;
  try { await captureClient.zoom(mode); }
  catch (err) { pushToast({ message: errorText(err), tone: "info", duration: 5000, actions: [], group: CAPTURE_TOAST_GROUP }); }
}

/** `force`: lo manda aunque el editor crea que ya es ese (el frame web lo compara con el ancho que informa la vista). */
export function setCaptureDevice(device: WebDevice, force = false): Promise<boolean> {
  if (!isWebDevice(device) || !state.embedded || state.browser !== "open" || busy(state) || (device === state.device && !force)) return Promise.resolve(false);
  return captureClient.device(device).then(
    () => {
      dispatch({ type: "device", device });
      return true;
    },
    (err: unknown) => {
      if (errorCode(err) === "disconnected") dispatch({ type: "disconnected" });
      return false;
    },
  );
}

/** «Abrir carpeta…»: diálogo nativo del escritorio; el nombre de la carpeta queda en la barra. */
export function openCaptureFolder(): Promise<boolean> {
  if (!state.embedded || state.browser !== "open" || busy(state)) return Promise.resolve(false);
  return captureClient.openFolder().then(
    (reply) => {
      if (reply.label === null) return false;
      dispatch({ type: "folder", label: reply.label });
      return true;
    },
    (err: unknown) => {
      if (errorCode(err) === "disconnected") dispatch({ type: "disconnected" });
      return false;
    },
  );
}

/** Ajustes › General: lee «Recordar sesiones». */
export function loadCaptureSettings(): Promise<void> {
  return captureClient.settings().then((reply) => dispatch({ type: "settings", ...reply }));
}

/** Ajustes › «Recordar sesiones». Con el navegador abierto vale en la próxima apertura. Rechaza con texto fijo. */
export function saveCaptureSettings(remember: boolean): Promise<void> {
  return captureClient.saveSettings(remember).then((reply) => {
    historySeq++;
    dispatch({ type: "settings", ...reply, saved: true });
    if (state.embedded) void loadCaptureHistory().catch(() => {});
  });
}

/** «Cerrar sesión y borrar datos» (tras la confirmación de dos clics de la UI). Rechaza con texto fijo. */
export function clearCaptureData(): Promise<void> {
  if (job) cancelCapture();
  return captureClient.clearData().then(() => {
    openSeq++;
    historySeq++;
    dispatch({ type: "cleared" });
  });
}

/** El frame llega por `doc:delta` tras `capture:done`: se selecciona y encuadra solo en el documento fijado. */
function revealWhenPresent(id: string, target: CaptureTarget): void {
  const reveal = () => {
    const s = useEditor.getState();
    if (s.docId !== target.docId || s.pageId !== target.pageId) return true;
    if (!s.doc || !locate(s.doc, id)) return false;
    s.setTool("select");
    s.setSelection([id]);
    s.requestFit([id]);
    return true;
  };
  if (reveal()) return;
  let unsubscribe = () => {};
  const timer = setTimeout(() => unsubscribe(), ECHO_MS);
  unsubscribe = useEditor.subscribe((s, prev) => {
    if ((s.doc === prev.doc && s.docId === prev.docId) || !reveal()) return;
    clearTimeout(timer);
    unsubscribe();
  });
}

function onPush(push: CapturePush): void {
  if (push.type === "proposalClosed") {
    if (state.pageProposal?.id === push.id) closePageProposal(push.reason === "canceled" ? "manual" : push.reason, false);
    return;
  }
  if (push.type === "state") {
    // Empujes de una sesión que ya se cerró: un «closed» mientras se abre otra es del cierre anterior (si la apertura
    // falla, lo dice su rechazo) y un «open» con la barra cerrada por la persona no debe reabrir el estado local.
    if (push.view.state === "closed" && state.browser === "opening") return;
    if (push.view.state === "open" && state.browser === "closed" && state.bar === "hidden") return;
    if (push.view.state === "closed" || push.view.state === "crashed") navSequence++;
    if (job && state.readiness && push.view.readiness && state.readiness.generation !== push.view.readiness.generation) cancelCapture("source");
    // Navegador cerrado o caído: la barra ya lo cuenta. Una página nueva en la vista abierta sí se explica.
    if (state.pageProposal) {
      if (push.view.state !== "open") closePageProposal("manual");
      else if (state.readiness?.generation !== push.view.readiness?.generation) closePageProposal("stale");
    }
    const escapedLock = push.view.inspectionEnd === "escape" && !!state.picked && !state.picking;
    dispatch({ type: "view", view: push.view });
    if (escapedLock && !state.navigating) pickCaptureElement();
  }
  else {
    navSequence++;
    openSeq++;
    historySeq++;
    if (state.pageProposal) clearPageProposal();
    dispatch({ type: "disconnected" });
    if (attempt) {
      attempt.lookup = undefined;
      dispatch({ type: "uncertain", target: attempt.target, recovery: "waiting" });
    }
  }
}

/** Archivo › «Capturar web…» del escritorio lanza este evento fijo (sin preload ni IPC). */
export function listenCaptureEvent(target: EventTarget): () => void {
  const onEvent = () => openCapture();
  target.addEventListener(CAPTURE_EVENT, onEvent);
  return () => target.removeEventListener(CAPTURE_EVENT, onEvent);
}

// Autorregistro al cargar el módulo (como `listenWebImportEvent`): empujes del servidor, cambio de documento y
// el evento del escritorio.
const wiring: (() => void)[] = [
  captureClient.onPush(onPush),
  useEditor.subscribe((s, prev) => {
    if (s.connected && (s.doc !== prev.doc || s.docId !== prev.docId || s.pageId !== prev.pageId)) recoverAttempt();
    if ((s.docId !== prev.docId || s.pageId !== prev.pageId) && (job || state.pageProposal)) cancelCapture("destination");
    if (s.docId !== prev.docId) dispatch({ type: "docChanged", docId: s.docId });
  }),
];
if (typeof window !== "undefined" && typeof window.addEventListener === "function") wiring.push(listenCaptureEvent(window));
if (import.meta.hot) import.meta.hot.dispose(() => wiring.forEach((stop) => stop()));

export function resetCaptureForTests(): void {
  job = null;
  attempt = null;
  proposalAttempt = null;
  if (proposalTimer) clearTimeout(proposalTimer);
  proposalTimer = null;
  navSequence++;
  openSeq++;
  historySeq++;
  pickJob = null;
  viewRects.reset();
  state = INITIAL_CAPTURE_STATE;
  listeners.forEach((fn) => fn());
}
