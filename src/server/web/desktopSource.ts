// Sesión de la vista de captura integrada del escritorio (spec 066 · D13, C9; F4-T4): `LiveCaptureSession` de tipo
// `desktop` sobre el puente (`desktopBridge.ts`).
//
// Reutiliza tal cual el extractor en vivo (`liveExtract.captureLive` → `extractV2`) y la recogida de recursos
// (`liveResources`) con el `RawCdpClient` del puente: el documento de la vista es `DESKTOP_MAIN_SESSION`. La red de
// la vista **no** pasa por `Fetch` (eso es de Chrome con ventana): la decide el escritorio (`desktop/captureNet.ts`).
// Aquí solo se decide (con `decideLive`) la navegación que pide la persona desde la barra antes de mandarla.
//
// - El puntero nativo fija la ruta de la hoja y el candidato promovido. La selección guarda la identidad en el
//   documento principal, incluidas sombras abiertas, y vuelve a comprobar las aristas antes de tomarla y confirmarla.
//   Overlay pinta el nombre accesible en la vista. Solo etiquetas, descriptores acotados y claves llegan al editor.
//   Los clientes anteriores conservan la elección por Overlay.inspectNodeRequested y la ruta de etiquetas.
// - La inspección se retira para capturar y se repone solo mientras el elegido sigue vigente.
// - «Dispositivo»: `Emulation.setDeviceMetricsOverride` con `WEB_DEVICES`, que se vuelve a aplicar al reconectar.
// - Un solo dueño por servidor (como `headedSource`); sin puente no hay vista (`available() === false`).
//
// Lo que llega del escritorio es dato hostil: el registro (`log`) solo recibe códigos, nunca URLs ni texto.

import { type CaptureBlockKind, type CaptureBrowserState, type CaptureLoadError, type CaptureNavOp, DESKTOP_CAPTURE_LIMITS, LIVE_CAPTURE_LIMITS } from "../../core/editorProtocol.ts";
import { desktopVisitOf } from "./captureHistoryPrivacy.ts";
import type { CaptureWarningCode } from "../../core/web/captureCopy.ts";
import { createPreviewZoom } from "./previewZoom.ts";
import { isPreviewZoom, type PreviewZoom, isWebDevice, WEB_DEVICES, type WebDevice } from "../../core/web/devices.ts";
import { decideLive, decideResolved, type LiveContext, type LiveDecision, type LiveRequest } from "../../core/web/livePolicy.ts";
import { WEB_MAX_COORD } from "../../core/web/webTree.ts";
import { type CaptureView, CaptureError, type LiveCaptureHooks, type LiveCaptureRequest, type LiveCaptureResult, type LiveCaptureSession, type LiveRasterResult } from "./captureSource.ts";
import { hostOf, viewUrlOf } from "./captureTabs.ts";
import { type CdpParams, CdpClosedError } from "./cdp.ts";
import type { DecoderPool, SnapshotDecoderJob } from "./decoderPool.ts";
import { DESKTOP_MAIN_SESSION, type DesktopBridge, type DesktopConnection, type DesktopNotice } from "./desktopBridge.ts";
import { inspectionBox, hitInspectionTarget, promotedEntry, inspectionBody, inspectionChildren, inspectionConnected, inspectionPath, type InspectionEntry } from "./inspectionTarget.ts";
import { createNavigationReadiness, decodeReadinessSample, READINESS_SAMPLE } from "./navigationReadiness.ts";
import { captureLive } from "./liveExtract.ts";
import { captureRaster, withinMs } from "./liveRaster.ts";
import { collectLiveResources, createResourceCollector, type ResourceCollector } from "./liveResources.ts";

export const DESKTOP_SESSION_LIMITS = Object.freeze({
  /** Desde `view open` hasta que el escritorio dice `open`. */
  openMs: 10_000,
  /** «Elegir elemento»: lo que se espera al clic de la persona. */
  pickMs: 120_000,
  /** «Elemento padre»: unas pocas órdenes CDP (el cliente espera 15 s). */
  parentMs: 10_000,
  /** «Abrir carpeta…»: el diálogo nativo lo maneja la persona. */
  folderMs: 600_000,
  /** DNS de la navegación de la barra. */
  lookupMs: 3000,
  /** «Cerrar sesión y borrar datos»: hasta que el escritorio confirma que vació la partición (F4-T5). */
  clearMs: 15_000,
});

/** Mundo aislado de la extracción y de la medida del elemento elegido (el mismo nombre que `headedSource`). */
const CAPTURE_WORLD = "jav-capture";
/** Prefijo de los grupos de objetos de elegir y «Elemento padre» (uno por operación). */
const PICK_GROUP_PREFIX = "jav-pick-";
/** Host de una página de la carpeta local: nunca el token de `jav-local://<token>/` (se fija aquí). */
export const LOCAL_HOST = "local";
const LOCAL_SCHEME = "jav-local:";
const TAG_RE = new RegExp(`^[a-z][a-z0-9-]{0,${DESKTOP_CAPTURE_LIMITS.tagChars - 1}}$`);
/** Tamaño del elemento elegido (mundo aislado: comparte el DOM, no las globales de la página). */
const SIZE_FN = "function () { var r = this.getBoundingClientRect(); return [r.width, r.height]; }";
/** Antepasado `k` niveles arriba del elemento elegido (mundo aislado), sin subir a `<html>`; null si no hay. */
/**
 * Getters nativos del mundo aislado: una página no puede cambiarlos, y llamarlos así evita que una propiedad con nombre
 * (`<input name="parentElement">` dentro de un `<form>`, `<img name="documentElement">`) suplante al nodo real.
 */
const DOM_GETTERS =
  "var g = function (o, k) { return Object.getOwnPropertyDescriptor(o, k).get; }; var up = g(Node.prototype, 'parentElement'); var kind = g(Node.prototype, 'nodeType'); var name = g(Element.prototype, 'localName'); var owner = g(Node.prototype, 'ownerDocument'); var root = g(Document.prototype, 'documentElement'); var top = root.call(owner.call(this));";
/** Ruta en bruto (`localName` cortado) del nodo `this` hasta `<body>`, en `out`; la usan `PATH_FN` y `ANCESTOR_FN`. */
const PATH_BODY = `var out = []; var n = this; while (n && kind.call(n) === 1 && n !== top && out.length < ${DESKTOP_CAPTURE_LIMITS.pathDepth}) { out.unshift(String(name.call(n)).slice(0, ${DESKTOP_CAPTURE_LIMITS.tagChars + 1})); n = up.call(n); }`;
/**
 * Antepasado `k` niveles arriba, sin pasar de `<html>`. Con `expected` (la ruta en bruto que vio la persona), primero
 * comprueba en el mismo paso síncrono que la jerarquía no cambió: si cambió devuelve `"stale"` y no sube (entre
 * comprobar y subir la página no puede ejecutar nada).
 */
export const ANCESTOR_FN = `function (k, expected) { ${DOM_GETTERS} if (expected) { ${PATH_BODY} if (out.length !== expected.length) return "stale"; for (var j = 0; j < out.length; j++) if (out[j] !== expected[j]) return "stale"; } var n = this; for (var i = 0; i < k; i++) { var p = up.call(n); if (!p || p === top) break; n = p; } return n === this ? null : n; }`;
/**
 * Ruta del elemento (mundo aislado): `localName` de cada antepasado hasta `<body>` (sin `<html>`), del más lejano al
 * elegido. Solo nombres de etiqueta; como mucho `pathDepth` (los más cercanos).
 */
export const PATH_FN = `function () { ${DOM_GETTERS} ${PATH_BODY} return out; }`;
/**
 * Resaltado al elegir: el recuadro y la etiqueta con el tamaño los pinta Chromium dentro de la vista (solo los ve la
 * persona); nada de eso viaja al servidor ni al editor.
 */
const HIGHLIGHT = Object.freeze({
  showInfo: true,
  // Rol y nombre accesible en la etiqueta del recuadro: dice qué es cada elemento («Sección», «Botón «Comprar»»…).
  // Lo pinta Chromium dentro de la vista; no sale de ella.
  showAccessibilityInfo: true,
  showStyles: false,
  showRulers: false,
  showExtensionLines: false,
  contentColor: { r: 80, g: 140, b: 255, a: 0.18 },
  borderColor: { r: 80, g: 140, b: 255, a: 0.9 },
});

export interface DesktopSessionOptions {
  bridge: Pick<DesktopBridge, "connection" | "onConnection">;
  decoderPool: DecoderPool;
  javPorts: ReadonlySet<number>;
  /** Se relee en cada decisión de red. */
  ownIps: () => ReadonlySet<string>;
  /** DNS inyectado (en pruebas, falso). */
  lookup: (host: string) => Promise<string[]>;
  /** Se consulta al abrir, cerrar y recuperar una vista oculta. */
  remember?: () => boolean;
  /** Solo códigos fijos. */
  log: (code: string) => void;
  /** Tiempos (las pruebas los bajan). */
  limits?: Partial<Record<keyof typeof DESKTOP_SESSION_LIMITS, number>>;
}

export interface ViewRect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** La pinta un frame web vivo del lienzo (Esc en la página sale de ese modo). */
  canvas?: boolean;
}

export interface DesktopCaptureSession extends LiveCaptureSession {
  readonly kind: "desktop";
  /** Hay puente conectado (si no, la vista integrada no está disponible). */
  available(): boolean;
  /** `navigationId`: la orden enviada; `capture:state.navigationId` dice cuándo la página mostrada ya es la suya. */
  navigate(owner: symbol, url: string): Promise<{ ok: true; navigationId?: number } | { ok: false; blocked: CaptureBlockKind }>;
  nav(owner: symbol, op: CaptureNavOp): void;
  /** Rectángulo de la vista; se reenvía el último cada `DESKTOP_CAPTURE_LIMITS.viewRectMs`. */
  viewRect(owner: symbol, rect: ViewRect): void;
  /** Espera clic o elección explícita por teclado y devuelve su nombre acotado y dimensiones. */
  pick(owner: symbol, signal: AbortSignal): Promise<string>;
  /**
   * «Elemento padre» / ruta: el antepasado `levels` niveles arriba (1 por defecto, sin pasar de `<body>`) pasa a ser el
   * elegido (etiqueta nueva); sin antepasado, la misma.
   */
  pickParent(owner: symbol, levels?: number, targetKey?: string): Promise<string>;
  /** En nativo conserva la ruta completa hasta la hoja, incluso al seleccionar un antepasado. */
  pickedPath(): string[];
  pickedKeys?(): string[];
  inspectBody?(owner: symbol): Promise<string>;
  inspectChildren?(owner: symbol, key: string): Promise<{key: string; label: string}[]>;
  clearInspection?(owner: symbol): void;
  onTakeEscape?(owner: symbol, cancel: () => void): () => void;
  device(owner: symbol, device: WebDevice): Promise<void>;
  zoom?(owner: symbol, mode: PreviewZoom): Promise<void>;
  openFolder(owner: symbol): Promise<{ ok: boolean; label?: string }>;
}

const rec = (v: unknown): CdpParams => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as CdpParams) : {});
const isBackendId = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0 && n <= 0x7fffffff;

/** Rectángulo de `capture:viewRect` saneado (enteros ≥ 0 y con tope), o `null`. */
export function viewRectOf(raw: unknown): ViewRect | null {
  const r = rec(raw);
  const out: number[] = [];
  for (const k of ["x", "y", "w", "h"] as const) {
    const v = r[k];
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > DESKTOP_CAPTURE_LIMITS.viewRectMax) return null;
    out.push(Math.round(v));
  }
  const [x, y, w, h] = out as [number, number, number, number];
  return { x, y, w, h, ...(r.canvas === true ? { canvas: true } : {}) };
}

type DesktopScheme = "blank" | "http" | "local" | "other";

function parseUrl(raw: string | null): URL | null {
  if (typeof raw !== "string" || !raw || raw.length > 8192) return null;
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** Esquema de la página de la vista: `jav-local:` cuenta aparte (carpeta local, clase pública). */
export function desktopSchemeOf(raw: string | null): DesktopScheme {
  if (raw === null || raw === "" || raw === "about:blank") return "blank";
  const url = parseUrl(raw);
  if (!url) return "other";
  if (url.protocol === "http:" || url.protocol === "https:") return "http";
  return url.protocol === LOCAL_SCHEME ? "local" : "other";
}

/** URL para la barra: `host + ruta` en http(s); `local + ruta` en la carpeta (nunca el token); `null` si no. */
export function desktopViewUrlOf(raw: string | null): string | null {
  const scheme = desktopSchemeOf(raw);
  if (scheme === "http") return viewUrlOf(raw!);
  if (scheme !== "local") return null;
  return `${LOCAL_HOST}${parseUrl(raw)!.pathname}`.slice(0, LIVE_CAPTURE_LIMITS.urlChars);
}

/** Etiqueta del elemento elegido: solo el nombre de la etiqueta HTML y su tamaño (se fija aquí). */
/** Ruta saneada: solo etiquetas válidas (una no válida pasa a «elemento»), como mucho `pathDepth`. */
/** Ruta en bruto tal como la devolvió la página (para comprobar la jerarquía al subir), o null si no es válida. */
export function rawPathOf(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > DESKTOP_CAPTURE_LIMITS.pathDepth) return null;
  return raw.every((t) => typeof t === "string" && t.length <= DESKTOP_CAPTURE_LIMITS.tagChars + 1) ? (raw as string[]) : null;
}

export function pickedPathOf(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(-DESKTOP_CAPTURE_LIMITS.pathDepth).map((t) => (typeof t === "string" && TAG_RE.test(t) ? t : "elemento"));
}

export function pickedLabel(tag: string, w: number, h: number): string {
  const name = TAG_RE.test(tag) ? tag : "elemento";
  const n = (v: number) => (Number.isFinite(v) && v > 0 ? Math.min(Math.round(v), WEB_MAX_COORD) : 0);
  return `${name} · ${n(w)}×${n(h)}`;
}

export function createDesktopCaptureSession(options: DesktopSessionOptions): DesktopCaptureSession {
  const limits: Record<keyof typeof DESKTOP_SESSION_LIMITS, number> = { ...DESKTOP_SESSION_LIMITS, ...options.limits };
  const { decoderPool } = options;
  const log = (code: string) => {
    try {
      options.log(code);
    } catch {
      // El registro nunca para la sesión.
    }
  };
  const net: LiveContext = { javPorts: options.javPorts, ownIps: options.ownIps };
  const remembers = () => {
    try {
      return options.remember?.() === true;
    } catch {
      log("escritorio:ajustes");
      return false;
    }
  };

  let owner: symbol | null = null;
  /** Esc en la página de un frame web vivo (solo crece durante la sesión). */
  let canvasEscapes = 0;
  let parkedOwner: symbol | null = null;
  let rememberedAtOpen = false;
  let loadedHttpPage = false;
  // Un selector de carpeta pendiente puede registrar su directorio aunque el panel se haya cerrado.
  let usedLocalFolder = false;
  let viewEpoch = 0;
  let pendingCloses = 0;
  let opening: { ctrl: AbortController; fresh: boolean; result: Promise<void> } | null = null;
  let clearing = false;
  let state: CaptureBrowserState = "closed";
  let rawUrl: string | null = null;
  let canBack = false;
  let canForward = false;
  let devtools = false;
  let loading = false;
  let loadError: CaptureLoadError | null = null;
  /** Hay un resaltado del elegido en la página (se quita antes de capturar). */
  let highlighted = false;
  /** «Elemento padre» en curso (excluye capturar y elegir a la vez). */
  let parenting: AbortController | null = null;
  /** Sube con cada navegación del marco principal o cambio de página: un nodo elegido antes ya no vale. */
  let pageEpoch = 0;
  const readiness = createNavigationReadiness();
  let hasNavigation = false;
  let nativeGeneration = -1;
  let requestId = -1;
  // La última orden efectivamente enviada: un intento rechazado durante DNS nunca llega a la vista.
  let nativeRequestId = 0;
  let awaitingStart = false;
  /** Orden (`requestId`) a la que pertenece la página que la vista ya informó; -1 hasta el primer aviso. */
  let shownRequestId = -1;
  let retryUrl: string | null = null;
  let sampleContext: number | null = null;
  let sampling: { generation: number; epoch: number } | null = null;
  let nextSample = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const requests = new Set<string>();
  let failedResources = 0;
  let groupSeq = 0;
  const nextGroup = () => `${PICK_GROUP_PREFIX}${++groupSeq}`;
  /**
   * Cada vez que algo puede pintar encima de la página (resaltado del elegido, modo de inspección) sube; quitarlo solo
   * cuenta si ningún pintado nuevo llegó mientras tanto (un acuse tardío no borra la obligación de otro).
   */
  let overlayGen = 0;
  let blocked: CaptureBlockKind | undefined;
  /** `raw`: ruta en bruto (solo en memoria del servidor; nunca sale) para comprobar la jerarquía al subir. */
  let nativePointer = false;
  let takeEscape: { who: symbol; cancel: () => void } | null = null;
  let inspectionVersion = 0;
  let inspectionEnd: CaptureView["inspectionEnd"];
  let choices: { parent: InspectionEntry; children: InspectionEntry[] } | null = null;
  let clearHoverDuringPick: (() => void) | null = null;
  let chooseDuringPick: ((id: number, entries: InspectionEntry[]) => void) | null = null;
  let pendingPick: Promise<string> | null = null;
  let hover: { key: string; backendNodeId: number; label: string; entries: InspectionEntry[] } | null = null;
  let picked: { entries?: InspectionEntry[]; backendNodeId: number; label: string; path: string[]; raw: string[] | null } | null = null;
  let device: WebDevice | null = null;
  let changingDevice: symbol | null = null;
  let folderRequest: DesktopConnection | null = null;
  const preview = createPreviewZoom();
  const previewPoint = preview.point;
  let disposed = false;
  let conn: DesktopConnection | null = null;
  let offNotice: (() => void) | null = null;
  /** Oyente de `Page.frameNavigated` de la conexión vigente. */
  let offFrame: (() => void) | null = null;
  let collector: Promise<ResourceCollector | null> | null = null;
  let running: { ctrl: AbortController; died: boolean } | null = null;
  let picking: AbortController | null = null;
  const viewers = new Set<(v: CaptureView) => void>();
  /** Esperas de `open` y `openFolder`: reciben cada aviso del escritorio y la pérdida del puente (`null`). */
  const waiters = new Set<(n: DesktopNotice | null) => void>();
  let lastView = "";

  const inspection = () => {
    const target = picked ?? hover;
    const entries = target?.entries;
    const active = entries?.find(e => e.backendNodeId === target?.backendNodeId);
    const gap = entries?.findIndex(e => e.gapLineage !== undefined) ?? -1;
    return target && entries && active ? { ...(gap > 0 ? { omittedAfter: gap - 1 } : {}), path: entries.map(e => e.name), keys: entries.map(e => e.key), activeKey: active.key, label: target.label, locked: !!picked } : undefined;
  };
  const mergeKeys = (entries: InspectionEntry[], retained?: InspectionEntry[]) => {
    // Un nodo reubicado conserva su backendNodeId pero pertenece a otra arista: su clave anterior caduca.
    for (const [i, entry] of entries.entries()) {
      const old = retained?.[i];
      if (!old || old.backendNodeId !== entry.backendNodeId || old.gapLineage !== entry.gapLineage) break;
      entry.key = old.key;
    }
    return entries;
  };
  const view = (): CaptureView => {
    const visibleState = parkedOwner === null ? state : "closed";
    const open = visibleState === "open";
    const projected = open ? inspection() : undefined;
    return {
      state: visibleState,
      url: open ? desktopViewUrlOf(retryUrl ?? rawUrl) : null,
      ...(open && blocked ? { blocked } : {}),
      ...(hasNavigation && (open || visibleState === "crashed") ? { readiness: readiness.state() } : {}),
      ...(open && preview.state(device) ? { preview: preview.state(device) } : {}),
      canBack: open && canBack,
      canForward: open && canForward,
      picked: open && picked !== null,
      ...(projected ? { inspection: projected } : {}),
      ...(open && inspectionEnd ? { inspectionEnd } : {}),
      ...(open && hover ? { hoverLabel: hover.label, hoverKey: hover.key } : {}),
      devtools: open && devtools,
      loading: open && loading,
      loadError: open ? loadError : null,
      // Filtrar antes de quitar la consulta para descartar por completo una URL firmada o de acceso.
      href: open && (!hasNavigation || capturable()) ? desktopVisitOf(rawUrl) : null,
      ...(open ? { canvasEscape: canvasEscapes } : {}),
      // Con qué orden de navegación va `href`: un acuse puede llegar antes que este estado (se agrupa cada 250 ms).
      ...(open && hasNavigation && shownRequestId >= 0 ? { navigationId: shownRequestId } : {}),
    };
  };
  const emit = () => {
    const v = view();
    const key = JSON.stringify(v);
    if (key === lastView) return;
    lastView = key;
    for (const fn of [...viewers]) {
      try {
        fn({ ...v });
      } catch {
        // Un oyente que falla no para la sesión.
      }
    }
  };

  function invalidateSource() {
    pageEpoch++;
    if (picked?.entries && conn && !conn.closed()) conn.view({ t: "view", op: "pickCancel" });
    choices = null;
    inspectionEnd = undefined;
    picked = null;
    hover = null;
    if (hasNavigation) picking?.abort(new CaptureError("canceled"));
    running?.ctrl.abort(new CaptureError("canceled"));
  }
  function beginNavigation() {
    invalidateSource();
    sampleContext = null;
    sampling = null;
    nextSample = 0;
    requests.clear();
    failedResources = 0;
    readiness.begin();
  }
  function capturable() {
    const r = readiness.state();
    return r.usable && (r.phase === "ready" || r.phase === "partial" || r.phase === "stopped");
  }
  async function sampleCurrent(c: DesktopConnection, generation: number) {
    const epoch = pageEpoch;
    const contextId = sampleContext ?? await isolatedWorld(c);
    if (!contextId || conn !== c || pageEpoch !== epoch || readiness.state().generation !== generation) return false;
    sampleContext = contextId;
    const result = await c.cdp.send("Runtime.evaluate", {
      contextId, expression: READINESS_SAMPLE, returnByValue: true, awaitPromise: true, silent: true, timeout: 1500,
    }, DESKTOP_MAIN_SESSION);
    const sample = decodeReadinessSample(rec(result.result).value);
    if (!sample || conn !== c || pageEpoch !== epoch || readiness.state().generation !== generation) return false;
    readiness.sample(generation, { ...sample, pending: Math.max(requests.size, sample.pending), failed: Math.max(failedResources, sample.failed) });
    return sample.usable;
  }
  function refresh() {
    if (!hasNavigation || !conn || !owner || state !== "open" || devtools) return;
    const before = readiness.state().phase;
    readiness.tick();
    const r = readiness.state();
    if (before === "loading" && r.phase === "failed" && r.reason === "timeout") {
      nativeRequestId = requestId;
      conn.view({ t: "view", op: "stop", requestId });
    }
    emit();
    if (r.phase === "failed" || r.phase === "stopped" || r.phase === "loading" || !r.generation ||
        (sampling?.generation === r.generation && sampling.epoch === pageEpoch) || Date.now() < nextSample) return;
    const sample = { generation: r.generation, epoch: pageEpoch };
    sampling = sample;
    nextSample = Date.now() + (r.phase === "settling" ? 120 : 1000);
    const lock = picked;
    const c = conn;
    void sampleCurrent(c, r.generation).then(async () => {
      if (!lock?.entries || !owner || !sampleContext || picked !== lock || parenting || running) return;
      const ctx = sampleContext;
      const fresh = await validateTrail(c, ctx, lock.entries).catch(() => null);
      if (!owner || picked !== lock || c !== conn || devtools || state !== "open") return;
      if (!fresh) return clearInspection(owner, "changed");
      if (parenting || running) return;
      const active = fresh.find(e => e.backendNodeId === lock.backendNodeId)!;
      const label = await exactLabel(c, active, ctx);
      if (picked !== lock || parenting || running) return;
      if (label !== lock.label || fresh.some((e,i) => lock.entries?.[i]?.name !== e.name)) {
        const entries = mergeKeys(fresh, lock.entries);
        picked = { ...lock, entries, label, path: entries.map(e => e.name) };
      }
    }).catch(() => {
      if (pageEpoch === sample.epoch && r.generation === readiness.state().generation) sampleContext = null;
    }).finally(() => {
      if (sampling === sample) sampling = null;
      emit();
    });
  }
  function startRefresh() {
    if (!owner || timer || !hasNavigation) return;
    timer = setInterval(refresh, 120);
    timer.unref();
  }
  function captureGuard(who: symbol) {
    requireOwner(who);
    const c = requireView();
    if (hasNavigation && !capturable()) throw new CaptureError("noPage");
    const epoch = pageEpoch;
    return () => {
      if (owner !== who || conn !== c || c.closed() || state !== "open" || devtools || pageEpoch !== epoch ||
          (hasNavigation && readiness.state().phase === "failed")) throw new CaptureError("canceled");
    };
  }
  const dropCollector = () => {
    const c = collector;
    collector = null;
    void c?.then((x) => x?.dispose());
  };

  /** Dominios, foco emulado, dispositivo y búfer de red del documento de la vista (al abrir y al reconectar). */
  const prepare = (c: DesktopConnection) => {
    dropCollector();
    const send = (method: string, params: CdpParams = {}) => c.cdp.send(method, params, DESKTOP_MAIN_SESSION).catch(() => log(`escritorio:${method}`));
    void send("Page.enable");
    void send("Runtime.enable");
    // Como en Chrome con ventana: al hacer clic en el editor, la página no recibe `blur` y no cierra sus menús.
    void send("Emulation.setFocusEmulationEnabled", { enabled: true });
    if (device) void applyDevice(c, device).catch(() => log("escritorio:device"));
    collector = createResourceCollector(c.cdp, DESKTOP_MAIN_SESSION).catch(() => {
      log("escritorio:network");
      return null;
    });
  };

  /** Espera tras el último cambio de tamaño del panel antes de volver a encajar la escala. */
  const FIT_SETTLE_MS = 120;
  let fitTimer: ReturnType<typeof setTimeout> | null = null;
  let lastBoundsAt = -Infinity;

  // Un resize recibido mientras Chromium aplica el anterior se concilia con el último tamaño medido.
  // Nunca durante una toma: re-emular cambia la geometría entre la medida y los píxeles (o entre dos franjas). La
  // toma vuelve a llamar al terminar.
  function fitLatest(c: DesktopConnection) {
    if (c !== conn || c.closed() || !owner || state !== "open" || running || preview.changing || changingDevice || !preview.needsFit(device)) return;
    void preview.apply(c, device, preview.mode).then(() => { emit(); fitLatest(c); }, () => log("escritorio:zoom"));
  }

  const onNotice = (c: DesktopConnection, n: DesktopNotice) => {
    if (conn !== c) return;
    if (n.t === "view") {
      // En el puente los avisos previos a un cierre preceden su acuse. Los avisos con id también se pueden
      // descartar por separado si corresponden a otra apertura o navegación.
      if (n.state === "closed" && pendingCloses) {
        pendingCloses--;
        return;
      }
      if (n.requestId !== undefined && n.requestId !== nativeRequestId) return;
      if (pendingCloses && n.requestId === undefined) return;
      if (!owner && !parkedOwner) return;
      if (n.state === "open" && n.requestId === nativeRequestId) pendingCloses = 0;
      if (parkedOwner && (n.state !== "open" || n.devtools || desktopSchemeOf(n.url) !== "http")) {
        shut();
        return;
      }
    }
    if (parkedOwner && n.t !== "view" && n.t !== "cleared" && n.t !== "folder") return;
    if (n.t === "pickEscape" && !picking) {
      if (!owner || !picked?.entries || state !== "open" || devtools) {
        // Un Escape tardío también tiene acuse. Invalida una confirmación de teclado todavía en preparación.
        inspectionVersion++;
        c.view({ t: "view", op: "pickCancel" });
      } else if (takeEscape?.who === owner || running) {
        takeEscape?.cancel();
        running?.ctrl.abort(new CaptureError("canceled"));
        c.view({ t: "view", op: "pickLocked" });
      } else clearInspection(owner, "escape");
    }
    if (n.t === "canvasEscape") {
      // Esc en la página de un frame web vivo: el dueño sale del modo vivo (contador en el estado de la vista).
      if (owner && state === "open") { canvasEscapes++; emit(); }
      return;
    }
    if (n.t === "previewBounds") {
      preview.bounds(n);
      // Un cambio puntual (abrir, ampliar, volver) se encaja al momento: esperar dejaba ver la página sin escalar,
      // recortada desde arriba, y luego un salto. Mientras se arrastra el borde llegan bounds en cada fotograma y
      // re-emular en cada uno re-maqueta la página entera: entonces se encaja al quedarse quieto.
      const t = performance.now();
      const dragging = t - lastBoundsAt < FIT_SETTLE_MS;
      lastBoundsAt = t;
      if (fitTimer) clearTimeout(fitTimer);
      fitTimer = null;
      if (!dragging) {
        fitLatest(c);
        emit();
        return;
      }
      fitTimer = setTimeout(() => {
        fitTimer = null;
        fitLatest(c);
        emit();
      }, FIT_SETTLE_MS);
      fitTimer.unref?.();
      return;
    }
    if (n.t === "view") {
      if (n.navigation && n.state === "open") {
        const observedId = n.requestId ?? 0;
        if (observedId !== nativeRequestId || n.navigation.generation < nativeGeneration) return;
        // Mientras DNS decide, solo manda la nueva intención. Rechazada, una nueva navegación desde la
        // página puede reemplazarla, pero un aviso tardío del documento anterior no la reabre.
        if (requestId !== nativeRequestId && (awaitingStart || (retryUrl && n.navigation.generation === nativeGeneration))) return;
        const nav = n.navigation;
        hasNavigation = true;
        shownRequestId = observedId;
        if (nav.generation !== nativeGeneration) {
          retryUrl = null;
          blocked = undefined;
          if (!awaitingStart && nav.generation > 0) beginNavigation();
          awaitingStart = false;
          nativeGeneration = nav.generation;
        }
        const generation = readiness.state().generation;
        if (nav.phase === "committed" && nav.generation > 0) readiness.commit(generation);
        else if (nav.phase === "failed") readiness.fail(generation, nav.reason ?? "network", nav.status);
        else if (nav.phase === "stopped") readiness.stop();
        startRefresh();
      }
      if (n.state === "crashed" && hasNavigation) readiness.fail(readiness.state().generation, "renderer");
      const wasOpen = state === "open";
      const hadDevtools = devtools;
      // Otra página, vista cerrada o DevTools que cambian (el depurador se suelta y vuelve): lo de antes ya no vale.
      if ((!hasNavigation && n.url !== rawUrl) || n.devtools !== devtools) invalidateSource();
      if (n.state !== "open") {
        if (wasOpen) pageEpoch++;
        clearInterval(timer);
        timer = undefined;
        nativeGeneration = -1;
        sampleContext = null;
      }
      if (n.url !== rawUrl) {
        // Otra página: el elemento elegido y el aviso de bloqueo ya no valen.
        picked = null;
        blocked = undefined;
      }
      state = n.state;
      rawUrl = n.url;
      const scheme = desktopSchemeOf(n.url);
      if (scheme === "local") usedLocalFolder = true;
      loadedHttpPage = n.state === "open" && scheme === "http" && (n.navigation
        ? n.navigation.phase === "committed" || (n.navigation.phase === "stopped" && capturable())
        : !n.loading && !n.loadError);
      nativePointer = n.nativePointer === true;
      canBack = n.canBack;
      canForward = n.canForward;
      devtools = n.devtools;
      loading = n.loading === true;
      loadError = n.loadError ?? null;
      if (state !== "open") {
        picked = null;
        blocked = undefined;
        dropCollector();
        if (running) {
          running.died = true;
          running.ctrl.abort(new CaptureError("closedDuring"));
        }
        picking?.abort(new CaptureError("closedDuring"));
      } else if (devtools) {
        // Con DevTools abiertas el depurador está desconectado: nada de CDP hasta que se cierren.
        dropCollector();
        picking?.abort(new CaptureError("noPage"));
      } else if (!wasOpen || hadDevtools) prepare(c);
      emit();
    }
    for (const fn of [...waiters]) fn(n);
  };

  /**
   * El marco principal navegó (también dentro de la misma URL: recargar, un formulario que vuelve a sí mismo o una
   * SPA que reemplaza el documento): el `backendNodeId` elegido ya no apunta al mismo elemento.
   */
  const invalidateFrame = (id: unknown) => {
    if (typeof id !== "string") return;
    const affected = (picked ?? hover)?.entries?.some(entry => entry.frameId === id);
    if (affected && owner && state === "open" && !devtools) {
      running?.ctrl.abort(new CaptureError("canceled"));
      clearInspection(owner, "changed");
    }
  };
  const onFrameNavigated = (params: CdpParams, sessionId?: string) => {
    invalidateFrame(rec(params.frame).id);
    if (sessionId !== DESKTOP_MAIN_SESSION || rec(params.frame).parentId !== undefined) return;
    // El modo de inspección puede seguir activo tras navegar: la obligación de limpiar no se borra aquí.
    if (!hasNavigation) invalidateSource();
    emit();
  };

  const attach = (c: DesktopConnection | null) => {
    if (c === conn) return;
    if (conn && c) attach(null);
    if (parkedOwner) shut();
    offNotice?.();
    offNotice = null;
    offFrame?.();
    offFrame = null;
    conn = c;
    pendingCloses = 0;
    dropCollector();
    if (c) {
      offNotice = c.onNotice((n) => onNotice(c, n));
      const off = [
        c.cdp.on("Page.frameNavigated", onFrameNavigated),
        c.cdp.on("Page.frameDetached", p => invalidateFrame(p.frameId)),
        c.cdp.on("Page.navigatedWithinDocument", p => invalidateFrame(p.frameId)),
      ];
      for (const method of ["Network.requestWillBeSent", "Network.responseReceived", "Network.loadingFinished", "Network.loadingFailed"]) {
        off.push(c.cdp.on(method, (p, session) => {
          if (method === "Network.requestWillBeSent" && p.type === "Document") invalidateFrame(p.frameId);
          const id = p.requestId;
          if (session !== DESKTOP_MAIN_SESSION || !hasNavigation || typeof id !== "string" || id.length > 128) return;
          if (method === "Network.requestWillBeSent") {
            if (requests.size < 2048 && ["Stylesheet", "Font", "Image", "Script"].includes(String(p.type))) requests.add(id);
          } else if (requests.has(id)) {
            const status = rec(p.response).status;
            if (method === "Network.loadingFailed" || (typeof status === "number" && status >= 400)) {
              failedResources = Math.min(65535, failedResources + 1);
              requests.delete(id);
            } else if (method === "Network.loadingFinished") requests.delete(id);
          }
        }));
      }
      offFrame = () => off.forEach(fn => fn());
      return;
    }
    clearInterval(timer);
    timer = undefined;
    nativeGeneration = -1;
    if (hasNavigation) readiness.fail(readiness.state().generation, "renderer");
    // Puente perdido: el escritorio cierra la vista (D13). Quien era dueño lo sigue siendo («Abrir de nuevo»).
    if (opening?.fresh) owner = null;
    opening = null;
    rememberedAtOpen = false;
    loadedHttpPage = false;
    requestId++;
    if (running) running.died = true;
    stopInteraction(new CaptureError("closedDuring"));
    running = null;
    changingDevice = null;
    blocked = undefined;
    devtools = false;
    if (state === "open" || state === "opening") state = "crashed";
    for (const fn of [...waiters]) fn(null);
    emit();
  };

  const requireOwner = (who: symbol) => {
    if (owner === null || owner !== who) throw new CaptureError("notOwner");
  };
  /** Conexión con la vista abierta y el depurador conectado. */
  const requireView = (): DesktopConnection => {
    const c = conn;
    if (!c || c.closed() || state !== "open" || devtools) throw new CaptureError("noPage");
    return c;
  };

  const applyDevice = async (c: DesktopConnection, d: WebDevice) => {
    const settings = preview.state(d);
    if (settings) return preview.apply(c, d, settings.mode);
    const spec = WEB_DEVICES[d];
    await c.cdp.send("Emulation.setDeviceMetricsOverride", { width: spec.width, height: spec.height, deviceScaleFactor: 0, mobile: spec.mobile }, DESKTOP_MAIN_SESSION);
  };

  /** Espera a un aviso del escritorio (`match` → valor, `undefined` = sigue esperando) con su tope. */
  const waitNotice = <T>(match: (n: DesktopNotice | null) => T | undefined, ms: number, onTimeout: () => Error, signal?: AbortSignal): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        remove();
        reject(onTimeout());
      }, ms);
      timer.unref?.();
      const remove = () => {
        clearTimeout(timer);
        waiters.delete(fn);
        signal?.removeEventListener("abort", abort);
      };
      const abort = () => {
        remove();
        reject(signal?.reason);
      };
      const fn = (n: DesktopNotice | null) => {
        let out: T | undefined;
        try {
          out = match(n);
        } catch (e) {
          remove();
          return reject(e);
        }
        if (out === undefined) return;
        remove();
        resolve(out);
      };
      waiters.add(fn);
      if (signal?.aborted) abort();
      else signal?.addEventListener("abort", abort, { once: true });
    });

  // ── Rectángulo de la vista: el último, como mucho uno cada `viewRectMs` ──
  let rectPending: ViewRect | null = null;
  let rectTimer: ReturnType<typeof setTimeout> | null = null;
  let rectLast = -Infinity;
  const flushRect = () => {
    rectTimer = null;
    const r = rectPending;
    rectPending = null;
    if (!r || !conn || !owner) return;
    rectLast = performance.now();
    conn.view({ t: "view", op: "bounds", rect: { x: r.x, y: r.y, w: r.w, h: r.h }, ...(r.canvas ? { canvas: true as const } : {}) });
  };

  function cancelGeometry() {
    if (rectTimer) clearTimeout(rectTimer);
    rectTimer = null;
    rectPending = null;
    rectLast = -Infinity;
    if (fitTimer) clearTimeout(fitTimer);
    fitTimer = null;
    lastBoundsAt = -Infinity;
  }

  async function open(who: symbol): Promise<void> {
    if (disposed) throw new CaptureError("closedDuring");
    if (clearing) throw new CaptureError("busy");
    if (owner !== null && owner !== who) throw new CaptureError("otherOwner");
    const c = conn;
    if (!c || c.closed()) {
      if (parkedOwner) shut();
      throw new CaptureError("closedDuring");
    }
    if (opening) return opening.result;
    if (parkedOwner) {
      if (parkedOwner === who && remembers()) {
        parkedOwner = null;
        owner = who;
        startRefresh();
        emit();
        return;
      }
      shut();
    }
    if (owner === who && state === "open") return;
    const fresh = owner === null;
    owner = who;
    rememberedAtOpen = remembers();
    loadedHttpPage = false;
    usedLocalFolder = false;
    hasNavigation = false;
    // Por defecto, la web como en escritorio (1440 px) encajada al ancho del panel: así se ve y así se importa,
    // sin depender de lo estrecho que esté el panel.
    preview.reset("fit");
    device = "desktop";
    readiness.reset();
    awaitingStart = false;
    retryUrl = null;
    nativeGeneration = -1;
    state = "opening";
    const ctrl = new AbortController();
    const opened = waitNotice<boolean>(
      (n) => {
        if (n === null) throw new CaptureError("closedDuring");
        if (n.t !== "view") return undefined;
        if (n.state === "open") return true;
        return n.state === "crashed" ? false : undefined;
      },
      limits.openMs,
      () => new CaptureError("closedDuring"),
      ctrl.signal,
    );
    nativeRequestId = ++requestId;
    const result = opened.then(ok => {
      if (!ok || opening?.ctrl !== ctrl || conn !== c || c.closed() || owner !== who || state !== "open")
        throw new CaptureError("closedDuring");
      opening = null;
    }).catch((e: unknown) => {
      if (opening?.ctrl === ctrl) {
        opening = null;
        if (fresh) owner = null;
        shut("crashed");
      }
      throw e instanceof CaptureError ? e : new CaptureError("closedDuring");
    });
    opening = { ctrl, fresh, result };
    c.view({ t: "view", op: "open", requestId: nativeRequestId, remember: rememberedAtOpen });
    emit();
    return result;
  }

  function stopInteraction(reason: CaptureError) {
    clearInterval(timer);
    timer = undefined;
    cancelGeometry();
    viewEpoch++;
    pageEpoch++;
    overlayGen++;
    inspectionVersion++;
    picking?.abort(reason);
    picking = null;
    parenting?.abort(reason);
    parenting = null;
    running?.ctrl.abort(reason);
    takeEscape?.cancel();
    takeEscape = null;
    chooseDuringPick = null;
    clearHoverDuringPick = null;
    pendingPick = null;
    choices = null;
    inspectionEnd = undefined;
    picked = null;
    hover = null;
    sampleContext = null;
    sampling = null;
    nextSample = 0;
  }

  function shut(nextState: "closed" | "crashed" = "closed"): void {
    const reason = new CaptureError("closedDuring");
    opening?.ctrl.abort(reason);
    opening = null;
    parkedOwner = null;
    stopInteraction(reason);
    running = null;
    changingDevice = null;
    requestId++;
    rawUrl = null;
    retryUrl = null;
    rememberedAtOpen = false;
    loadedHttpPage = false;
    usedLocalFolder = false;
    highlighted = false;
    blocked = undefined;
    hasNavigation = false;
    requests.clear();
    failedResources = 0;
    preview.reset();
    dropCollector();
    state = nextState;
    if (conn && !conn.closed()) {
      pendingCloses++;
      conn.view({ t: "view", op: "close" });
    }
    emit();
  }

  function park(who: symbol, c: DesktopConnection) {
    parkedOwner = who;
    stopInteraction(new CaptureError("canceled"));
    // Una dirección que todavía no llegó al escritorio no reemplazó el documento que estamos conservando.
    if (retryUrl && requestId !== nativeRequestId) {
      retryUrl = null;
      awaitingStart = false;
      blocked = undefined;
      if (hasNavigation) {
        const generation = readiness.begin();
        readiness.commit(generation);
      }
    }
    c.view({ t: "view", op: "bounds", rect: { x: 0, y: 0, w: 0, h: 0 }, parked: true });
    c.view({ t: "view", op: "pickCancel" });
    if (highlighted) {
      const gen = overlayGen;
      // Se envían juntas para que un acuse posterior no pueda quitar el resaltado de una elección nueva.
      void Promise.all([
        c.cdp.send("Overlay.setInspectMode", { mode: "none", highlightConfig: HIGHLIGHT }, DESKTOP_MAIN_SESSION),
        c.cdp.send("Overlay.hideHighlight", {}, DESKTOP_MAIN_SESSION),
      ]).then(() => { if (overlayGen === gen) highlighted = false; }, () => {});
    }
    emit();
  }

  const take = (who: symbol, req: LiveCaptureRequest, hooks: LiveCaptureHooks) => takeAny(who, req, hooks, false) as Promise<LiveCaptureResult>;
  const takeImage = (who: symbol, req: LiveCaptureRequest, hooks: LiveCaptureHooks) => takeAny(who, req, hooks, true) as Promise<LiveRasterResult>;

  async function takeAny(who: symbol, req: LiveCaptureRequest, hooks: LiveCaptureHooks, image: boolean): Promise<LiveCaptureResult | LiveRasterResult> {
    requireOwner(who);
    // «Elemento padre» en curso podría volver a resaltar en mitad de la captura: una cosa a la vez.
    if (running || parenting || picking) throw new CaptureError("busy");
    const c = requireView();
    const scheme = desktopSchemeOf(rawUrl);
    if (scheme === "blank") throw new CaptureError("noPage");
    if (scheme === "other") throw new CaptureError("notHttp");
    // «Elemento» solo con algo elegido: la raíz la pone la sesión, nunca el cliente.
    const current = captureGuard(who);
    const selection = picked;
    if (req.targetKey !== undefined && (req.region !== "element" || req.targetKey !== inspection()?.activeKey)) throw new CaptureError("canceled");
    const root = req.region === "element" ? picked?.backendNodeId : undefined;
    if (req.region === "element" && root === undefined) throw new CaptureError("convert");
    hooks.signal.throwIfAborted();
    const host = scheme === "local" ? LOCAL_HOST : hostOf(rawUrl!);
    const tabCollector = collector;

    const ctrl = new AbortController();
    const run = { ctrl, died: false };
    running = run;
    const onAbort = () => ctrl.abort(hooks.signal.reason ?? new CaptureError("canceled"));
    hooks.signal.addEventListener("abort", onAbort, { once: true });
    let job: SnapshotDecoderJob | null = null;
    try {
      // «Como imagen» no decodifica ningún snapshot: sin hilo.
      if (!image) {
        try {
          job = decoderPool.start(ctrl.signal);
        } catch {
          job = null;
        }
      }
      const client = c.cdp;
      const sid = DESKTOP_MAIN_SESSION;
      const guard = <T>(p: Promise<T>): Promise<T> =>
        new Promise<T>((resolve, reject) => {
          p.catch(() => {});
          if (ctrl.signal.aborted) return reject(ctrl.signal.reason);
          const stopIt = () => reject(ctrl.signal.reason);
          ctrl.signal.addEventListener("abort", stopIt, { once: true });
          p.then(
            (v) => (ctrl.signal.removeEventListener("abort", stopIt), resolve(v)),
            (e: unknown) => (ctrl.signal.removeEventListener("abort", stopIt), reject(e)),
          );
        });
      // El resaltado del elegido se pintaría en la captura de pantalla (fantasma y recortes, también «Página entera»):
      // fuera y confirmado antes de pedir nada; si no se puede quitar, no se captura. Ya con la cancelación registrada.
      if (hasNavigation) {
        if (!await guard(sampleCurrent(c, readiness.state().generation))) throw new CaptureError("noPage");
        current();
      }
      await guard(unhighlight(c, ctrl.signal));
      const frames = await guard(client.send("Page.getFrameTree", {}, sid));
      const frameId = rec(rec(rec(frames).frameTree).frame).id;
      if (typeof frameId !== "string" || !frameId) throw new CaptureError("convert");
      const world = await guard(client.send("Page.createIsolatedWorld", { frameId, worldName: CAPTURE_WORLD, grantUniveralAccess: false }, sid));
      const contextId = typeof world.executionContextId === "number" ? world.executionContextId : 0;
      if (!contextId) throw new CaptureError("convert");

      const checkSelected = async () => {
        if (root === undefined || !selection?.entries) return;
        if (picked !== selection) throw new CaptureError("canceled");
        const connected = await guard(validateTrail(c, contextId, selection.entries).then(() => true, () => false));
        if (picked !== selection || !connected) {
          if (picked === selection) clearInspection(who, "changed");
          throw new CaptureError("canceled");
        }
      };
      await checkSelected();
      if (image) {
        hooks.onStep("snapshot");
        const send = (method: string, params: CdpParams, limitMs = 3000) => guard(withinMs(client.send(method, params, sid), limitMs, () => new CaptureError("convert")));
        const raster = await captureRaster(send, root !== undefined ? "element" : req.region, { contextId, ...(root !== undefined ? { backendNodeId: root } : {}) }, ctrl.signal);
        ctrl.signal.throwIfAborted();
        await checkSelected();
        current();
        return { kind: "raster", host, raster };
      }
      const liveReq: LiveCaptureRequest = root !== undefined ? { region: "element", backendNodeId: root } : { region: req.region, paneId: req.paneId, prepareOffscreen: req.prepareOffscreen };
      const live = await captureLive(client, { sessionId: sid, contextId }, job, liveReq, {
        signal: ctrl.signal,
        onGhost: hooks.onGhost,
        onStep: hooks.onStep,
        onPageProgress: hooks.onPageProgress,
        log,
      });
      hooks.onStep("convert");
      const col = tabCollector ? await guard(tabCollector) : null;
      const res = col
        ? await collectLiveResources(col, live.v2.extras, { signal: ctrl.signal, frameId, tree: live.v2.tree })
        : { images: new Map(), fonts: [], notes: [] as CaptureWarningCode[], warnings: [] };
      ctrl.signal.throwIfAborted();
      await checkSelected();
      current();
      return {
        tree: live.v2.tree,
        extras: live.v2.extras,
        images: res.images,
        fonts: res.fonts,
        host,
        viewport: live.viewport,
        // La red la bloquea el escritorio (`captureNet`): aquí no se cuenta.
        blocked: 0,
        notes: [...new Set([...live.notes, ...res.notes])],
        ...(res.warnings.length ? { resourceWarnings: res.warnings } : {}),
        ...(live.page ? { page: live.page } : {}),
      };
    } catch (e) {
      if (run.died || (e instanceof CdpClosedError && e.reason !== "tooBig")) throw new CaptureError("closedDuring");
      if (hooks.signal.aborted) throw hooks.signal.reason ?? new CaptureError("canceled");
      if (e instanceof CaptureError) throw e;
      if (e instanceof CdpClosedError) throw new CaptureError("tooComplex");
      log("escritorio:take");
      throw new CaptureError("convert");
    } finally {
      hooks.signal.removeEventListener("abort", onAbort);
      if (running === run) {
        running = null;
        // Un cambio de tamaño del panel durante la toma quedó en espera.
        if (conn) fitLatest(conn);
      }
      await job?.close().catch(() => {});
      if (selection?.entries && picked === selection && state === "open" && !devtools && c === conn && !c.closed() && !picking && !parenting && !running)
        // El acuse es cosmético. La toma siguiente ya exigirá confirmar que se quitó el resaltado.
        void highlight(c, selection.backendNodeId).catch(() => {});
    }
  }

  /** Resalta el elegido (sin esperar a nada más: si falla, solo se pierde el recuadro). */
  async function highlight(c: DesktopConnection, backendNodeId: number): Promise<void> {
    // Al enviarlo ya puede estar pintado (aunque el acuse no llegue): la próxima captura lo quita y lo confirma.
    highlighted = true;
    overlayGen += 1;
    try {
      await c.cdp.send("Overlay.highlightNode", { backendNodeId, highlightConfig: HIGHLIGHT }, DESKTOP_MAIN_SESSION);
    } catch (e) {
      if (e instanceof CdpClosedError) throw e;
      log("escritorio:resaltar");
      throw new CaptureError("convert");
    }
  }
  /** Quita el resaltado y lo confirma; lanza si el escritorio no lo quitó (el llamante decide). */
  async function unhighlight(c: DesktopConnection, signal: AbortSignal): Promise<void> {
    if (!highlighted) return;
    const gen = overlayGen;
    // Entre una orden y otra: una captura ya cancelada, o un resaltado nuevo (de otra operación), no se toca.
    const stale = () => signal.aborted || overlayGen !== gen;
    try {
      // Sale del modo de inspección (por si una elección cancelada no llegó a confirmarlo) y quita el resaltado.
      await c.cdp.send("Overlay.setInspectMode", { mode: "none", highlightConfig: HIGHLIGHT }, DESKTOP_MAIN_SESSION);
      if (stale()) return;
      await c.cdp.send("Overlay.hideHighlight", {}, DESKTOP_MAIN_SESSION);
    } catch (e) {
      log("escritorio:quitarResaltado");
      throw e instanceof CdpClosedError ? e : new CaptureError("convert");
    }
    if (overlayGen === gen) highlighted = false;
  }

  /** Mundo aislado del documento de la vista (para resolver nodos sin tocar las globales de la página). */
  async function isolatedWorld(c: DesktopConnection): Promise<number | null> {
    const sid = DESKTOP_MAIN_SESSION;
    const frames = await c.cdp.send("Page.getFrameTree", {}, sid);
    const frameId = rec(rec(frames.frameTree).frame).id;
    if (typeof frameId !== "string" || !frameId) return null;
    const world = await c.cdp.send("Page.createIsolatedWorld", { frameId, worldName: CAPTURE_WORLD, grantUniveralAccess: false }, sid);
    return typeof world.executionContextId === "number" ? world.executionContextId : null;
  }

  /** `backendNodeId` del antepasado `levels` niveles arriba (sin subir a `<html>`), o null. */
  async function ancestorOf(c: DesktopConnection, backendNodeId: number, levels: number, expected: string[] | null): Promise<number | null | "stale"> {
    const sid = DESKTOP_MAIN_SESSION;
    // Grupo propio de esta operación: la limpieza tardía de una vencida no libera los objetos de la siguiente.
    const PICK_GROUP = nextGroup();
    try {
      const ctx = await isolatedWorld(c);
      if (ctx === null) return null;
      const resolved = await c.cdp.send("DOM.resolveNode", { backendNodeId, executionContextId: ctx, objectGroup: PICK_GROUP }, sid);
      const objectId = rec(resolved.object).objectId;
      if (typeof objectId !== "string" || !objectId) return null;
      const out = await c.cdp.send(
        "Runtime.callFunctionOn",
        { objectId, functionDeclaration: ANCESTOR_FN, arguments: [{ value: levels }, { value: expected }], returnByValue: false, silent: true, objectGroup: PICK_GROUP },
        sid,
      );
      if (!out.exceptionDetails && rec(out.result).value === "stale") return "stale";
      const parentId = rec(out.result).objectId;
      if (out.exceptionDetails || typeof parentId !== "string" || !parentId) return null;
      const described = await c.cdp.send("DOM.describeNode", { objectId: parentId }, sid);
      const id = rec(described.node).backendNodeId;
      return isBackendId(id) ? id : null;
    } finally {
      if (!c.closed()) await c.cdp.send("Runtime.releaseObjectGroup", { objectGroup: PICK_GROUP }, sid).catch(() => {});
    }
  }

  /** Ruta del elemento (ver `PATH_FN`); si no se puede medir, solo su propia etiqueta. */
  async function pathOf(c: DesktopConnection, backendNodeId: number, label: string): Promise<{ path: string[]; raw: string[] | null }> {
    const sid = DESKTOP_MAIN_SESSION;
    const PICK_GROUP = nextGroup();
    const own = { path: [label.split(" · ")[0] ?? "elemento"], raw: null };
    try {
      const ctx = await isolatedWorld(c);
      if (ctx === null) return own;
      const resolved = await c.cdp.send("DOM.resolveNode", { backendNodeId, executionContextId: ctx, objectGroup: PICK_GROUP }, sid);
      const objectId = rec(resolved.object).objectId;
      if (typeof objectId !== "string" || !objectId) return own;
      const out = await c.cdp.send("Runtime.callFunctionOn", { objectId, functionDeclaration: PATH_FN, returnByValue: true, silent: true }, sid);
      const value = out.exceptionDetails ? null : rec(out.result).value;
      const path = pickedPathOf(value);
      // La ruta acaba siempre en el elegido: si no coincide con su etiqueta, solo la etiqueta.
      return path.length && path[path.length - 1] === own.path[0] ? { path, raw: rawPathOf(value) } : own;
    } catch (e) {
      if (e instanceof CdpClosedError) throw e;
      // Sin ruta (nodo en otro marco, página que cambió): la elección sigue valiendo con su etiqueta.
      log("escritorio:pickPath");
      return own;
    } finally {
      if (!c.closed()) await c.cdp.send("Runtime.releaseObjectGroup", { objectGroup: PICK_GROUP }, sid).catch(() => {});
    }
  }

  async function pickParent(who: symbol, levels = 1, targetKey?: string): Promise<string> {
    requireOwner(who);
    if (!Number.isSafeInteger(levels) || levels < 1 || levels > DESKTOP_CAPTURE_LIMITS.pathDepth) throw new CaptureError("convert");
    if (targetKey !== undefined && (picked?.entries || hover)) return selectExact(who, targetKey);
    if (picking || running || parenting) throw new CaptureError("busy");
    const c = requireView();
    const current = picked;
    if (!current) throw new CaptureError("noPage");
    const epoch = pageEpoch;
    // Plazo propio: una orden sin respuesta no deja la sesión ocupada (capturar daría `busy`).
    const ctrl = new AbortController();
    parenting = ctrl;
    const timer = setTimeout(() => ctrl.abort(new CaptureError("canceled")), limits.parentMs);
    timer.unref?.();
    const abortable = <T>(p: Promise<T>) =>
      new Promise<T>((resolve, reject) => {
        p.catch(() => {});
        if (ctrl.signal.aborted) return reject(ctrl.signal.reason);
        const stop = () => reject(ctrl.signal.reason);
        ctrl.signal.addEventListener("abort", stop, { once: true });
        p.then(
          (v) => (ctrl.signal.removeEventListener("abort", stop), resolve(v)),
          (e: unknown) => (ctrl.signal.removeEventListener("abort", stop), reject(e)),
        );
      });
    // Sigue valiendo lo de antes: misma página, misma elección y la vista conectada.
    const current_ = () => picked === current && pageEpoch === epoch && conn === c && !c.closed() && state === "open" && !devtools;
    try {
      await abortable(c.cdp.send("DOM.enable", {}, DESKTOP_MAIN_SESSION));
      if (!current_()) throw new CaptureError("canceled");
      if (current.entries) {
        const index = current.entries.findIndex(e => e.backendNodeId === current.backendNodeId);
        return await exactOperation(who, current.entries[Math.max(0, index - levels)]!.key, ctrl.signal);
      }
      if (targetKey !== undefined) throw new CaptureError("canceled");
      // La página pudo cambiar la jerarquía desde que se eligió (un envoltorio nuevo, por ejemplo): con la ruta
      // vieja, `levels` apuntaría a otro antepasado. Comprobar y subir van en la misma llamada síncrona; si cambió,
      // se refresca la ruta y no se sube (la persona ve la nueva).
      const parent = await abortable(ancestorOf(c, current.backendNodeId, levels, current.raw));
      if (!current_()) throw new CaptureError("canceled");
      if (parent === "stale") {
        const fresh = await abortable(pathOf(c, current.backendNodeId, current.label));
        if (!current_()) throw new CaptureError("canceled");
        picked = { ...current, ...fresh };
        emit();
        return current.label;
      }
      if (!current_()) throw new CaptureError("canceled");
      const target = parent ?? current.backendNodeId;
      const label = parent === null ? current.label : await abortable(labelOf(c, parent));
      if (!current_()) throw new CaptureError("canceled");
      const next = parent === null ? { path: current.path, raw: current.raw } : await abortable(pathOf(c, parent, label));
      if (!current_()) throw new CaptureError("canceled");
      await abortable(highlight(c, target));
      // Después del último `await`: si algo cambió, no se confirma una etiqueta caducada.
      if (!current_()) throw new CaptureError("canceled");
      if (parent !== null) {
        picked = { backendNodeId: parent, label, ...next };
        emit();
      }
      return label;
    } catch (e) {
      if (e instanceof CaptureError) throw e;
      if (e instanceof CdpClosedError) throw new CaptureError("closedDuring");
      log("escritorio:padre");
      throw new CaptureError("convert");
    } finally {
      clearTimeout(timer);
      if (parenting === ctrl) parenting = null;
    }
  }

  const sameTrail = (a: InspectionEntry[], b: InspectionEntry[]) => a.length === b.length && a.every((e,i) => e.backendNodeId === b[i]?.backendNodeId && e.gapLineage === b[i]?.gapLineage);

  async function validateTrail(c: DesktopConnection, ctx: number, entries: InspectionEntry[]) {
    const fresh = await inspectionPath(c, ctx, entries.at(-1)!.backendNodeId, nextGroup());
    if (!sameTrail(fresh, entries)) throw new CaptureError("canceled");
    return fresh;
  }

  async function exactLabel(c: DesktopConnection, entry: InspectionEntry, ctx: number) {
    const size = await inspectionBox(c, ctx, entry.backendNodeId, nextGroup());
    return formatExactLabel(entry, size);
  }

  function formatExactLabel(entry: InspectionEntry, size: { width: number; height: number }) {
    const label = pickedLabel(entry.tag, size.width, size.height);
    return entry.name + label.slice(label.indexOf(" · "));
  }

  function clearInspection(who: symbol, end?: CaptureView["inspectionEnd"]) {
    requireOwner(who);
    if (running && !end) throw new CaptureError("busy");
    const c = requireView();
    if (picking && hover && !end && clearHoverDuringPick) {
      clearHoverDuringPick();
      return;
    }
    picking?.abort(new CaptureError("canceled"));
    picked = null;
    hover = null;
    choices = null;
    inspectionVersion++;
    inspectionEnd = end;
    c.view({ t: "view", op: "pickCancel" });
    void c.cdp.send("Overlay.hideHighlight", {}, DESKTOP_MAIN_SESSION).catch(() => {});
    emit();
  }

  async function inspectWithin<T>(work: (check: () => void) => Promise<T>, signal?: AbortSignal) {
    const version = inspectionVersion;
    let expired = false;
    const check = () => {
      signal?.throwIfAborted();
      if (expired || version !== inspectionVersion) throw new CaptureError("canceled");
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let abort: (() => void) | undefined;
    try {
      check();
      const deadline = new Promise<never>((_, reject) => {
        abort = () => reject(signal?.reason);
        signal?.addEventListener("abort", abort, { once: true });
        timer = setTimeout(() => { expired = true; reject(new CaptureError("canceled")); }, limits.parentMs);
        timer.unref?.();
      });
      return await Promise.race([work(check), deadline]);
    } finally {
      clearTimeout(timer);
      if (abort) signal?.removeEventListener("abort", abort);
    }
  }

  async function inspectChildren(who: symbol, key: string) {
    requireOwner(who);
    if (running || parenting) throw new CaptureError("busy");
    const c = requireView();
    const current = picked ?? hover;
    const parent = current?.entries?.find(e => e.key === key);
    if (!current || !parent || !current.entries) throw new CaptureError("canceled");
    const check = captureGuard(who);
    const ctrl = new AbortController();
    parenting = ctrl;
    const trail = current.entries;
    try {
      return await inspectWithin(async valid => {
        const ctx = await isolatedWorld(c);
        if (!ctx) throw new CaptureError("noPage");
        await validateTrail(c, ctx, trail);
        const children = await inspectionChildren(c, ctx, parent.backendNodeId, nextGroup());
        const retained = trail[trail.indexOf(parent) + 1];
        const retainedChild = retained && children.find(e => e.backendNodeId === retained.backendNodeId);
        if (retainedChild) retainedChild.key = retained.key;
        check();
        valid();
        if ((picked ?? hover) !== current) throw new CaptureError("canceled");
        choices = { parent, children };
        return children.map(e => ({ key: e.key, label: e.name }));
      }, ctrl.signal);
    } finally {
      if (parenting === ctrl) parenting = null;
    }
  }

  async function selectExact(who: symbol, key?: string) {
    requireOwner(who);
    if (running || parenting) throw new CaptureError("busy");
    const ctrl = new AbortController();
    parenting = ctrl;
    try {
      return await exactOperation(who, key, ctrl.signal);
    } finally {
      if (parenting === ctrl) parenting = null;
    }
  }

  async function exactOperation(who: symbol, key?: string, signal?: AbortSignal) {
    const guard = captureGuard(who);
    return inspectWithin(async valid => {
      const check = () => { guard(); valid(); };
      const c = requireView();
      const current = picked ?? hover;
      const ctx = await isolatedWorld(c);
      if (!ctx || !nativePointer) throw new CaptureError("noPage");
      let entries: InspectionEntry[];
      let target: InspectionEntry | undefined;
      if (key === undefined) {
        const id = await inspectionBody(c, ctx, nextGroup());
        target = current?.entries?.find(e => e.backendNodeId === id);
        if (target && current?.entries) {
          entries = current.entries;
          await validateTrail(c, ctx, entries);
        } else {
          entries = await inspectionPath(c, ctx, id, nextGroup());
          target = entries.at(-1);
        }
      } else {
        if (!current?.entries) throw new CaptureError("canceled");
        entries = current.entries;
        target = entries.find(e => e.key === key);
        if (!target) {
          target = choices?.children.find(e => e.key === key);
          const parent = entries.find(e => e.key === choices?.parent.key);
          if (!target || !parent) throw new CaptureError("canceled");
          await validateTrail(c, ctx, entries);
          const fresh = await inspectionPath(c, ctx, target.backendNodeId, nextGroup());
          if (fresh.at(-2)?.backendNodeId !== parent.backendNodeId) throw new CaptureError("canceled");
          // Al descender por una ruta profunda, el corte avanza un nivel. Ambas rutas y la arista
          // padre→hijo acaban de comprobarse; los nodos comunes siguen teniendo las mismas claves.
          for (const entry of fresh) {
            const retained = entries.find(old => old.backendNodeId === entry.backendNodeId);
            if (retained) entry.key = retained.key;
          }
          entries = fresh;
          entries.at(-1)!.key = target.key;
          target = entries.at(-1);
        } else {
          await validateTrail(c, ctx, entries);
        }
      }
      check();
      if (current !== (picked ?? hover) || !target) throw new CaptureError("canceled");
      if (picking && chooseDuringPick && pendingPick) {
        chooseDuringPick(target.backendNodeId, entries);
        return pendingPick;
      }
      const label = await exactLabel(c, target, ctx);
      await c.cdp.send("DOM.enable", {}, DESKTOP_MAIN_SESSION);
      await c.cdp.send("Overlay.enable", {}, DESKTOP_MAIN_SESSION);
      check();
      if (current !== (picked ?? hover)) throw new CaptureError("canceled");
      await highlight(c, target.backendNodeId);
      check();
      if (current !== (picked ?? hover)) throw new CaptureError("canceled");
      c.view({ t: "view", op: "pickLocked" });
      choices = null;
      inspectionEnd = undefined;
      picked = { entries, backendNodeId: target.backendNodeId, label, path: entries.map(e => e.name), raw: null };
      emit();
      return label;
    }, signal);
  }

  /** Etiqueta del elemento: `localName` de `DOM.describeNode` y su tamaño medido en el mundo aislado. */
  async function labelOf(c: DesktopConnection, backendNodeId: number, contextId?: number): Promise<string> {
    const sid = DESKTOP_MAIN_SESSION;
    const PICK_GROUP = nextGroup();
    const described = await c.cdp.send("DOM.describeNode", { backendNodeId }, sid);
    const node = rec(described.node);
    const tag = typeof node.localName === "string" && node.localName ? node.localName : typeof node.nodeName === "string" ? node.nodeName.toLowerCase() : "";
    let w = 0;
    let h = 0;
    try {
      const ctx = contextId ?? await isolatedWorld(c);
      if (ctx !== null) {
        const resolved = await c.cdp.send("DOM.resolveNode", { backendNodeId, executionContextId: ctx, objectGroup: PICK_GROUP }, sid);
        const objectId = rec(resolved.object).objectId;
        if (typeof objectId === "string" && objectId) {
          const out = await c.cdp.send("Runtime.callFunctionOn", { objectId, functionDeclaration: SIZE_FN, returnByValue: true, silent: true }, sid);
          const value = rec(out.result).value;
          if (!out.exceptionDetails && Array.isArray(value) && value.length === 2) {
            w = typeof value[0] === "number" ? value[0] : 0;
            h = typeof value[1] === "number" ? value[1] : 0;
          }
        }
      }
    } catch (e) {
      if (e instanceof CdpClosedError) throw e;
      // Sin tamaño (nodo en otro marco, página que cambió): la etiqueta sigue valiendo.
      log("escritorio:pickSize");
    } finally {
      if (!c.closed()) await c.cdp.send("Runtime.releaseObjectGroup", { objectGroup: PICK_GROUP }, sid).catch(() => {});
    }
    return pickedLabel(tag, w, h);
  }

  async function pick(who: symbol, signal: AbortSignal): Promise<string> {
    requireOwner(who);
    if (picking || running || parenting) throw new CaptureError("busy");
    const c = requireView();
    if (hasNavigation && !capturable()) throw new CaptureError("noPage");
    const ctrl = new AbortController();
    picking = ctrl;
    const onAbort = () => ctrl.abort(signal.reason ?? new CaptureError("canceled"));
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
    const sid = DESKTOP_MAIN_SESSION;
    const offs: Array<() => void> = [];
    let ok = false;
    try {
      ctrl.signal.throwIfAborted();
      // Lo elegido antes deja de valer mientras se elige otro. El modo de inspección pinta encima de la página: la
      // próxima captura tiene que salir de él y confirmarlo (aunque esta elección se cancele a medias).
      highlighted = true;
      overlayGen += 1;
      choices = null;
      inspectionEnd = undefined;
      if (picked) {
        picked = null;
        emit();
      }
      let pickTimer: ReturnType<typeof setTimeout> | null = null;
      offs.push(() => {
        if (pickTimer) clearTimeout(pickTimer);
      });
      /** `pageEpoch` en el instante del clic (no al terminar la preparación). */
      let clickEpoch: number | null = null;
      let promotedMode = nativePointer;
      let lockedTrail: InspectionEntry[] | undefined;
      let nativeLock = false;
      let context: { epoch: number; id: number } | null = null;
      const currentWorld = async () => {
        if (context?.epoch === pageEpoch) return context.id;
        const epoch = pageEpoch;
        const id = await isolatedWorld(c);
        if (epoch !== pageEpoch || !id) return null;
        context = { id, epoch };
        return id;
      };
      offs.push(
        c.cdp.on("Runtime.executionContextDestroyed", (p, session) => {
          if (session === sid && context && p.executionContextId === context.id) context = null;
        }),
        c.cdp.on("Runtime.executionContextsCleared", (_p, session) => {
          if (session === sid) context = null;
        }),
      );
      let pointerSeq = 0;
      let locking = false;
      let processing = false;
      let pending: Extract<DesktopNotice, { t: "pointer" }> | null = null;
      let ready = false;
      let processPointer = () => {};
      const chosen = new Promise<number>((resolve, reject) => {
        // El plazo cancela toda la elección (también una orden de preparación colgada), no solo la espera del clic.
        pickTimer = setTimeout(() => ctrl.abort(new CaptureError("canceled")), limits.pickMs);
        pickTimer.unref?.();
        const stop = () => reject(ctrl.signal.reason ?? new CaptureError("canceled"));
        if (ctrl.signal.aborted) return stop();
        ctrl.signal.addEventListener("abort", stop, { once: true });
        // El plazo sigue vivo después del clic (medir y resaltar también caben en él); se guarda la página del clic.
        const done = (id: number) => {
          if (clickEpoch === null) clickEpoch = pageEpoch;
          ctrl.signal.removeEventListener("abort", stop);
          resolve(id);
        };
        clearHoverDuringPick = () => {
          pointerSeq++;
          pending = null;
          hover = null;
          choices = null;
          emit();
          void c.cdp.send("Overlay.hideHighlight", {}, sid).catch(() => {});
          c.view({ t: "view", op: "pick", nativePointer: true });
        };
        chooseDuringPick = (id, entries) => {
          if (clickEpoch !== null || ctrl.signal.aborted) throw new CaptureError("canceled");
          lockedTrail = entries;
          nativeLock = true;
          done(id);
        };
        processPointer = () => {
          if (!ready || processing || !pending || clickEpoch !== null || ctrl.signal.aborted) return;
          const point = pending;
          const epoch = pageEpoch;
          const seq = pointerSeq;
          pending = null;
          processing = true;
          const valid = () => !ctrl.signal.aborted && clickEpoch === null && epoch === pageEpoch && seq === pointerSeq;
          void (async () => {
            if (point.phase === "leave") {
              if (valid()) await c.cdp.send("Overlay.hideHighlight", {}, sid);
              return;
            }
            const ctx = await currentWorld();
            if (!valid() || !ctx) return;
            const css = previewPoint(point.x, point.y);
            const entries = await hitInspectionTarget(c, ctx, css.x, css.y, nextGroup());
            if (!valid()) return;
            if (!entries?.length) {
              await c.cdp.send("Overlay.hideHighlight", {}, sid);
              if (valid()) {
                hover = null;
                emit();
              }
              return;
            }
            mergeKeys(entries, hover?.entries);
            const candidate = promotedEntry(entries);
            const id = candidate.backendNodeId;
            const box = await inspectionBox(c, ctx, id, nextGroup());
            if (!valid()) return;
            // El hit fresco del clic ya comprueba scroll, movimiento y transformaciones: lo que está bajo el puntero
            // al soltar es lo elegido, aunque el resaltado del hover todavía no lo hubiera alcanzado (antes hacía
            // falta un segundo clic y parecía que el selector no respondía).
            if (point.phase === "lock") {
              lockedTrail = entries;
              nativeLock = true;
              done(id);
              return;
            }
            // Si cambió bajo el puntero, mostramos el candidato actual y esperamos otro clic que lo confirme.
            const label = formatExactLabel(candidate, box);
            if (!valid()) return;
            await highlight(c, id);
            if (valid()) {
              hover = { backendNodeId: id, label, key: candidate.key, entries };
              emit();
            }
          })().catch(() => {
            if (valid()) {
              hover = null;
              emit();
              void c.cdp.send("Overlay.hideHighlight", {}, sid).catch(() => {});
            }
          }).finally(() => {
            if (point.phase === "lock") locking = false;
            processing = false;
            processPointer();
          });
        };
        offs.push(
          c.cdp.on("Overlay.inspectNodeRequested", (p, s) => {
            if (!promotedMode && s === sid && isBackendId(p.backendNodeId)) done(p.backendNodeId);
          }),
          c.onNotice((n) => {
            if (n.t === "pointer" && promotedMode && !locking) {
              if (n.phase === "lock") locking = true;
              if (n.phase !== "hover") pointerSeq++;
              pending = n;
              processPointer();
            } else if (n.t === "picked" && !promotedMode) done(n.backendNodeId);
            // Esc en la página (el teclado lo tiene la vista): se cancela como el Esc de la barra.
            else if (n.t === "pickEscape") {
              if (hover && clickEpoch === null && clearHoverDuringPick) clearHoverDuringPick();
              else ctrl.abort(new CaptureError("canceled"));
            }
          }),
        );
      });
      chosen.catch(() => {});
      c.view({ t: "view", op: "pick", ...(promotedMode ? { nativePointer: true } : {}) });
      // Cancelar quita al momento la trampa de Esc del escritorio, aunque una orden de preparación siga pendiente.
      const cancelView = () => {
        if (!c.closed()) c.view({ t: "view", op: "pickCancel" });
      };
      ctrl.signal.addEventListener("abort", cancelView, { once: true });
      offs.push(() => ctrl.signal.removeEventListener("abort", cancelView));
      // Cada orden espera su propia respuesta o la cancelación: una orden colgada (preparación, medida, resaltado) no
      // retiene la elección, y un `picked` temprano no salta un fallo de la preparación.
      const abortable = <T>(p: Promise<T>) =>
        new Promise<T>((resolve, reject) => {
          p.catch(() => {});
          if (ctrl.signal.aborted) return reject(ctrl.signal.reason);
          const stop = () => reject(ctrl.signal.reason);
          ctrl.signal.addEventListener("abort", stop, { once: true });
          p.then(
            (v) => (ctrl.signal.removeEventListener("abort", stop), resolve(v)),
            (e: unknown) => (ctrl.signal.removeEventListener("abort", stop), reject(e)),
          );
        });
      await abortable(c.cdp.send("DOM.enable", {}, sid));
      ctrl.signal.throwIfAborted();
      await abortable(c.cdp.send("Overlay.enable", {}, sid));
      ctrl.signal.throwIfAborted();
      if (promotedMode) {
        const metrics = await abortable(c.cdp.send("Page.getLayoutMetrics", {}, sid));
        ctrl.signal.throwIfAborted();
        const viewport = rec(metrics.cssVisualViewport);
        if ((viewport.zoom ?? 1) !== 1 || (viewport.scale ?? 1) !== 1) {
          promotedMode = false;
          c.view({ t: "view", op: "pick" });
        }
      }
      await abortable(c.cdp.send("Overlay.setInspectMode", { mode: promotedMode ? "none" : "searchForNode", highlightConfig: HIGHLIGHT }, sid));
      ready = true;
      processPointer();
      const id = await chosen;
      ctrl.signal.throwIfAborted();
      // La página en la que se hizo clic: si navegó desde entonces, el nodo ya no es de la página que se ve.
      const epoch = clickEpoch ?? pageEpoch;
      if (pageEpoch !== epoch) throw new CaptureError("canceled");
      const ctx = nativeLock ? await abortable(currentWorld()) : null;
      const active = lockedTrail?.find(e => e.backendNodeId === id);
      const label = active && ctx ? await abortable(exactLabel(c, active, ctx)) : await abortable(labelOf(c, id, ctx ?? undefined));
      ctrl.signal.throwIfAborted();
      if (nativeLock && !ctx) throw new CaptureError("canceled");
      const entries = lockedTrail;
      if (entries && ctx) await abortable(validateTrail(c, ctx, entries));
      const trail = entries ? { path: entries.map(e => e.name), raw: null } : await abortable(pathOf(c, id, label));
      ctrl.signal.throwIfAborted();
      // Primero se sale del modo de inspección (y se espera su acuse): salir después borraría el resaltado del elegido.
      await abortable(c.cdp.send("Overlay.setInspectMode", { mode: "none", highlightConfig: HIGHLIGHT }, sid));
      ctrl.signal.throwIfAborted();
      await abortable(highlight(c, id));
      // Cancelada o con otra página mientras se resaltaba: no se confirma (el resaltado lo quita la próxima captura o
      // la navegación).
      ctrl.signal.throwIfAborted();
      if (pageEpoch !== epoch || devtools || conn !== c || c.closed() || state !== "open") throw new CaptureError("canceled");
      hover = null;
      picked = { backendNodeId: id, label, ...trail, entries };
      ok = true;
      emit();
      return label;
    } catch (e) {
      if (e instanceof CaptureError) throw e;
      if (ctrl.signal.aborted) {
        const reason: unknown = ctrl.signal.reason;
        throw reason instanceof CaptureError ? reason : new CaptureError("canceled");
      }
      if (e instanceof CdpClosedError) throw new CaptureError("closedDuring");
      log("escritorio:pick");
      throw new CaptureError("convert");
    } finally {
      signal.removeEventListener("abort", onAbort);
      for (const off of offs) off();
      if (picking === ctrl) {
        clearHoverDuringPick = null;
        chooseDuringPick = null;
        pendingPick = null;
        picking = null;
        hover = null;
        emit();
        if (ok && !c.closed()) c.view({ t: "view", op: picked?.entries ? "pickLocked" : "pickCancel" });
        // Elegida: ya salió del modo de inspección. Si falló, la siguiente captura confirmará que salió.
        if (!c.closed() && !ok) {
          void c.cdp.send("Overlay.hideHighlight", {}, sid).catch(() => {});
          void c.cdp.send("Overlay.setInspectMode", { mode: "none", highlightConfig: HIGHLIGHT }, sid).catch(() => {});
          c.view({ t: "view", op: "pickCancel" });
        }
      }
    }
  }

  const session: DesktopCaptureSession = {
    kind: "desktop",
    available: () => conn !== null && !conn.closed(),
    view,
    owner: () => owner,
    open,
    async close(who) {
      requireOwner(who);
      owner = null;
      const c = conn;
      if (c && !c.closed() && !opening && !devtools && state === "open" && rememberedAtOpen && remembers() &&
          loadedHttpPage && !usedLocalFolder && folderRequest !== c && (!awaitingStart || requestId !== nativeRequestId)) park(who, c);
      else shut();
    },
    async release(who) {
      if (owner !== who && parkedOwner !== who) return;
      owner = null;
      shut();
    },
    discardParked() {
      if (parkedOwner) shut();
    },
    take,
    takeImage,
    captureGuard,
    async validateSelection(who, key) {
      const check = captureGuard(who);
      const c = requireView();
      const current = picked;
      const entries = current?.entries;
      if (!entries || inspection()?.activeKey !== key) throw new CaptureError("canceled");
      try {
        await inspectWithin(async valid => {
          const ctx = await isolatedWorld(c);
          valid();
          if (!ctx) throw new CaptureError("canceled");
          await validateTrail(c, ctx, entries);
        });
      } catch {
        if (current === picked && owner === who && !devtools && state === "open") clearInspection(who, "changed");
        throw new CaptureError("canceled");
      }
      check();
      if (current !== picked) throw new CaptureError("canceled");
    },
    pickedKeys: () => picked?.entries?.map(e => e.key) ?? [],
    pickedPath: () => (state === "open" && picked ? [...picked.path] : []),
    async clearData(who) {
      if (owner !== null && owner !== who) throw new CaptureError("otherOwner");
      if (clearing) throw new CaptureError("busy");
      // Primero se cierra la vista; luego el escritorio vacía `persist:jav-capture` y lo confirma (F4-T5). Sin
      // puente o sin confirmación no se puede afirmar que se borró: falla (la persona ve `ok: false`).
      clearing = true;
      owner = null;
      shut();
      const c = conn;
      try {
        if (!c || c.closed()) {
          log("escritorio:clearSinPuente");
          throw new CaptureError("convert");
        }
        const cleared = waitNotice<boolean>(
          (n) => {
            if (n === null) throw new CaptureError("convert");
            return n.t === "cleared" ? n.ok : undefined;
          },
          limits.clearMs,
          () => new CaptureError("convert"),
        );
        c.view({ t: "view", op: "clearData" });
        if (!(await cleared)) {
          log("escritorio:clearFallo");
          throw new CaptureError("convert");
        }
      } finally { clearing = false; }
    },
    onView(fn) {
      viewers.add(fn);
      return () => viewers.delete(fn);
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      owner = null;
      shut();
      offConnection();
      offNotice?.();
      offNotice = null;
      offFrame?.();
      offFrame = null;
      viewers.clear();
      for (const fn of [...waiters]) fn(null);
    },
    async navigate(who, url) {
      requireOwner(who);
      const c = requireView();
      if (typeof url !== "string" || url.length === 0 || url.length > DESKTOP_CAPTURE_LIMITS.urlChars) throw new CaptureError("convert");
      // La navegación la inicia la persona (`initiator: null`): pública, localhost o privada, pero nunca Jav.
      const intent = ++requestId;
      const epoch = viewEpoch;
      retryUrl = url;
      beginNavigation();
      awaitingStart = true;
      emit();
      const req: LiveRequest = { url, kind: "navigation", initiator: null };
      let refusal: "offline" | "timeout" | "policy" | "jav" = "policy";
      let d: LiveDecision = decideLive(req, net);
      if ("resolve" in d) {
        let addresses: string[];
        try {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const cap = new Promise<string[]>((r) => {
            timer = setTimeout(() => { refusal = "timeout"; r([]); }, limits.lookupMs);
            timer.unref?.();
          });
          addresses = await Promise.race([options.lookup(d.resolve), cap]).finally(() => clearTimeout(timer));
        } catch {
          addresses = [];
        }
        if ((!Array.isArray(addresses) || !addresses.length) && refusal === "policy") refusal = "offline";
        d = decideResolved(req, Array.isArray(addresses) ? addresses : [], net);
      }
      if (intent !== requestId || viewEpoch !== epoch || owner !== who || c !== conn || state !== "open") throw new CaptureError("canceled");
      if ("resolve" in d || !d.allow) {
        awaitingStart = false;
        readiness.fail(readiness.state().generation, !("resolve" in d) && d.reason === "jav" ? "jav" : refusal);
        const reason: CaptureBlockKind = "resolve" in d ? "other" : d.reason;
        blocked = reason;
        emit();
        return { ok: false, blocked: reason };
      }
      let href: string;
      try {
        href = new URL(url).href;
      } catch {
        throw new CaptureError("convert");
      }
      blocked = undefined;
      emit();
      nativeRequestId = intent;
      c.view({ t: "view", op: "navigate", url: href, requestId: intent });
      return { ok: true, navigationId: intent };
    },
    nav(who, op) {
      requireOwner(who);
      const c = requireView();
      if (op !== "back" && op !== "forward" && op !== "reload" && op !== "stop") throw new CaptureError("convert");
      if (op === "reload" && (readiness.state().reason === "policy" || readiness.state().reason === "jav")) throw new CaptureError("noPage");
      if (op === "reload" && retryUrl) {
        void session.navigate(who, retryUrl).catch(() => {});
        return;
      }
      if (hasNavigation && ((op === "back" && !canBack) || (op === "forward" && !canForward))) return;
      if (op === "stop") {
        if (hasNavigation && !["loading","settling"].includes(readiness.state().phase)) return;
        readiness.stop();
        if (!readiness.state().usable) {
          picked = null;
          hover = null;
        }
        awaitingStart = false;
      } else {
        beginNavigation();
        awaitingStart = true;
        retryUrl = null;
      }
      nativeRequestId = ++requestId;
      c.view({ t: "view", op, requestId });
      emit();
    },
    viewRect(who, rect) {
      if (owner === null || owner !== who || !conn) return;
      const r = viewRectOf(rect);
      if (!r) return;
      rectPending = r;
      if (rectTimer) return;
      const wait = rectLast + DESKTOP_CAPTURE_LIMITS.viewRectMs - performance.now();
      if (wait <= 0) return flushRect();
      rectTimer = setTimeout(flushRect, wait);
      rectTimer.unref?.();
    },
    pick(who, signal) {
      if (picking) return Promise.reject(new CaptureError("busy"));
      pendingPick = pick(who, signal);
      return pendingPick;
    },
    pickParent,
    inspectBody: who => selectExact(who),
    inspectChildren,
    clearInspection,
    onTakeEscape(who, cancel) {
      requireOwner(who);
      const entry = { who, cancel };
      takeEscape = entry;
      return () => { if (takeEscape === entry) takeEscape = null; };
    },
    async zoom(who, mode) {
      requireOwner(who);
      const c = requireView();
      if (!isPreviewZoom(mode)) throw new CaptureError("convert");
      if (running || parenting || changingDevice || preview.changing) throw new CaptureError("busy");
      const epoch = viewEpoch;
      await preview.apply(c, device, mode);
      if (owner !== who || conn !== c || viewEpoch !== epoch) throw new CaptureError("canceled");
      fitLatest(c);
      emit();
    },
    async device(who, d) {
      requireOwner(who);
      const c = requireView();
      if (!isWebDevice(d)) throw new CaptureError("convert");
      if (running || picking || parenting) throw new CaptureError("busy");
      if (changingDevice || preview.changing) throw new CaptureError("busy");
      if (device === d) return;
      if (hasNavigation && nativeGeneration > 0 && !capturable()) throw new CaptureError("noPage");
      if (hasNavigation && capturable()) {
        const lock = picked;
        beginNavigation();
        picked = lock;
        readiness.commit(readiness.state().generation);
        emit();
      } else pageEpoch++;
      const epoch = pageEpoch;
      const change = Symbol();
      changingDevice = change;
      try {
        await applyDevice(c, d);
        if (changingDevice === change && conn === c) device = d;
        if (owner !== who || conn !== c || pageEpoch !== epoch) throw new CaptureError("canceled");
        if (picked?.entries && hasNavigation) {
          const lock = picked;
          const world = await isolatedWorld(c);
          const attached = world !== null && await inspectionConnected(c, world, lock.backendNodeId, nextGroup());
          if (pageEpoch !== epoch || picked !== lock) throw new CaptureError("canceled");
          if (!attached) clearInspection(who, "changed");
          else {
            const active = lock.entries!.find(entry => entry.backendNodeId === lock.backendNodeId)!;
            const label = await exactLabel(c, active, world!);
            if (pageEpoch !== epoch || picked !== lock) throw new CaptureError("canceled");
            await highlight(c, active.backendNodeId);
            if (pageEpoch !== epoch || picked !== lock) throw new CaptureError("canceled");
            c.view({ t: "view", op: "pickLocked" });
            picked = { ...lock, label };
            emit();
          }
        }
      } catch (e) {
        if (e instanceof CdpClosedError) throw new CaptureError("closedDuring");
        if (e instanceof CaptureError) throw e;
        log("escritorio:device");
        throw new CaptureError("convert");
      } finally {
        if (changingDevice === change) {
          changingDevice = null;
          fitLatest(c);
          emit();
        }
      }
      c.view({ t: "view", op: "device", device: d });
    },
    async openFolder(who) {
      requireOwner(who);
      const c = conn;
      if (!c || c.closed() || state !== "open") throw new CaptureError("noPage");
      if (folderRequest === c) throw new CaptureError("busy");
      folderRequest = c;
      const epoch = viewEpoch;
      const result = waitNotice<{ ok: boolean; label?: string }>(
        (n) => {
          if (n === null) throw new CaptureError("closedDuring");
          return n.t === "folder" ? { ok: n.ok, ...(n.label !== undefined ? { label: n.label } : {}) } : undefined;
        },
        limits.folderMs,
        () => new CaptureError("canceled"),
      );
      c.view({ t: "view", op: "openFolder" });
      try {
        const folder = await result;
        if (conn !== c || viewEpoch !== epoch || owner !== who) throw new CaptureError("canceled");
        if (folder.ok) usedLocalFolder = true;
        return folder;
      } finally { if (folderRequest === c) folderRequest = null; }
    },
  };
  const offConnection = options.bridge.onConnection(attach);
  attach(options.bridge.connection());
  return session;
}
