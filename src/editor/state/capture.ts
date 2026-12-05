import {
  CAPTURE_COMPONENTIZE_DEFAULT,
  type CaptureBlockKind,
  type CaptureBrowserState,
  type CaptureDelay,
  type CaptureErrorCode,
  type CaptureRegionKind,
  type CaptureStep,
} from "../../core/editorProtocol.ts";
import { CAPTURE_ERROR_MESSAGES } from "../../core/web/captureCopy.ts";
import { locate } from "../../core/model/tree.ts";
import {
  CaptureCanceled,
  CaptureRequestError,
  isCaptureDelay,
  isCaptureRegion,
  type CaptureGhost,
  type CapturePush,
  type CaptureResult,
  type CaptureTakeEvent,
  type CaptureTakeHandle,
  type CaptureView,
} from "../services/captureClient.ts";
import { captureClient } from "../services/net.ts";
import { useEditor } from "./store.ts";
import { pushToast } from "./toasts.ts";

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
  browser: CaptureBrowserState;
  /** Host + ruta de la pestaña (para la barra); nunca query ni fragmento. */
  url: string | null;
  region: CaptureRegionKind;
  delayMs: CaptureDelay;
  /** «Agrupar repeticiones en componentes» (D7, F3-T7): preferencia del editor, recordada en este equipo. */
  componentize: boolean;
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
  settings: { remember: boolean } | null;
  /** «Recordar sesiones» cambiado con el navegador abierto: vale en la próxima apertura (la ayuda lo dice). */
  pendingRemember: boolean | null;
}

export type CaptureEvent =
  | { type: "show" }
  | { type: "hide" }
  | { type: "opening" }
  | { type: "opened" }
  | { type: "openFailed"; error: string; code: CaptureErrorCode | null }
  | { type: "closed" }
  | { type: "view"; view: CaptureView }
  | { type: "field"; region?: unknown; delayMs?: unknown; componentize?: unknown }
  | { type: "take"; target: CaptureTarget; now: number }
  | { type: "countdown"; seconds: number }
  | { type: "ghost"; ghost: CaptureGhost }
  | { type: "progress"; step: CaptureStep; now: number }
  | { type: "done" }
  | { type: "failed"; error: string; code: CaptureErrorCode | null }
  | { type: "canceled" }
  | { type: "disconnected" }
  | { type: "docChanged"; docId: string }
  | { type: "settings"; remember: boolean; browserOpen: boolean; saved?: boolean }
  | { type: "cleared" };

export const CAPTURE_EVENT = "jav:capture-web";
export const CAPTURE_TOAST_GROUP = "web-capture";
const ECHO_MS = 5000;

export const INITIAL_CAPTURE_STATE: CaptureState = Object.freeze({
  bar: "hidden",
  browser: "closed",
  url: null,
  region: "viewport",
  delayMs: 0,
  componentize: CAPTURE_COMPONENTIZE_DEFAULT,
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
});

const IDLE = { phase: "idle", step: null, startedAt: null, seconds: null, target: null, ghost: null } as const;
const busy = (s: CaptureState) => s.phase !== "idle";

/** Transiciones puras del navegador de captura. Un evento que no aplica devuelve el mismo objeto. */
export function reduceCapture(s: CaptureState, e: CaptureEvent): CaptureState {
  switch (e.type) {
    case "show":
      return { ...s, bar: "shown" };
    case "hide":
      return { ...s, ...IDLE, bar: "hidden", error: null, errorCode: null, blocked: null };
    case "opening":
      return { ...s, browser: "opening", error: null, errorCode: null, pendingRemember: null };
    case "opened":
      return s.browser === "opening" ? { ...s, browser: "open" } : s;
    case "openFailed":
      return { ...s, browser: "closed", url: null, error: e.error, errorCode: e.code };
    case "closed":
      return { ...s, ...IDLE, browser: "closed", url: null, blocked: null };
    case "view": {
      const next: CaptureState = { ...s, browser: e.view.state, url: e.view.state === "open" ? e.view.url : null, blocked: e.view.blocked ?? s.blocked };
      // El navegador cerrado no deja una captura a medias en la barra (el servidor contesta `closedDuring`).
      return e.view.state === "closed" || e.view.state === "crashed" ? { ...next, ghost: null } : next;
    }
    case "field": {
      if (busy(s)) return s;
      const region = isCaptureRegion(e.region) ? e.region : s.region;
      const delayMs = isCaptureDelay(e.delayMs) ? e.delayMs : s.delayMs;
      const componentize = typeof e.componentize === "boolean" ? e.componentize : s.componentize;
      return region === s.region && delayMs === s.delayMs && componentize === s.componentize ? s : { ...s, region, delayMs, componentize };
    }
    case "take":
      if (busy(s)) return s;
      return s.delayMs > 0
        ? { ...s, phase: "countdown", step: null, startedAt: null, seconds: s.delayMs / 1000, target: e.target, ghost: null, error: null, errorCode: null }
        : { ...s, phase: "running", step: "snapshot", startedAt: e.now, seconds: null, target: e.target, ghost: null, error: null, errorCode: null };
    case "countdown":
      return s.phase === "countdown" ? { ...s, seconds: e.seconds } : s;
    case "ghost":
      // Solo en el documento fijado: si la persona ya cambió, el fantasma no se pinta en otro sitio.
      if (!busy(s) || !s.target) return s;
      return { ...s, ghost: { ...e.ghost, ...s.target } };
    case "progress":
      if (!busy(s)) return s;
      return { ...s, phase: "running", step: e.step, seconds: null, startedAt: s.startedAt ?? e.now };
    case "done":
      return busy(s) ? { ...s, ...IDLE } : s;
    case "failed":
      return { ...s, ...IDLE, error: e.error, errorCode: e.code };
    case "canceled":
      return busy(s) ? { ...s, ...IDLE } : s;
    case "disconnected": {
      // El servidor cierra el navegador al morir el socket dueño: la barra lo refleja y quita el fantasma.
      const wasActive = busy(s) || s.browser !== "closed";
      return {
        ...s,
        ...IDLE,
        browser: "closed",
        url: null,
        blocked: null,
        ...(wasActive ? { error: CAPTURE_ERROR_MESSAGES.disconnected, errorCode: "disconnected" as const } : {}),
      };
    }
    case "docChanged":
      return s.ghost && s.ghost.docId !== e.docId ? { ...s, ghost: null } : s;
    case "settings":
      return {
        ...s,
        settings: { remember: e.remember },
        pendingRemember: e.saved && e.browserOpen ? e.remember : e.browserOpen ? s.pendingRemember : null,
      };
    case "cleared":
      return { ...s, ...IDLE, browser: "closed", url: null, blocked: null, pendingRemember: null };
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

function saveComponentize(value: boolean): void {
  try {
    browserStorage()?.setItem(COMPONENTIZE_KEY, value ? "1" : "0");
  } catch {
    // Almacenamiento lleno o bloqueado: vale para esta sesión.
  }
}

// ── Almacén externo ───────────────────────────────────────────────────────────────────────────────

let state: CaptureState = { ...INITIAL_CAPTURE_STATE, componentize: loadComponentize(browserStorage()) };
const listeners = new Set<() => void>();
let job: CaptureTakeHandle | null = null;

function dispatch(event: CaptureEvent): void {
  const next = reduceCapture(state, event);
  if (next === state) return;
  state = next;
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

function requestOpen(): void {
  if (state.browser === "opening" || state.browser === "open") return;
  if (!useEditor.getState().connected) {
    dispatch({ type: "openFailed", error: CAPTURE_ERROR_MESSAGES.disconnected, code: "disconnected" });
    return;
  }
  dispatch({ type: "opening" });
  captureClient.open().then(
    () => dispatch({ type: "opened" }),
    (err: unknown) => dispatch({ type: "openFailed", error: errorText(err), code: errorCode(err) }),
  );
}

/** «Capturar web…»: muestra la barra y abre el navegador (si no lo está ya). */
export function openCapture(): void {
  dispatch({ type: "show" });
  requestOpen();
}

/** «Abrir de nuevo» tras `closed`/`crashed` o un error al abrir. */
export function reopenBrowser(): void {
  requestOpen();
}

/** X «Cerrar navegador de captura» (o Escape): cancela lo que esté en curso, cierra Chrome y oculta la barra. */
export function closeCapture(): void {
  cancelCapture();
  const wasOpen = state.browser === "open" || state.browser === "opening";
  dispatch({ type: "hide" });
  dispatch({ type: "closed" });
  if (wasOpen) captureClient.close().catch(() => {});
}

export function setCaptureField(patch: { region?: CaptureRegionKind; delayMs?: CaptureDelay; componentize?: boolean }): void {
  const before = state.componentize;
  dispatch({ type: "field", ...patch });
  // Solo se recuerda lo que el estado aceptó (en curso, el cambio se ignora y no se guarda).
  if (state.componentize !== before) saveComponentize(state.componentize);
}

/**
 * «Capturar». Devuelve false si no se envió nada (sin conexión, sin página o ya en curso). El documento y la
 * página activos quedan fijados aquí: el servidor fija los mismos del socket dueño.
 */
export function takeCapture(): boolean {
  const editor = useEditor.getState();
  if (state.phase !== "idle" || state.browser !== "open" || !state.url || !editor.connected || !editor.docId) return false;
  const target = { docId: editor.docId, pageId: editor.pageId };
  const handle = captureClient.take({ region: state.region, delayMs: state.delayMs, componentize: state.componentize }, (event: CaptureTakeEvent) => {
    if (job !== handle) return;
    if (event.type === "countdown") dispatch({ type: "countdown", seconds: event.seconds });
    else if (event.type === "progress") dispatch({ type: "progress", step: event.step, now: Date.now() });
    else {
      dispatch({ type: "ghost", ghost: event.ghost });
      dispatch({ type: "docChanged", docId: useEditor.getState().docId });
    }
  });
  if (!handle.ref) {
    handle.promise.catch(() => {});
    return false;
  }
  job = handle;
  dispatch({ type: "take", target, now: Date.now() });
  handle.promise.then(
    (result) => {
      if (job !== handle) return;
      job = null;
      dispatch({ type: "done" });
      pushToast({ ...captureSuccessToast(result), tone: "info", actions: [], group: CAPTURE_TOAST_GROUP });
      revealWhenPresent(result.id, target.docId);
    },
    (err: unknown) => {
      if (job !== handle) return;
      job = null;
      if (err instanceof CaptureCanceled || errorCode(err) === "canceled") dispatch({ type: "canceled" });
      else if (errorCode(err) === "disconnected") dispatch({ type: "disconnected" });
      else dispatch({ type: "failed", error: errorText(err), code: errorCode(err) });
    },
  );
  return true;
}

/** «Cancelar» en la cuenta atrás o durante la captura. */
export function cancelCapture(): void {
  const current = job;
  job = null;
  current?.cancel();
  dispatch({ type: "canceled" });
}

/** Ajustes › General: lee «Recordar sesiones». */
export function loadCaptureSettings(): Promise<void> {
  return captureClient.settings().then((reply) => dispatch({ type: "settings", ...reply }));
}

/** Ajustes › «Recordar sesiones». Con el navegador abierto vale en la próxima apertura. Rechaza con texto fijo. */
export function saveCaptureSettings(remember: boolean): Promise<void> {
  return captureClient.saveSettings(remember).then((reply) => dispatch({ type: "settings", ...reply, saved: true }));
}

/** «Cerrar sesión y borrar datos» (tras la confirmación de dos clics de la UI). Rechaza con texto fijo. */
export function clearCaptureData(): Promise<void> {
  if (job) cancelCapture();
  return captureClient.clearData().then(() => dispatch({ type: "cleared" }));
}

/** El frame llega por `doc:delta` tras `capture:done`: se selecciona y encuadra solo en el documento fijado. */
function revealWhenPresent(id: string, docId: string): void {
  const reveal = () => {
    const s = useEditor.getState();
    if (s.docId !== docId) return true;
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
  if (push.type === "state") dispatch({ type: "view", view: push.view });
  else {
    job = null;
    dispatch({ type: "disconnected" });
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
    if (s.docId !== prev.docId) dispatch({ type: "docChanged", docId: s.docId });
  }),
];
if (typeof window !== "undefined" && typeof window.addEventListener === "function") wiring.push(listenCaptureEvent(window));
if (import.meta.hot) import.meta.hot.dispose(() => wiring.forEach((stop) => stop()));

export function resetCaptureForTests(): void {
  job = null;
  state = INITIAL_CAPTURE_STATE;
  listeners.forEach((fn) => fn());
}
