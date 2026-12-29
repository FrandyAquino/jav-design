import { type WebImportStep } from "../../core/editorProtocol.ts";
import { locate } from "../../core/model/tree.ts";
import { WEB_DEVICES, type WebDevice } from "../../core/web/devices.ts";
import { JAV_FIXED_PORTS, WebUrlError, normalizeUrlInput, parseWebUrl } from "../../core/web/urlPolicy.ts";
import { WebImportCanceled, WebImportUncertain, importWeb, type ImportWebResult } from "../services/net.ts";
import { useEditor } from "./store.ts";
import { pushToast } from "./toasts.ts";

/**
 * Importar una web desde el editor (spec 025 · D11, Experiencia). Estado externo (como `importJav.ts`, sin tocar
 * store.ts) que lee `WebImportDialog` con `useSyncExternalStore`. Lo que se sabe sin red se comprueba aquí y no
 * se envía; el resto lo decide el servidor (red privada, DNS, redirecciones…).
 */

export type WebImportMode = "page" | "element";

export interface WebImportState {
  open: boolean;
  phase: "idle" | "running";
  step: WebImportStep | null;
  /** Se pidió cancelar y se espera la respuesta definitiva del servidor (pudo haber insertado ya, #21). */
  canceling: boolean;
  /** El error es un resultado incierto: la web pudo importarse o no; hay que revisar el documento. */
  uncertain: boolean;
  startedAt: number | null;
  /** Error del servidor (o de la conexión) ya listo para enseñar, con mayúscula inicial. */
  error: string | null;
  url: string;
  device: WebDevice;
  mode: WebImportMode;
  selector: string;
  /** El problema local se enseña bajo el campo tras salir de él o intentar importar, no mientras se escribe. */
  showProblem: boolean;
  /** Sube con cada apertura: el diálogo enfoca y selecciona «Dirección» al cambiar. */
  openSeq: number;
}

export const WEB_IMPORT_TOAST_GROUP = "web-import";
export const WEB_IMPORT_EVENT = "jav:import-web";
export const WEB_IMPORT_CANCELED_TOAST = "Importación cancelada";
export const WEB_IMPORT_CANCELING = "Cancelando…";
export const MAX_SELECTOR_CHARS = 200;
export const SELECTOR_EMPTY = "Escribe el selector del elemento";
export const SELECTOR_TOO_LONG = `El selector es demasiado largo (máx. ${MAX_SELECTOR_CHARS} caracteres)`;
export const OFFLINE_REASON = "Sin conexión con el servidor Jav";
export const BUSY_REASON = "Ya se está importando una web";
const ERROR_PREFIX = "No se pudo importar la web: ";
/** Cuánto se espera a que el frame llegue al documento para seleccionarlo (como los avisos de borrado). */
const ECHO_MS = 5000;

const STEP_LABELS: Record<WebImportStep, string> = {
  launch: "Abriendo un navegador aparte…",
  load: "Cargando la página…",
  settle: "Esperando a que termine de cargar…",
  extract: "Leyendo la página…",
  images: "Guardando imágenes…",
  insert: "Creando capas…",
};

const capitalize = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/;

/** Texto del paso (el que anuncia `role="status"`). */
export function stepLabel(step: WebImportStep): string {
  return STEP_LABELS[step];
}

/** «Cargando la página… · 12 s». */
export function stepText(step: WebImportStep, seconds: number): string {
  return `${STEP_LABELS[step]} · ${Math.max(0, Math.floor(seconds))} s`;
}

/** Puertos de Jav que el editor conoce: los fijos y el suyo (el servidor añade el real y `JAV_DEV_PORT`). */
export function editorJavPorts(loc: { port?: string; protocol?: string } | undefined): ReadonlySet<number> {
  return new Set([...JAV_FIXED_PORTS, ...editorOriginPorts(loc)]);
}

/** La barra integrada solo puede determinar el puerto del editor actual sin consultar al servidor. */
export function editorOriginPorts(loc: { port?: string; protocol?: string } | undefined): ReadonlySet<number> {
  const ports = new Set<number>();
  if (loc) {
    const own = loc.port ? Number(loc.port) : loc.protocol === "https:" ? 443 : loc.protocol === "http:" ? 80 : NaN;
    if (Number.isInteger(own) && own > 0) ports.add(own);
  }
  return ports;
}

export interface WebImportProblem {
  field: "url" | "selector";
  /** Con mayúscula inicial: va bajo el campo y en el `data-tip` de «Importar». */
  message: string;
}

/** Problema local (sin red) de lo escrito, o null. La URL se normaliza antes, como al importar. */
export function webImportProblem(
  input: { url: string; mode?: WebImportMode; selector?: string },
  javPorts: ReadonlySet<number>,
): WebImportProblem | null {
  try {
    parseWebUrl(normalizeUrlInput(input.url), javPorts);
  } catch (err) {
    if (err instanceof WebUrlError) return { field: "url", message: capitalize(err.message) };
    throw err;
  }
  if (input.mode === "element") {
    const sel = (input.selector ?? "").trim();
    if (!sel) return { field: "selector", message: SELECTOR_EMPTY };
    if (sel.length > MAX_SELECTOR_CHARS) return { field: "selector", message: SELECTOR_TOO_LONG };
    if (CONTROL.test(sel)) return { field: "selector", message: "El selector no puede llevar saltos de línea ni caracteres de control" };
  }
  return null;
}

/** Aviso de éxito: «Web importada: «localhost · Escritorio 1440» · 312 capas» (+ avisos en el `tip`). */
export function successToast(result: Pick<ImportWebResult, "name" | "nodes" | "warnings">): { message: string; tip?: string; duration: number } {
  const layers = result.nodes === 1 ? "1 capa" : `${result.nodes} capas`;
  const head = `Web importada: «${result.name}» · ${layers}`;
  const n = result.warnings.length;
  if (n === 0) return { message: head, duration: 4000 };
  return { message: `${head} · ${n === 1 ? "1 aviso" : `${n} avisos`}`, tip: result.warnings.join("\n"), duration: 8000 };
}

/** Motivo del servidor listo para el diálogo: los que van tras los dos puntos llevan el prefijo de § Copy. */
export function webErrorText(reason: string): string {
  const text = reason.trim() || "el servidor no pudo importar la web";
  if (text.startsWith(ERROR_PREFIX)) return text;
  return /^\p{Ll}/u.test(text) ? `${ERROR_PREFIX}${text}` : text;
}

/** Motivo de «Importar» deshabilitado, o null si se puede pulsar. */
export function submitBlocker(state: Pick<WebImportState, "phase" | "url" | "mode" | "selector">, connected: boolean, javPorts: ReadonlySet<number>): string | null {
  if (state.phase === "running") return BUSY_REASON;
  if (!state.url.trim()) return capitalize(new WebUrlError("empty").message);
  if (!connected) return OFFLINE_REASON;
  return webImportProblem(state, javPorts)?.message ?? null;
}

let state: WebImportState = {
  open: false,
  phase: "idle",
  step: null,
  canceling: false,
  uncertain: false,
  startedAt: null,
  error: null,
  url: "",
  device: "desktop",
  mode: "page",
  selector: "",
  showProblem: false,
  openSeq: 0,
};
const listeners = new Set<() => void>();
let opener: HTMLElement | null = null;
let job: { cancel(): void } | null = null;

function set(patch: Partial<WebImportState>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}

export function getWebImport(): WebImportState {
  return state;
}

export function subscribeWebImport(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** A quién devolver el foco al cerrar (el disparador «Documento: …» o lo enfocado al abrir). */
export function webImportOpener(): HTMLElement | null {
  return opener;
}

function currentJavPorts(): ReadonlySet<number> {
  return editorJavPorts(typeof location === "undefined" ? undefined : location);
}

/** Abre el diálogo conservando lo escrito en esta sesión. */
export function openWebImport(from?: HTMLElement | null): void {
  if (!state.open) {
    const active = typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null;
    opener = from ?? active;
  }
  set({ open: true, openSeq: state.openSeq + 1, error: state.phase === "running" ? state.error : null });
}

/** Cierra (y cancela si está importando: cerrar no deja nada a medias). */
export function closeWebImport(): void {
  if (state.phase === "running") cancelWebImport();
  set({ open: false, showProblem: false });
}

export function setWebImportField(patch: Partial<Pick<WebImportState, "url" | "device" | "mode" | "selector">>): void {
  if (state.phase === "running") return;
  set({ ...patch, error: null, uncertain: false, ...(patch.url !== undefined ? { showProblem: false } : {}) });
}

/** Al salir de «Dirección»: se muestra ya normalizada y, si hay problema, bajo el campo. */
export function normalizeWebImportUrl(): void {
  if (state.phase === "running") return;
  const url = normalizeUrlInput(state.url);
  set({ url, showProblem: url.trim() !== "" });
}

/**
 * Esc o «Cancelar» con la importación en curso: pide cancelar y espera el resultado definitivo (#21). El servidor
 * pudo haber insertado ya las capas: hasta que responda no se anuncia nada ni se permite repetir.
 */
export function cancelWebImport(): void {
  if (state.phase !== "running" || state.canceling) return;
  set({ canceling: true });
  job?.cancel();
}

/**
 * Enter o «Importar». Devuelve false si no se envió nada (problema local, sin conexión o ya en curso): el
 * diálogo vuelve a poner el foco en el campo del problema.
 */
export function submitWebImport(): boolean {
  if (state.phase === "running") return false;
  const url = normalizeUrlInput(state.url);
  const mode = state.mode;
  const selector = mode === "element" ? state.selector.trim() : "";
  const problem = webImportProblem({ url, mode, selector }, currentJavPorts());
  if (problem || !useEditor.getState().connected) {
    set({ url, selector: mode === "element" ? selector : state.selector, showProblem: true });
    return false;
  }
  const handle = importWeb({ url, device: state.device, ...(selector ? { selector } : {}) }, (step) => {
    if (job === handle) set({ step });
  });
  job = handle;
  set({ url, phase: "running", step: "launch", canceling: false, uncertain: false, startedAt: Date.now(), error: null, showProblem: false });
  handle.promise.then(
    (result) => {
      if (job !== handle) return;
      job = null;
      // Un éxito tras pedir cancelar también es un éxito: el frame ya existe (una vez) y se enseña.
      set({ phase: "idle", step: null, canceling: false, startedAt: null, open: false });
      pushToast({ ...successToast(result), tone: "info", actions: [], group: WEB_IMPORT_TOAST_GROUP });
      revealWhenPresent(result.id);
    },
    (err: unknown) => {
      if (job !== handle) return;
      job = null;
      if (err instanceof WebImportCanceled) {
        set({ phase: "idle", step: null, canceling: false, startedAt: null, error: null });
        pushToast({ message: WEB_IMPORT_CANCELED_TOAST, tone: "info", actions: [], duration: 4000, group: WEB_IMPORT_TOAST_GROUP });
        return;
      }
      if (err instanceof WebImportUncertain) {
        set({ phase: "idle", step: null, canceling: false, startedAt: null, error: err.message, uncertain: true });
        // También con el diálogo cerrado: la persona debe revisar el documento antes de repetir.
        pushToast({ message: err.message, tone: "info", actions: [], duration: 8000, group: WEB_IMPORT_TOAST_GROUP });
        return;
      }
      const reason = err instanceof Error && err.message ? err.message : String(err);
      set({ phase: "idle", step: null, canceling: false, startedAt: null, error: webErrorText(reason) });
    },
  );
  return true;
}

/** El frame llega por `doc:delta` después de `web:imported`: se selecciona y encuadra cuando esté (≤ 5 s). */
function revealWhenPresent(id: string): void {
  const reveal = () => {
    const s = useEditor.getState();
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
    if (s.doc === prev.doc || !reveal()) return;
    clearTimeout(timer);
    unsubscribe();
  });
}

/** Archivo › «Importar web…» del escritorio lanza este evento fijo (sin preload ni IPC). */
export function listenWebImportEvent(target: EventTarget): () => void {
  const onEvent = () => openWebImport();
  target.addEventListener(WEB_IMPORT_EVENT, onEvent);
  return () => target.removeEventListener(WEB_IMPORT_EVENT, onEvent);
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  const stop = listenWebImportEvent(window);
  if (import.meta.hot) import.meta.hot.dispose(stop);
}

export function deviceLabel(device: WebDevice): string {
  return `${WEB_DEVICES[device].label} · ${WEB_DEVICES[device].width}`;
}

export function resetWebImportForTests(): void {
  job = null;
  opener = null;
  state = { ...state, open: false, phase: "idle", step: null, canceling: false, uncertain: false, startedAt: null, error: null, url: "", device: "desktop", mode: "page", selector: "", showProblem: false };
  listeners.forEach((fn) => fn());
}
