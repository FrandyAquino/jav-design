// Cliente del navegador de captura (spec 066 · fase 2, F2-T10). Solo el WS del editor (`capture:*`, D12): ni RPC
// ni MCP. Las peticiones con `ref` pasan por el registro de `pendingRequests.ts` que le da `net.ts` (el mismo de
// todas las demás: perder el socket las rechaza juntas); los empujes del servidor (`capture:state`, `ghost`,
// `progress`, `countdown`) se validan aquí campo a campo antes de llegar al estado. No importa `server/` ni
// `net.ts` en tiempo de ejecución: `net.ts` crea la instancia con su transporte.
import {
  CAPTURE_BLOCK_KINDS,
  CAPTURE_COMPONENTIZE_DEFAULT,
  CAPTURE_BROWSER_STATES,
  CAPTURE_DELAYS,
  CAPTURE_ERROR_CODES,
  CAPTURE_REGIONS,
  CAPTURE_STEPS,
  LIVE_CAPTURE_LIMITS,
  type CaptureBlockKind,
  type CaptureBrowserState,
  type CaptureDelay,
  type CaptureErrorCode,
  type CaptureRegionKind,
  type CaptureStep,
} from "../../core/editorProtocol.ts";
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
  "capture:settings",
  "capture:cleared",
  "capture:state",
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
  state: CaptureBrowserState;
  /** Host + ruta (sin query ni fragmento), ≤ `LIVE_CAPTURE_LIMITS.urlChars`. */
  url: string | null;
  blocked: CaptureBlockKind | null;
}

export interface CaptureSettingsReply {
  remember: boolean;
  browserOpen: boolean;
}

/** Empujes de una captura concreta (su `ref`): llegan solo al que la pidió. */
export type CaptureTakeEvent =
  | { type: "countdown"; seconds: number }
  | { type: "ghost"; ghost: CaptureGhost }
  | { type: "progress"; step: CaptureStep };

/** Empujes sin `ref`: el estado del navegador del dueño y la conexión perdida (aviso local). */
export type CapturePush = { type: "state"; view: CaptureView } | { type: "disconnected" };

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
  promise: Promise<CaptureResult>;
  /** Manda `capture:cancel` y rechaza con `CaptureCanceled`; la respuesta que llegue después se ignora. */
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
});

const OFFLINE_TEXT = CAPTURE_ERROR_MESSAGES.disconnected;
const LATE_TEXT = "El servidor no respondió a tiempo; vuelve a intentarlo.";
const FALLBACK_TEXT = CAPTURE_ERROR_MESSAGES.convert;
const MAX_WARNINGS = 8;
const MAX_TEXT = 300;
const MAX_COORD = 1e7;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const CONTROL = /[\p{Cc}\p{Cf}\u2028\u2029]/u;

const lost = () => new CaptureRequestError(OFFLINE_TEXT, "disconnected");
const late = () => new CaptureRequestError(LATE_TEXT, null);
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

/** `capture:state` con forma comprobada, o null. */
export function captureViewOf(msg: Record<string, unknown>): CaptureView | null {
  if (!CAPTURE_BROWSER_STATES.includes(msg.state as CaptureBrowserState)) return null;
  const url = typeof msg.url === "string" && msg.url.length <= LIVE_CAPTURE_LIMITS.urlChars && !CONTROL.test(msg.url) && msg.url ? msg.url : null;
  const blocked = CAPTURE_BLOCK_KINDS.includes(msg.blocked as CaptureBlockKind) ? (msg.blocked as CaptureBlockKind) : null;
  return { state: msg.state as CaptureBrowserState, url, blocked };
}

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
  const settings = msg.settings as { remember?: unknown } | null | undefined;
  if (!settings || typeof settings !== "object" || typeof settings.remember !== "boolean") return null;
  return { remember: settings.remember, browserOpen: msg.browserOpen === true };
}

const KIND = {
  open: "capture:open",
  close: "capture:close",
  take: "capture:take",
  settings: "capture:settings",
  clearData: "capture:clearData",
} as const;

export function createCaptureClient(transport: CaptureTransport) {
  const { requests } = transport;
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
    open(): Promise<void> {
      return start<void>("capture:open", KIND.open, {}, CAPTURE_CLIENT_TIMEOUTS.open).promise;
    },
    close(): Promise<void> {
      return start<void>("capture:close", KIND.close, {}, CAPTURE_CLIENT_TIMEOUTS.close).promise;
    },
    /**
     * Campo a campo: el servidor fija documento, página, firma y sitio (nada de eso sale de aquí). `componentize`
     * (F3-T7) solo viaja si difiere de `CAPTURE_COMPONENTIZE_DEFAULT`: ausente vale lo mismo en el servidor.
     */
    take(input: { region: CaptureRegionKind; delayMs: CaptureDelay; componentize?: boolean }, onEvent: (event: CaptureTakeEvent) => void): CaptureTakeHandle {
      if (!isCaptureRegion(input.region) || !isCaptureDelay(input.delayMs) || (input.componentize !== undefined && typeof input.componentize !== "boolean")) {
        return { ref: "", promise: Promise.reject(new CaptureRequestError(FALLBACK_TEXT, null)), cancel: () => {} };
      }
      let ref = "";
      const cancelOnServer = () => void transport.send({ type: "capture:cancel", ref });
      const started = start<CaptureResult>(
        "capture:take",
        KIND.take,
        {
          region: input.region,
          delayMs: input.delayMs,
          ...(input.componentize !== undefined && input.componentize !== CAPTURE_COMPONENTIZE_DEFAULT ? { componentize: input.componentize } : {}),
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
          requests.settle(ref, { ok: false, error: new CaptureCanceled() }, KIND.take);
        },
      };
    },
    settings(): Promise<CaptureSettingsReply> {
      return start<CaptureSettingsReply>("capture:settings", KIND.settings, {}, CAPTURE_CLIENT_TIMEOUTS.settings).promise;
    },
    saveSettings(remember: boolean): Promise<CaptureSettingsReply> {
      if (typeof remember !== "boolean") return Promise.reject(new CaptureRequestError(FALLBACK_TEXT, null));
      return start<CaptureSettingsReply>("capture:saveSettings", KIND.settings, { remember }, CAPTURE_CLIENT_TIMEOUTS.settings).promise;
    },
    clearData(): Promise<void> {
      return start<void>("capture:clearData", KIND.clearData, {}, CAPTURE_CLIENT_TIMEOUTS.clearData).promise;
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
          return reply(KIND.open, msg.ok === true, undefined);
        case "capture:closed":
          return reply(KIND.close, msg.ok === true, undefined);
        case "capture:cleared":
          return reply(KIND.clearData, msg.ok === true, undefined);
        case "capture:settings": {
          const value = msg.ok === true ? settingsOf(msg) : null;
          return reply(KIND.settings, value !== null, value);
        }
        case "capture:done": {
          const value = msg.ok === true ? captureResultOf(msg) : null;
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
    return step ? { type: "progress", step } : null;
  }
  const ghost = captureGhostOf(msg);
  return ghost ? { type: "ghost", ghost } : null;
}

export type CaptureClient = ReturnType<typeof createCaptureClient>;
