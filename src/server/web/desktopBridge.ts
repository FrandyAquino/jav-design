// Puente escritorio ↔ servidor de la captura integrada (spec 066 · D13, C9; F4-T4).
//
// El proceso principal de Electron controla la vista de captura (`WebContentsView` + `webContents.debugger`) y el
// servidor ejecuta el extractor v2 de siempre por este canal: un WebSocket en `GET /desktop-capture` que **ningún
// navegador puede abrir**:
//   - Host de Jav (si no, 421) y SIN cabecera `Origin` (si viene, 403: todo navegador la manda en un WebSocket).
//   - `x-jav-capture-token` comparada en tiempo constante con el token vigente (si no, 401 sin cuerpo). El token lo
//     entrega el proceso principal por el canal IPC de `spawn` (`desktopIpc.ts · captureTokenMessage`), nunca por el
//     entorno; uno nuevo por intento de conexión y se gasta al usarse (una conexión por token).
//   - Una conexión a la vez (la segunda, 409); `maxPayload` 40 MiB; ping cada 10 s: un ping sin respuesta o un
//     cierre invalida la conexión (el escritorio pide token nuevo por IPC).
//
// Lo que llega del escritorio es **dato hostil** (lo produce un navegador que ejecuta una página que no
// controlamos): cada mensaje tiene forma comprobada y topes; solo suben los eventos de la lista blanca; las
// respuestas crudas (`raw`) llegan en binario `[id u32 BE][JSON del result]` y se entregan como bytes sin
// `JSON.parse` (D6). Lo que baja es una lista blanca de métodos CDP con la regla del mundo aislado
// (`createWorldGuard`): `Runtime.evaluate`, `DOM.resolveNode` y `Runtime.callFunctionOn` solo en un mundo que creó el
// propio puente (`Page.createIsolatedWorld`) o sobre objetos obtenidos en él. El escritorio aplica la misma regla
// (F4-T5); aquí se aplica primero.
//
// Nada de lo que pasa por aquí (snapshot, ayudante, URLs) se escribe en disco ni en el registro: `log` solo recibe
// códigos fijos.
import { timingSafeEqual } from "node:crypto";
import { STATUS_CODES, type IncomingMessage, type Server } from "node:http";
import type { Duplex } from "node:stream";
import { type RawData, type WebSocket, WebSocketServer } from "ws";
import { CAPTURE_READINESS_REASONS, type CaptureReadinessReason, CAPTURE_BROWSER_STATES, CAPTURE_LOAD_ERRORS, type CaptureBrowserState, type CaptureLoadError } from "../../core/editorProtocol.ts";
import type { WebDevice } from "../../core/web/devices.ts";
import { isCaptureToken } from "../desktopIpc.ts";
import { CdpClosedError, CdpError, type CdpListener, type CdpParams, MAX_CDP_MESSAGE, MAX_CDP_SESSION_MESSAGE, type RawCdpClient, type RawCdpStats } from "./cdp.ts";

const MiB = 1024 * 1024;

/** Ruta del puente (WebSocket). */
export const DESKTOP_CAPTURE_PATH = "/desktop-capture";
/** Cabecera con el token por conexión (minúsculas: así la entrega Node). */
export const DESKTOP_CAPTURE_TOKEN_HEADER = "x-jav-capture-token";
/**
 * Sesión CDP del documento principal de la vista. El depurador de Electron no usa `sessionId` para su objetivo
 * propio; el resto del pipeline (`liveExtract`, `snapshot`, `liveResources`) necesita uno: este alias se traduce a
 * «sin `sessionId`» al bajar y los eventos sin `sessionId` llegan con él.
 */
export const DESKTOP_MAIN_SESSION = "jav-desktop-main";

export const DESKTOP_BRIDGE_LIMITS = Object.freeze({
  maxPayload: 40 * MiB,
  pingMs: 10_000,
  /** Mensaje de texto (respuestas y eventos): el tope del cliente CDP; más grande es fatal (no se puede atribuir). */
  textBytes: MAX_CDP_MESSAGE,
  /** Texto de un error de CDP. */
  errorChars: 300,
  /** URL de la vista tal como la manda el escritorio (se recorta para la barra en `desktopSource`). */
  urlChars: 8192,
  /** `sessionId` de un objetivo hijo (OOPIF). */
  sessionIdChars: 128,
  /** Nombre de la carpeta abierta (una línea). */
  folderLabelChars: 60,
  /** Objetos remotos recordados por el guardián del mundo aislado. */
  maxObjects: 20_000,
  /** Un token sin usar caduca: el escritorio pide otro en cada intento (revisión de seguridad de la parte 1). */
  tokenTtlMs: 30_000,
});

/**
 * Métodos CDP que el servidor puede pedir al escritorio (contrato de la fase 4). Lo demás → `CdpError` sin enviarlo.
 * `Page.enable`, `Runtime.enable`, `DOM.enable` y `Network.enable` los exigen `frameNavigated`,
 * `executionContextCreated`, `Overlay` y `liveResources`.
 */
export const DESKTOP_METHODS: readonly string[] = Object.freeze([
  "Page.enable",
  "Runtime.enable",
  "DOM.enable",
  "Network.enable",
  "DOMSnapshot.captureSnapshot",
  "DOM.describeNode",
  "DOM.getNodeForLocation",
  "DOM.resolveNode",
  "Runtime.evaluate",
  "Runtime.callFunctionOn",
  "Runtime.getProperties",
  "Runtime.releaseObjectGroup",
  "Runtime.terminateExecution",
  "Page.createIsolatedWorld",
  "Page.getFrameTree",
  "Page.getLayoutMetrics",
  "Page.captureScreenshot",
  "Page.getResourceContent",
  "Network.getResponseBody",
  "Emulation.setFocusEmulationEnabled",
  "Emulation.setDeviceMetricsOverride",
  "Emulation.clearDeviceMetricsOverride",
  "Animation.enable",
  "Animation.getPlaybackRate",
  "Animation.setPlaybackRate",
  // Desviación declarada (F4-T5): `liveExtract` la llama en su `finally` para dejar la página como estaba; es la
  // pareja de `Animation.enable`, no lee nada de la página y la comparte con Chrome con ventana.
  "Animation.disable",
  "Overlay.enable",
  "Overlay.setInspectMode",
  // Navegador integrado: resaltar el elemento elegido (y su padre con «Elemento padre») y quitar el resaltado antes de
  // capturar. Solo pintan encima de la página; no leen nada de ella.
  "Overlay.highlightNode",
  "Overlay.hideHighlight",
  "Target.setAutoAttach",
]);

/**
 * Eventos que suben del escritorio a los oyentes del servidor (lo demás se descarta). Los de la spec más
 * (desviación declarada, F4-T4) los que `liveResources` necesita tal cual (`requestWillBeSent` para las
 * redirecciones, `dataReceived` y `loadingFinished` para el tamaño) y `executionContextsCleared`, que invalida los
 * mundos registrados al navegar.
 */
export const DESKTOP_EVENTS: readonly string[] = Object.freeze([
  "Page.frameNavigated",
  "Page.frameDetached",
  "Page.navigatedWithinDocument",
  "Runtime.executionContextCreated",
  "Runtime.executionContextDestroyed",
  "Runtime.executionContextsCleared",
  "Network.responseReceived",
  "Network.requestWillBeSent",
  "Network.dataReceived",
  "Network.loadingFinished",
  "Network.loadingFailed",
  "Overlay.inspectNodeRequested",
  "Target.attachedToTarget",
  "Target.detachedFromTarget",
]);

// ── Contrato de mensajes (fase 4) ─────────────────────────────────────────────────────────────────────────────

/** `clearData` (se fija aquí, F4-T5): cierra la vista y vacía `persist:jav-capture`; el escritorio responde `cleared`. */
export type ViewOp = "open" | "close" | "back" | "forward" | "reload" | "stop" | "pick" | "pickLocked" | "pickCancel" | "openFolder" | "clearData";
export type BridgeViewCommand =
  | { t: "view"; op: Exclude<ViewOp, "pick" | "open">; requestId?: number }
  | { t: "view"; op: "open"; requestId?: number; remember?: boolean }
  | { t: "view"; op: "pick"; nativePointer?: boolean }
  | { t: "view"; op: "navigate"; url: string; requestId?: number }
  | { t: "view"; op: "bounds"; rect: { x: number; y: number; w: number; h: number }; parked?: true; canvas?: true }
  | { t: "view"; op: "device"; device: WebDevice };
export type BridgeToDesktop =
  | { t: "cmd"; id: number; method: string; params?: Record<string, unknown>; sessionId?: string; raw?: true }
  | BridgeViewCommand;

export interface DesktopNavigation {
  generation: number;
  phase: "loading" | "committed" | "failed" | "stopped";
  reason?: CaptureReadinessReason;
  status?: number;
}
export function parseDesktopNavigation(value: unknown): DesktopNavigation | null {
  const n = rec(value);
  if (!isId(n.generation) || n.generation < 0 || typeof n.phase !== "string" || !["loading", "committed", "failed", "stopped"].includes(n.phase)) return null;
  if (n.reason !== undefined && !CAPTURE_READINESS_REASONS.includes(n.reason as CaptureReadinessReason)) return null;
  if (n.status !== undefined && (!isId(n.status) || n.status < 400 || n.status > 599)) return null;
  return { generation: n.generation, phase: n.phase as DesktopNavigation["phase"],
    ...(n.reason !== undefined ? { reason: n.reason as CaptureReadinessReason } : {}),
    ...(typeof n.status === "number" ? { status: n.status } : {}) };
}
export interface DesktopViewState {
  requestId?: number;
  navigation?: DesktopNavigation;
  nativePointer?: boolean;
  t: "view";
  state: CaptureBrowserState;
  url: string | null;
  canBack: boolean;
  canForward: boolean;
  devtools: boolean;
  /** Navegador integrado: cargando y fallo de carga del marco principal (ausentes en un escritorio anterior). */
  loading: boolean;
  loadError: CaptureLoadError | null;
}
export type DesktopNotice =
  | DesktopViewState
  | { t: "previewBounds"; width: number; height: number }
  | { t: "folder"; ok: boolean; label?: string }
  | { t: "pointer"; phase: "hover" | "lock" | "leave"; x: number; y: number }
  | { t: "picked"; backendNodeId: number }
  /** Esc en la página durante «Elegir elemento» (navegador integrado): cancela la elección. */
  | { t: "pickEscape" }
  /** Esc en la página de un frame web vivo del lienzo: salir del modo vivo. */
  | { t: "canvasEscape" }
  | { t: "cleared"; ok: boolean };
export type DesktopToBridge =
  | { t: "res"; id: number; result?: unknown; error?: string }
  | { t: "evt"; method: string; params: unknown; sessionId?: string }
  | DesktopNotice;

// ── Regla del mundo aislado ───────────────────────────────────────────────────────────────────────────────────

const rec = (v: unknown): CdpParams => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as CdpParams) : {});
const isId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);

/** Lista blanca + mundo aislado. Pura (sin E/S): la comparten el servidor y el escritorio (F4-T5). */
export interface WorldGuard {
  /** `null` = permitido; si no, el motivo (texto fijo, nunca de la página). */
  check(method: string, params: CdpParams, sessionId: string): string | null;
  /** Respuesta de un comando permitido: registra mundos creados y objetos obtenidos en ellos. */
  observe(method: string, params: CdpParams, result: CdpParams, sessionId: string): void;
  /** Evento: invalida mundos y objetos que ya no existen. */
  event(method: string, params: CdpParams, sessionId: string): void;
  /** Olvida todo (o una sesión). */
  reset(sessionId?: string): void;
  /** Para pruebas: cuántos mundos y objetos recuerda. */
  size(): { worlds: number; objects: number };
}

export function createWorldGuard(maxObjects: number = DESKTOP_BRIDGE_LIMITS.maxObjects): WorldGuard {
  /** Sesión → ids de contexto de los mundos que creó el puente. */
  const worlds = new Map<string, Set<number>>();
  /** Clave `sesión\0objectId` → grupo (en orden de inserción, para olvidar los más antiguos). */
  const objects = new Map<string, string>();
  const key = (sessionId: string, objectId: string) => `${sessionId}\0${objectId}`;
  const world = (sessionId: string, id: unknown) => isId(id) && worlds.get(sessionId)?.has(id) === true;
  const known = (sessionId: string, objectId: unknown) => typeof objectId === "string" && objectId !== "" && objects.has(key(sessionId, objectId));
  const remember = (sessionId: string, objectId: unknown, group: string) => {
    if (typeof objectId !== "string" || !objectId || objectId.length > 256) return;
    const k = key(sessionId, objectId);
    objects.delete(k);
    objects.set(k, group);
    while (objects.size > maxObjects) objects.delete(objects.keys().next().value!);
  };
  const groupOf = (params: CdpParams) => (typeof params.objectGroup === "string" ? params.objectGroup : "");
  const resetSession = (sessionId: string) => {
    worlds.delete(sessionId);
    const prefix = `${sessionId}\0`;
    for (const k of [...objects.keys()]) if (k.startsWith(prefix)) objects.delete(k);
  };

  return {
    check(method, params, sessionId) {
      if (!DESKTOP_METHODS.includes(method)) return "método no permitido";
      // `uniqueContextId` elegiría un contexto sin pasar por la regla.
      if (Object.hasOwn(params, "uniqueContextId")) return "contexto no permitido";
      switch (method) {
        case "DOM.getNodeForLocation":
          return [params.x, params.y].every(n => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 100000) &&
            params.includeUserAgentShadowDOM === false && params.ignorePointerEventsNone === false ? null : "punto de inspección inválido";
        case "Page.createIsolatedWorld":
          if (params.grantUniveralAccess === true || params.grantUniversalAccess === true) return "mundo con acceso universal";
          return typeof params.frameId === "string" && params.frameId ? null : "marco inválido";
        case "Runtime.evaluate":
          return world(sessionId, params.contextId) ? null : "fuera del mundo aislado";
        case "DOM.resolveNode":
          return world(sessionId, params.executionContextId) ? null : "fuera del mundo aislado";
        case "Runtime.callFunctionOn": {
          if (params.objectId !== undefined) {
            if (!known(sessionId, params.objectId)) return "objeto ajeno";
            if (params.executionContextId !== undefined && !world(sessionId, params.executionContextId)) return "fuera del mundo aislado";
          } else if (!world(sessionId, params.executionContextId)) return "fuera del mundo aislado";
          if (params.arguments !== undefined) {
            if (!Array.isArray(params.arguments)) return "argumentos inválidos";
            for (const arg of params.arguments) {
              const a = rec(arg);
              if (a.objectId !== undefined && !known(sessionId, a.objectId)) return "objeto ajeno";
            }
          }
          return null;
        }
        case "Runtime.getProperties":
          return known(sessionId, params.objectId) ? null : "objeto ajeno";
        case "DOM.describeNode":
        case "Overlay.highlightNode":
          return params.objectId === undefined || known(sessionId, params.objectId) ? null : "objeto ajeno";
        default:
          return null;
      }
    },
    observe(method, params, result, sessionId) {
      switch (method) {
        case "Page.createIsolatedWorld": {
          const id = result.executionContextId;
          if (!isId(id)) return;
          let set = worlds.get(sessionId);
          if (!set) worlds.set(sessionId, (set = new Set()));
          set.add(id);
          return;
        }
        case "DOM.resolveNode":
          return remember(sessionId, rec(result.object).objectId, groupOf(params));
        case "Runtime.evaluate":
        case "Runtime.callFunctionOn":
          return remember(sessionId, rec(result.result).objectId, groupOf(params));
        case "Runtime.getProperties": {
          // Las propiedades quedan en el mismo grupo que su objeto.
          const parent = typeof params.objectId === "string" ? objects.get(key(sessionId, params.objectId)) : undefined;
          if (parent === undefined || !Array.isArray(result.result)) return;
          for (const d of result.result.slice(0, 256)) remember(sessionId, rec(rec(d).value).objectId, parent);
          return;
        }
        case "Runtime.releaseObjectGroup": {
          const group = groupOf(params);
          const prefix = `${sessionId}\0`;
          for (const [k, g] of [...objects]) if (g === group && k.startsWith(prefix)) objects.delete(k);
          return;
        }
      }
    },
    event(method, params, sessionId) {
      switch (method) {
        case "Runtime.executionContextDestroyed":
          worlds.get(sessionId)?.delete(params.executionContextId as number);
          return;
        case "Runtime.executionContextCreated": {
          // Un id ya registrado que reaparece como mundo principal (otro proceso tras navegar) deja de valer.
          const ctx = rec(params.context);
          if (isId(ctx.id) && rec(ctx.auxData).isDefault === true) worlds.get(sessionId)?.delete(ctx.id);
          return;
        }
        case "Runtime.executionContextsCleared":
          return resetSession(sessionId);
        case "Page.frameNavigated":
          if (rec(params.frame).parentId === undefined) resetSession(sessionId);
          return;
        case "Target.detachedFromTarget":
          if (typeof params.sessionId === "string") resetSession(params.sessionId);
          return;
      }
    },
    reset(sessionId) {
      if (sessionId === undefined) {
        worlds.clear();
        objects.clear();
      } else resetSession(sessionId);
    },
    size: () => ({ worlds: [...worlds.values()].reduce((n, s) => n + s.size, 0), objects: objects.size }),
  };
}

// ── Validación de lo que sube ─────────────────────────────────────────────────────────────────────────────────

const SESSION_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const isBackendId = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0 && n <= 0x7fffffff;

/** Mensaje de texto del escritorio con forma comprobada, o `null` (se descarta). */
export function parseDesktopMessage(raw: unknown): DesktopToBridge | null {
  const m = rec(raw);
  switch (m.t) {
    case "res": {
      if (!isId(m.id) || m.id <= 0) return null;
      if (m.error !== undefined) {
        const text = typeof m.error === "string" ? m.error.slice(0, DESKTOP_BRIDGE_LIMITS.errorChars) : "error";
        return { t: "res", id: m.id, error: text || "error" };
      }
      if (m.result !== undefined && (typeof m.result !== "object" || m.result === null || Array.isArray(m.result))) return null;
      return { t: "res", id: m.id, result: m.result ?? {} };
    }
    case "evt": {
      if (typeof m.method !== "string" || !DESKTOP_EVENTS.includes(m.method)) return null;
      if (m.sessionId !== undefined && (typeof m.sessionId !== "string" || !SESSION_RE.test(m.sessionId) || m.sessionId === DESKTOP_MAIN_SESSION)) return null;
      return { t: "evt", method: m.method, params: rec(m.params), ...(m.sessionId !== undefined ? { sessionId: m.sessionId } : {}) };
    }
    case "view": {
      if (!CAPTURE_BROWSER_STATES.includes(m.state as CaptureBrowserState)) return null;
      if (m.url !== null && (typeof m.url !== "string" || m.url.length > DESKTOP_BRIDGE_LIMITS.urlChars)) return null;
      if (typeof m.canBack !== "boolean" || typeof m.canForward !== "boolean" || typeof m.devtools !== "boolean") return null;
      // Navegador integrado: opcionales (un escritorio anterior no los manda); presentes, con su forma exacta.
      if (m.loading !== undefined && typeof m.loading !== "boolean") return null;
      if (m.loadError !== undefined && m.loadError !== null && !CAPTURE_LOAD_ERRORS.includes(m.loadError as CaptureLoadError)) return null;
      if (m.requestId !== undefined && (!isId(m.requestId) || m.requestId < 0)) return null;
      const navigation = parseDesktopNavigation(m.navigation);
      if (m.navigation !== undefined && !navigation) return null;
      return {
        ...(navigation ? { navigation } : {}),
        ...(typeof m.requestId === "number" ? { requestId: m.requestId } : {}),
        t: "view",
        state: m.state as CaptureBrowserState,
        url: m.url as string | null,
        canBack: m.canBack,
        ...(m.nativePointer === true ? { nativePointer: true } : {}),
        canForward: m.canForward,
        devtools: m.devtools,
        loading: m.loading === true,
        loadError: (m.loadError as CaptureLoadError | null | undefined) ?? null,
      };
    }
    case "previewBounds": {
      const side = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 100_000;
      return side(m.width) && side(m.height) ? { t: "previewBounds", width: m.width, height: m.height } : null;
    }
    case "folder": {
      if (typeof m.ok !== "boolean") return null;
      const label = typeof m.label === "string" ? m.label : undefined;
      // Una línea, sin controles y con tope; lo que no cumple se omite (el resultado sigue valiendo).
      const ok = label !== undefined && label.length > 0 && label.length <= DESKTOP_BRIDGE_LIMITS.folderLabelChars && !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(label);
      return { t: "folder", ok: m.ok, ...(m.ok && ok ? { label } : {}) };
    }
    case "pointer": {
      const coord = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100_000;
      return (m.phase === "hover" || m.phase === "lock" || m.phase === "leave") && coord(m.x) && coord(m.y) ? { t: "pointer", phase: m.phase, x: Math.round(m.x), y: Math.round(m.y) } : null;
    }
    case "picked":
      return isBackendId(m.backendNodeId) ? { t: "picked", backendNodeId: m.backendNodeId } : null;
    case "pickEscape":
      return { t: "pickEscape" };
    case "canvasEscape":
      return { t: "canvasEscape" };
    case "cleared":
      return typeof m.ok === "boolean" ? { t: "cleared", ok: m.ok } : null;
    default:
      return null;
  }
}

// ── Conexión ──────────────────────────────────────────────────────────────────────────────────────────────────

export interface DesktopConnection {
  /** Cliente CDP sobre el puente (`DESKTOP_MAIN_SESSION` = el documento de la vista). Muere con la conexión. */
  readonly cdp: RawCdpClient;
  /** Orden de vista para el escritorio (la URL de `navigate` ya pasó por `decideLive` en el servidor). */
  view(cmd: BridgeViewCommand): void;
  /** Estado de la vista, carpeta abierta y elemento elegido (forma ya comprobada). */
  onNotice(fn: (n: DesktopNotice) => void): () => void;
  closed(): boolean;
  /** Cierra la conexión (idempotente). */
  close(): void;
}

interface Pending {
  method: string;
  params: CdpParams;
  session: string;
  limit: number;
  raw: boolean;
  abandoned: boolean;
  resolve: (v: CdpParams) => void;
  resolveBytes: (b: Uint8Array) => void;
  reject: (e: Error) => void;
}

interface ConnectionOptions {
  pingMs: number;
  log: (code: string) => void;
  onClosed: () => void;
}

function createConnection(ws: WebSocket, options: ConnectionOptions): DesktopConnection {
  const { log } = options;
  const guard = createWorldGuard();
  const pending = new Map<number, Pending>();
  const listeners = new Map<string, Set<CdpListener>>();
  const notices = new Set<(n: DesktopNotice) => void>();
  const sessionMax = new Map<string, number>();
  const stats: RawCdpStats = { raw: 0, rawFallback: 0 };
  let nextId = 1;
  let isClosed = false;
  let alive = true;

  const limitOf = (session: string) => sessionMax.get(session) ?? MAX_CDP_MESSAGE;
  const toDesktop = (session: string | undefined) => (session === undefined || session === "" || session === DESKTOP_MAIN_SESSION ? undefined : session);
  const fromDesktop = (session: string | undefined) => session ?? DESKTOP_MAIN_SESSION;

  const shut = (reason: CdpClosedError, code: number) => {
    if (isClosed) return;
    isClosed = true;
    clearInterval(pinger);
    for (const p of pending.values()) p.reject(reason);
    pending.clear();
    guard.reset();
    try {
      if (code === 0) ws.terminate();
      else ws.close(code);
    } catch {
      // Ya cerrado.
    }
    options.onClosed();
  };

  const settle = (p: Pending, msg: { result?: unknown; error?: string }) => {
    if (msg.error !== undefined) return p.reject(new CdpError(p.method, msg.error));
    if (p.raw) {
      // Respuesta de texto a una petición cruda: forma inesperada (el escritorio debía mandarla en binario).
      stats.rawFallback += 1;
      return p.reject(new CdpError(p.method, "respuesta cruda con una forma inesperada"));
    }
    const result = rec(msg.result);
    guard.observe(p.method, p.params, result, p.session);
    p.resolve(result);
  };

  const onBinary = (buf: Buffer) => {
    if (buf.length < 4) return log("puente:binario");
    const id = buf.readUInt32BE(0);
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    if (p.abandoned) return;
    if (!p.raw) {
      stats.rawFallback += 1;
      return p.reject(new CdpError(p.method, "respuesta binaria inesperada"));
    }
    const size = buf.length - 4;
    if (size > p.limit) return p.reject(new CdpClosedError("tooBig", "respuesta CDP demasiado grande"));
    // El `result` es siempre un objeto: empieza por `{` y acaba en `}`. Copia con `ArrayBuffer` propio (transferible).
    if (size < 2 || buf[4] !== 0x7b || buf[buf.length - 1] !== 0x7d) {
      stats.rawFallback += 1;
      return p.reject(new CdpError(p.method, "respuesta cruda con una forma inesperada"));
    }
    const out = new Uint8Array(size);
    out.set(buf.subarray(4));
    stats.raw += 1;
    p.resolveBytes(out);
  };

  const onText = (buf: Buffer) => {
    if (buf.length > DESKTOP_BRIDGE_LIMITS.textBytes) {
      log("puente:demasiadoGrande");
      return shut(new CdpClosedError("tooBig", "mensaje del escritorio demasiado grande"), 1009);
    }
    let raw: unknown;
    try {
      raw = JSON.parse(buf.toString("utf8"));
    } catch {
      return log("puente:json");
    }
    const msg = parseDesktopMessage(raw);
    if (!msg) return log("puente:mensaje");
    if (msg.t === "res") {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (p.abandoned) return;
      return settle(p, msg);
    }
    if (msg.t === "evt") {
      const session = fromDesktop(msg.sessionId);
      const params = rec(msg.params);
      guard.event(msg.method, params, session);
      const set = listeners.get(msg.method);
      if (!set) return;
      for (const fn of [...set]) {
        try {
          fn(params, session);
        } catch {
          log("puente:oyente");
        }
      }
      return;
    }
    for (const fn of [...notices]) {
      try {
        fn(msg);
      } catch {
        log("puente:oyente");
      }
    }
  };

  ws.on("message", (data: RawData, isBinary: boolean) => {
    if (isClosed) return;
    const buf = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (isBinary) onBinary(buf);
    else onText(buf);
  });
  ws.on("pong", () => {
    alive = true;
  });
  ws.on("close", () => shut(new CdpClosedError("closed", "el escritorio cerró el puente"), 1000));
  ws.on("error", () => {
    log("puente:error");
    shut(new CdpClosedError("closed", "el puente falló"), 0);
  });
  const pinger = setInterval(() => {
    // Ping sin respuesta: corte detectado.
    if (!alive) {
      log("puente:sinRespuesta");
      return shut(new CdpClosedError("closed", "el escritorio no responde"), 0);
    }
    alive = false;
    try {
      ws.ping();
    } catch {
      // El cierre llega por su evento.
    }
  }, options.pingMs);
  pinger.unref?.();

  const request = (method: string, params: CdpParams, sessionId: string | undefined, raw: boolean, entry: Pick<Pending, "resolve" | "resolveBytes" | "reject">): number | null => {
    const session = fromDesktop(toDesktop(sessionId));
    const refused = guard.check(method, params, session);
    if (refused !== null) {
      entry.reject(new CdpError(method, refused));
      return null;
    }
    const id = nextId++;
    const message: BridgeToDesktop = { t: "cmd", id, method, params };
    const target = toDesktop(sessionId);
    if (target !== undefined) message.sessionId = target;
    if (raw) message.raw = true;
    pending.set(id, { method, params, session, limit: limitOf(session), raw, abandoned: false, ...entry });
    ws.send(JSON.stringify(message), (err) => {
      if (!err) return;
      const p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      p.reject(new CdpClosedError("closed", "no se pudo escribir en el puente"));
    });
    return id;
  };
  const noop = () => {};

  const cdp: RawCdpClient = {
    send(method, params = {}, sessionId) {
      if (isClosed) return Promise.reject(new CdpClosedError("closed", "puente cerrado"));
      return new Promise<CdpParams>((resolve, reject) => void request(method, params, sessionId, false, { resolve, resolveBytes: noop, reject }));
    },
    sendRaw(method, params = {}, sessionId, opts = {}) {
      if (isClosed) return Promise.reject(new CdpClosedError("closed", "puente cerrado"));
      const { signal } = opts;
      if (signal?.aborted) return Promise.reject(signal.reason);
      return new Promise<Uint8Array>((resolve, reject) => {
        let id: number | null = null;
        const onAbort = () => {
          const p = id === null ? undefined : pending.get(id);
          if (!p || p.abandoned) return;
          // Se queda reservada hasta que llegue la respuesta (se descarta) o se cierre el puente.
          p.abandoned = true;
          reject(signal?.reason);
        };
        const done = () => signal?.removeEventListener("abort", onAbort);
        id = request(method, params, sessionId, true, {
          resolve: noop,
          resolveBytes: (b) => {
            done();
            resolve(b);
          },
          reject: (e) => {
            done();
            reject(e);
          },
        });
        if (id !== null) signal?.addEventListener("abort", onAbort, { once: true });
      });
    },
    setSessionMaxMessage(sessionId, limit) {
      if (typeof sessionId !== "string" || !sessionId) throw new TypeError("sesión CDP inválida");
      if (limit === null) sessionMax.delete(sessionId);
      else {
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_CDP_SESSION_MESSAGE) throw new RangeError("tope de mensaje CDP fuera de rango");
        sessionMax.set(sessionId, limit);
      }
    },
    rawStats: () => ({ ...stats }),
    on(event, listener) {
      let set = listeners.get(event);
      if (!set) listeners.set(event, (set = new Set()));
      set.add(listener);
      return () => set.delete(listener);
    },
    close: () => shut(new CdpClosedError("closed", "puente cerrado"), 1000),
    closed: () => isClosed,
  };

  return {
    cdp,
    view(cmd) {
      if (isClosed) return;
      try {
        ws.send(JSON.stringify(cmd));
      } catch {
        log("puente:vista");
      }
    },
    onNotice(fn) {
      notices.add(fn);
      return () => notices.delete(fn);
    },
    closed: () => isClosed,
    close: () => cdp.close(),
  };
}

// ── Puente (rutas, token y una conexión) ──────────────────────────────────────────────────────────────────────

export interface DesktopBridgeOptions {
  /** Host de Jav (`access.isAllowedHost`). */
  isAllowedHost: (host: string | undefined) => boolean;
  /** Solo códigos fijos. */
  log?: (code: string) => void;
  /** Por defecto `DESKTOP_BRIDGE_LIMITS.pingMs` (las pruebas lo bajan). */
  pingMs?: number;
  /** Por defecto `DESKTOP_BRIDGE_LIMITS.tokenTtlMs` (las pruebas lo bajan). */
  tokenTtlMs?: number;
}

export interface DesktopBridge {
  /** Token nuevo recibido por IPC (sustituye al anterior sin usar). Nunca se guarda en el entorno. */
  setToken(token: string): void;
  /** `upgrade` de `GET /desktop-capture`. */
  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void;
  connection(): DesktopConnection | null;
  connected(): boolean;
  /** Conexión nueva o perdida (`null`). */
  onConnection(fn: (c: DesktopConnection | null) => void): () => void;
  dispose(): void;
}

/** Rechazo de un `upgrade` sin cuerpo (ni texto que pueda servir de oráculo). */
function refuse(socket: Duplex, code: 401 | 403 | 409 | 421 | 503): void {
  socket.on("error", () => {});
  socket.once("finish", () => socket.destroy());
  socket.end(`HTTP/1.1 ${code} ${STATUS_CODES[code]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

const tokenEquals = (presented: string, expected: string): boolean => {
  const a = Buffer.from(presented, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
};

export function createDesktopBridge(options: DesktopBridgeOptions): DesktopBridge {
  const log = (code: string) => {
    try {
      options.log?.(code);
    } catch {
      // El registro nunca para el puente.
    }
  };
  const wss = new WebSocketServer({ noServer: true, path: DESKTOP_CAPTURE_PATH, maxPayload: DESKTOP_BRIDGE_LIMITS.maxPayload, perMessageDeflate: false, clientTracking: false });
  wss.on("error", () => log("puente:servidor"));
  let token: string | null = null;
  let tokenTimer: ReturnType<typeof setTimeout> | null = null;
  /** Olvida el token vigente (gastado, caducado, sustituido o al cerrar). */
  const dropToken = () => {
    token = null;
    if (tokenTimer !== null) clearTimeout(tokenTimer);
    tokenTimer = null;
  };
  let current: DesktopConnection | null = null;
  /** Entre el token aceptado y la conexión abierta: otro intento recibe 409. */
  let connecting = false;
  let disposed = false;
  const watchers = new Set<(c: DesktopConnection | null) => void>();
  const announce = (c: DesktopConnection | null) => {
    for (const fn of [...watchers]) {
      try {
        fn(c);
      } catch {
        log("puente:oyente");
      }
    }
  };

  return {
    setToken(next) {
      if (disposed || !isCaptureToken(next)) return;
      dropToken();
      token = next;
      // Sin conexión en ese plazo, caduca: un token olvidado no queda válido para siempre.
      tokenTimer = setTimeout(() => {
        tokenTimer = null;
        if (token !== next) return;
        token = null;
        log("puente:tokenCaducado");
      }, options.tokenTtlMs ?? DESKTOP_BRIDGE_LIMITS.tokenTtlMs);
      tokenTimer.unref?.();
    },
    handleUpgrade(req, socket, head) {
      if (disposed) return refuse(socket, 503);
      if (!options.isAllowedHost(req.headers.host)) return refuse(socket, 421);
      // Todo navegador manda `Origin` en un WebSocket: con él, nadie que no sea el proceso principal.
      if (req.headers.origin !== undefined) return refuse(socket, 403);
      const presented = req.headers[DESKTOP_CAPTURE_TOKEN_HEADER];
      const expected = token;
      if (expected === null || typeof presented !== "string" || !tokenEquals(presented, expected)) {
        log("puente:token");
        return refuse(socket, 401);
      }
      // Se gasta al usarse: una conexión por token, también si la conexión no llega a abrirse.
      dropToken();
      if (connecting || (current !== null && !current.closed())) return refuse(socket, 409);
      connecting = true;
      try {
        wss.handleUpgrade(req, socket, head, (ws) => {
          connecting = false;
          if (disposed) return ws.terminate();
          const conn: DesktopConnection = createConnection(ws, {
            pingMs: options.pingMs ?? DESKTOP_BRIDGE_LIMITS.pingMs,
            log,
            onClosed: () => {
              if (current !== conn) return;
              current = null;
              announce(null);
            },
          });
          current = conn;
          announce(conn);
        });
      } finally {
        // Un `upgrade` rechazado por `ws` (método, clave, versión) no llama al callback.
        if (current === null || current.closed()) connecting = false;
      }
    },
    connection: () => (current !== null && !current.closed() ? current : null),
    connected: () => current !== null && !current.closed(),
    onConnection(fn) {
      watchers.add(fn);
      return () => watchers.delete(fn);
    },
    dispose() {
      disposed = true;
      dropToken();
      current?.close();
      current = null;
      watchers.clear();
    },
  };
}

// ── Enrutado de `upgrade` (cambio no aditivo declarado de F4-T4) ────────────────────────────────────────────

/**
 * Un solo oyente de `upgrade` para el servidor HTTP: `/desktop-capture` al puente (si existe) y **todo lo demás** al
 * `WebSocketServer` del editor, que se crea con `{noServer: true, path: "/ws", maxPayload}`. Así `/ws` responde
 * exactamente como con `{server, path: "/ws"}`: el propio `ws` rechaza con el mismo 400 las rutas desconocidas (y
 * con sus mismos códigos los `upgrade` mal formados), conserva `maxPayload` y emite `connection` con la `req`
 * original, donde `main.ts` sigue comprobando Host y Origin.
 */
export function routeUpgrades(server: Pick<Server, "on">, routes: { editor: WebSocketServer; desktop?: Pick<DesktopBridge, "handleUpgrade"> | null }): void {
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = req.url ?? "";
    const q = url.indexOf("?");
    const pathname = q === -1 ? url : url.slice(0, q);
    if (routes.desktop && pathname === DESKTOP_CAPTURE_PATH) return routes.desktop.handleUpgrade(req, socket, head);
    routes.editor.handleUpgrade(req, socket, head, (ws) => routes.editor.emit("connection", ws, req));
  });
}
