// Cliente del puente de captura en el proceso principal de Electron (spec 066 · D13, C9; F4-T5).
//
// El servidor ejecuta el extractor v2 de siempre y manda por `GET /desktop-capture` (`server/web/desktopBridge.ts`)
// órdenes CDP y de vista; aquí se ejecutan sobre la vista integrada (`captureView.ts`). Reglas:
//   - Token por intento de conexión: 32 bytes aleatorios en base64url, entregados al servidor hijo por el canal IPC de
//     `spawn` (`{type: "jav:captureToken", token}`), nunca por el entorno; se conecta al instante con la cabecera
//     `x-jav-capture-token`. Tras un corte, otro intento con un token **nuevo** (nunca el anterior). Sin canal IPC
//     (servidor reutilizado o que no lanzó esta app) no hay token ni puente.
//   - Nada se ejecuta antes de que la conexión esté abierta (autenticada por el servidor).
//   - Lista blanca de métodos y regla del mundo aislado **también aquí** (`createWorldGuard`, la misma que aplica el
//     servidor): un servidor comprometido o con un fallo no puede evaluar en el mundo principal de la página ni pedir
//     métodos fuera de la lista. Solo suben los eventos de la lista blanca.
//   - `raw: true` → respuesta binaria `[id u32 BE][JSON del result]` (≤ 32 MiB): el `JSON.stringify` lo hace este
//     proceso, nunca el hilo principal del servidor (D6).
//   - `bounds` se aplica como mucho una vez por fotograma (el último gana).
//   - Errores hacia el servidor con textos fijos: nunca el mensaje de CDP (puede llevar texto de la página).
//   - Al perder el puente se cierra la vista (D13).
//
// Sin `electron` en tiempo de ejecución: la vista, el diálogo de carpeta, el borrado de la partición, el IPC y el
// socket llegan inyectados (`tests/desktop/captureBridge.test.ts` los sustituye por falsos).
import { randomBytes } from "node:crypto";
import { basename } from "node:path";
import { WebSocket } from "ws";
import { CAPTURE_BROWSER_STATES, CAPTURE_LOAD_ERRORS, type CaptureBrowserState, type CaptureLoadError, DESKTOP_CAPTURE_LIMITS } from "../src/core/editorProtocol.ts";
import { isWebDevice } from "../src/core/web/devices.ts";
import { MAX_CDP_SESSION_MESSAGE } from "../src/server/web/cdp.ts";
import {
  DESKTOP_BRIDGE_LIMITS,
  DESKTOP_CAPTURE_PATH,
  DESKTOP_CAPTURE_TOKEN_HEADER,
  DESKTOP_EVENTS,
  DESKTOP_MAIN_SESSION,
  type ViewOp,
  createWorldGuard,
} from "../src/server/web/desktopBridge.ts";
import type { CaptureViewState } from "./captureView.ts";
import type { ViewRect } from "./captureViewPolicy.ts";

const MiB = 1024 * 1024;

export const CAPTURE_BRIDGE_LIMITS = Object.freeze({
  /** Respuesta cruda (binaria) como mucho: el tope de una sesión CDP del snapshot. */
  rawBytes: MAX_CDP_SESSION_MESSAGE,
  /** Mensaje de texto hacia el servidor: más grande lo cerraría (no se puede atribuir). */
  textBytes: DESKTOP_BRIDGE_LIMITS.textBytes,
  /** Lo que acepta este cliente del servidor (órdenes con el ayudante como mucho). */
  incomingBytes: 4 * MiB,
  /** Un fotograma: `bounds` como mucho una vez en este intervalo. */
  frameMs: 16,
  /** Reintentos de conexión: espera inicial y máxima. */
  retryMinMs: 250,
  retryMaxMs: 5000,
  /** Apretón de manos del WebSocket. */
  handshakeMs: 5000,
  /** `method` de una orden. */
  methodChars: 128,
});

/** Esquema de la carpeta local con sus privilegios exactos (D13): sin CORS, CSP relajada, `fetch` ni service workers. */
export const CAPTURE_SCHEMES = Object.freeze([
  Object.freeze({ scheme: "jav-local", privileges: Object.freeze({ standard: true, secure: true }) }),
]);

/** Para `protocol.registerSchemesAsPrivileged` (copia mutable: Electron no recibe objetos congelados). */
export function captureSchemes(): { scheme: string; privileges: { standard: boolean; secure: boolean } }[] {
  return CAPTURE_SCHEMES.map((s) => ({ scheme: s.scheme, privileges: { ...s.privileges } }));
}

/** Nombre de la variable que **nunca** debe llevar el entorno del servidor hijo (el token va por IPC). */
export const CAPTURE_TOKEN_ENV = "JAV_CAPTURE_TOKEN";

/**
 * Entorno del servidor hijo: el del escritorio más `extra`, sin ninguna variable de token de captura (aunque alguien
 * la pusiera en el entorno del escritorio). `ps eww` y `/proc/<pid>/environ` enseñan el entorno inicial a cualquier
 * proceso del usuario: el token va por IPC.
 */
export function childServerEnv(base: Record<string, string | undefined>, extra: Record<string, string>): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...base, ...extra };
  for (const key of Object.keys(env)) if (/CAPTURE_TOKEN/i.test(key)) delete env[key];
  return env;
}

/** Token nuevo: 32 bytes aleatorios en base64url sin relleno (43 caracteres). */
export const newCaptureToken = (): string => randomBytes(32).toString("base64url");

/** Mensaje IPC con el token (forma exacta de `server/desktopIpc.ts · captureTokenMessage`). */
export const captureTokenIpc = (token: string) => ({ type: "jav:captureToken" as const, token });

/** Nombre de la carpeta para la barra: una línea, sin controles y con tope (`…`). */
export function folderLabel(root: string): string {
  const name = basename(root).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "").trim() || "carpeta";
  const max = DESKTOP_CAPTURE_LIMITS.folderLabelChars;
  const chars = [...name];
  return chars.length <= max ? name : `${chars.slice(0, max - 1).join("")}…`;
}

// ── Socket ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface BridgeSocketHandlers {
  open(): void;
  message(data: Buffer, isBinary: boolean): void;
  close(): void;
}

export interface BridgeSocket {
  send(data: string | Uint8Array): void;
  close(): void;
}

export type BridgeConnect = (url: string, headers: Record<string, string>, handlers: BridgeSocketHandlers) => BridgeSocket;

/** Conexión real con `ws`: sin `Origin` (el servidor rechaza con 403 a quien la manda), sin compresión y con topes. */
export const wsConnect: BridgeConnect = (url, headers, handlers) => {
  const ws = new WebSocket(url, {
    headers,
    perMessageDeflate: false,
    maxPayload: CAPTURE_BRIDGE_LIMITS.incomingBytes,
    handshakeTimeout: CAPTURE_BRIDGE_LIMITS.handshakeMs,
    followRedirects: false,
  });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    handlers.close();
  };
  ws.on("open", () => handlers.open());
  ws.on("message", (data, isBinary) => {
    const buf = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data);
    handlers.message(buf, isBinary);
  });
  ws.on("close", close);
  ws.on("error", () => {
    close();
    ws.terminate();
  });
  ws.on("unexpected-response", (_req, res) => {
    res.resume();
    close();
    ws.terminate();
  });
  return {
    send(data) {
      if (ws.readyState === WebSocket.OPEN) ws.send(data);
    },
    close() {
      try {
        ws.close(1000);
      } catch {
        ws.terminate();
      }
    },
  };
};

// ── Vista ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Lo que el puente usa de `CaptureView` (`captureView.ts`). */
export interface BridgeView {
  state(): CaptureViewState;
  navigate(url: string): boolean;
  back(): void;
  forward(): void;
  reload(): void;
  stop?(): void;
  setRect(rect: ViewRect): void;
  previewSize?(): { width: number; height: number } | null;
  openFolder(root: string): Promise<unknown>;
  send(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<unknown>;
  onCdpEvent(listener: (method: string, params: unknown, sessionId?: string) => void): () => void;
  /** «Elegir elemento» en curso: Esc en la página la cancela (`onEscape` de `createView`). */
  setEscapeTrap(on: boolean, pointer?: boolean): void;
  close(): void;
}

export interface CaptureBridgeDeps {
  /** `ws://127.0.0.1:{puerto}/desktop-capture` del servidor que lanzó esta app, o `null` (sin servidor propio). */
  url(): string | null;
  /** Entrega el token al servidor hijo por IPC. `false` si el canal no está abierto (entonces no se conecta). */
  sendToken(token: string): boolean;
  connect: BridgeConnect;
  /** Crea la vista en la ventana del editor (lanza si no hay ventana). */
  createView(options: { remember: boolean; onState(state: CaptureViewState): void; onEscape(): void; onPointer(phase: "hover" | "lock" | "leave", x: number, y: number): void }): BridgeView;
  /** «Recordar sesiones» (D10) leído de los ajustes de captura. */
  remember(): Promise<boolean>;
  /** Diálogo nativo + `checkFolder`: ruta real de la carpeta aceptada, o `null` (cancelada o rechazada con aviso). */
  chooseFolder(): Promise<string | null>;
  /** «Cerrar sesión y borrar datos» (D10): vacía la partición persistente de la vista. Lanza si algo falla. */
  clearData(): Promise<void>;
  /** Solo códigos fijos. */
  log?(code: string): void;
  /** Inyectables en pruebas. */
  newToken?(): string;
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(timer: unknown): void;
  now?(): number;
}

export interface CaptureBridge {
  /** Primer intento de conexión (idempotente). */
  start(): void;
  /** Cierra la conexión y la vista y no vuelve a intentarlo. */
  stop(): void;
  /** La ventana del editor se cierra: se cierra la vista (el puente sigue). */
  closeView(): void;
  connected(): boolean;
}

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const SESSION_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const METHOD_RE = /^[A-Za-z]{1,40}\.[A-Za-z]{1,80}$/;
const VIEW_OPS: readonly string[] = Object.freeze(["open", "close", "back", "forward", "reload", "stop", "pick", "pickLocked", "pickCancel", "openFolder", "clearData"] satisfies ViewOp[]);
const isUint32Id = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= 0xffffffff;
const isCoord = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= DESKTOP_CAPTURE_LIMITS.viewRectMax;

/** Texto fijo de un error de comando (nunca el de CDP). */
const ERR = Object.freeze({
  refused: (why: string) => why,
  noView: "vista cerrada",
  failed: "comando CDP fallido",
  tooBig: "respuesta demasiado grande",
});

const CLOSED_STATE: CaptureViewState = Object.freeze({ state: "closed", url: null, canBack: false, canForward: false, devtools: false, loading: false, loadError: null });

export function createCaptureBridge(deps: CaptureBridgeDeps): CaptureBridge {
  const log = (code: string) => {
    try {
      deps.log?.(code);
    } catch {
      // El registro nunca para el puente.
    }
  };
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => {
    const t = setTimeout(fn, ms);
    t.unref?.();
    return t;
  });
  const clearTimer = deps.clearTimer ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>));
  const now = deps.now ?? (() => performance.now());
  const makeToken = deps.newToken ?? newCaptureToken;

  const guard = createWorldGuard();
  let started = false;
  let stopped = false;
  let socket: BridgeSocket | null = null;
  /** Conexión abierta por el servidor (token aceptado): solo entonces se ejecuta algo. */
  let authed = false;
  let retries = 0;
  let retryTimer: unknown = null;

  let view: BridgeView | null = null;
  let offEvents: (() => void) | null = null;
  /** Apertura en curso (lee los ajustes antes de crear la vista); un `close` la anula. */
  let opening: symbol | null = null;
  let picking = false;
  let lockInput = false;
  let nativePicking = false;
  let escapePendingUntil = 0;
  let lastDevtools = false;

  // ── Envío ──
  const sendText = (body: unknown): boolean => {
    if (!socket || !authed) return false;
    let text: string;
    try {
      text = JSON.stringify(body);
    } catch {
      log("puente:serializar");
      return false;
    }
    if (Buffer.byteLength(text, "utf8") > CAPTURE_BRIDGE_LIMITS.textBytes) return false;
    try {
      socket.send(text);
      return true;
    } catch {
      log("puente:enviar");
      return false;
    }
  };
  const sendError = (id: number, error: string) => void sendText({ t: "res", id, error });

  let requestId = 0;
  const sendState = (s: CaptureViewState) => {
    const state: CaptureBrowserState = CAPTURE_BROWSER_STATES.includes(s.state) ? s.state : "crashed";
    // Una URL que el servidor rechazaría por larga se manda como ninguna (sin descartar el resto del estado).
    const url = typeof s.url === "string" && s.url.length <= DESKTOP_BRIDGE_LIMITS.urlChars ? s.url : null;
    const loadError = CAPTURE_LOAD_ERRORS.includes(s.loadError as CaptureLoadError) ? s.loadError : null;
    sendText({ t: "view", state, url, nativePointer: true, ...(s.navigation ? { navigation: s.navigation, requestId } : {}), canBack: s.canBack === true, canForward: s.canForward === true, devtools: s.devtools === true, loading: s.loading === true, loadError });
  };

  /** «Elegir elemento» en curso: también pone o quita la trampa de Esc de la vista. */
  const setPicking = (on: boolean, pointer = false) => {
    picking = on;
    lockInput = false;
    nativePicking = on && pointer;
    escapePendingUntil = 0;
    try {
      view?.setEscapeTrap(on, pointer);
    } catch {
      log("puente:esc");
    }
  };

  const onViewState = (s: CaptureViewState) => {
    // DevTools sueltan el depurador; al volver a adjuntarlo los mundos y objetos de antes ya no valen.
    if (s.devtools !== lastDevtools || s.state !== "open") guard.reset();
    lastDevtools = s.devtools;
    if (s.state !== "open") setPicking(false);
    sendState(s);
  };

  // ── Vista ──
  const dropView = () => {
    opening = null;
    picking = false;
    lastDevtools = false;
    guard.reset();
    offEvents?.();
    offEvents = null;
    const v = view;
    view = null;
    if (rectTimer !== null) clearTimer(rectTimer);
    rectTimer = null;
    rectPending = null;
    if (v) {
      try {
        v.close();
      } catch {
        log("puente:cerrarVista");
      }
    }
    return v !== null;
  };

  const onCdpEvent = (method: string, params: unknown, sessionId?: string) => {
    const session = typeof sessionId === "string" && sessionId ? sessionId : undefined;
    const p = rec(params);
    guard.event(method, p, session ?? DESKTOP_MAIN_SESSION);
    if (picking && !nativePicking && method === "Overlay.inspectNodeRequested" && session === undefined) {
      const id = p.backendNodeId;
      if (typeof id === "number" && Number.isSafeInteger(id) && id > 0 && id <= 0x7fffffff) {
        setPicking(false);
        sendText({ t: "picked", backendNodeId: id });
      }
    }
    if (!DESKTOP_EVENTS.includes(method)) return;
    if (session !== undefined && (!SESSION_RE.test(session) || session === DESKTOP_MAIN_SESSION)) return;
    // Un evento enorme (cabeceras de una respuesta hostil) se descarta: mandarlo cerraría el puente.
    if (!sendText({ t: "evt", method, params: method === "Network.loadingFailed" ? { requestId: p.requestId } : p, ...(session !== undefined ? { sessionId: session } : {}) })) log("puente:eventoDescartado");
  };

  async function openView(rememberAtOpen?: boolean): Promise<void> {
    if (view) {
      const s = view.state();
      if (s.state !== "closed" && s.state !== "crashed") return sendState(s);
      // La vista se cerró o cayó por su cuenta (proceso de la página, `webContents` destruido): se crea otra.
      dropView();
    }
    if (opening) return;
    const token = Symbol("open");
    opening = token;
    let remember = true;
    try {
      // La orden del servidor fija el perfil de esta apertura. Solo un puente antiguo necesita leer el archivo.
      remember = rememberAtOpen ?? ((await deps.remember()) !== false);
    } catch {
      // Ajustes ilegibles: el valor por defecto de D10.
      log("puente:ajustes");
    }
    if (opening !== token || stopped || !authed) return;
    opening = null;
    try {
      const v = deps.createView({
        remember,
        onState: (s) => {
          if (view === null || view === v) onViewState(s);
        },
        // Esc en la página durante «Elegir elemento»: el servidor cancela la elección (la barra vuelve a su estado).
        onPointer: (phase, x, y) => {
          if (view === v && picking && !lockInput && now() >= escapePendingUntil) sendText({ t: "pointer", phase, x, y });
        },
        onEscape: () => {
          if (view !== v) return;
          // Sin «Elegir elemento», solo llega en un frame web vivo del lienzo (la vista ya devolvió el foco al editor).
          if (!picking) return void sendText({ t: "canvasEscape" });
          if (now() < escapePendingUntil) return;
          if (nativePicking) escapePendingUntil = now() + 300;
          else setPicking(false);
          sendText({ t: "pickEscape" });
        },
      });
      view = v;
      offEvents = v.onCdpEvent(onCdpEvent);
      onViewState(v.state());
    } catch {
      log("puente:crearVista");
      sendState({ ...CLOSED_STATE, state: "crashed" });
    }
  }

  function closeView(): void {
    if (!dropView()) sendState(CLOSED_STATE);
  }

  // ── `bounds`: como mucho uno por fotograma ──
  let rectPending: ViewRect | null = null;
  let rectTimer: unknown = null;
  let rectLast = -Infinity;
  const flushRect = () => {
    rectTimer = null;
    const r = rectPending;
    rectPending = null;
    if (!r || !view) return;
    rectLast = now();
    try {
      view.setRect(r);
      const size = view.previewSize?.();
      if (size) sendText({ t: "previewBounds", ...size });
    } catch {
      log("puente:bounds");
    }
  };
  const queueRect = (r: ViewRect) => {
    rectPending = r;
    if (rectTimer !== null) return;
    const wait = rectLast + CAPTURE_BRIDGE_LIMITS.frameMs - now();
    if (wait <= 0) return flushRect();
    rectTimer = setTimer(flushRect, wait);
  };

  // ── Órdenes CDP ──
  async function runCommand(m: Record<string, unknown>): Promise<void> {
    const id = m.id;
    if (!isUint32Id(id)) return log("puente:orden");
    const method = m.method;
    if (typeof method !== "string" || method.length > CAPTURE_BRIDGE_LIMITS.methodChars || !METHOD_RE.test(method)) return sendError(id, "método no permitido");
    if (m.params !== undefined && (typeof m.params !== "object" || m.params === null || Array.isArray(m.params))) return sendError(id, "parámetros inválidos");
    const params = (m.params ?? {}) as Record<string, unknown>;
    if (m.sessionId !== undefined && (typeof m.sessionId !== "string" || !SESSION_RE.test(m.sessionId) || m.sessionId === DESKTOP_MAIN_SESSION)) return sendError(id, "sesión inválida");
    const sessionId = m.sessionId as string | undefined;
    const raw = m.raw === true;
    const key = sessionId ?? DESKTOP_MAIN_SESSION;
    // La misma regla que el servidor, aplicada otra vez aquí: lo que no pasa nunca llega al depurador.
    const refused = guard.check(method, params, key);
    if (refused !== null) {
      log("puente:rechazada");
      return sendError(id, ERR.refused(refused));
    }
    const v = view;
    if (!v) return sendError(id, ERR.noView);
    let result: Record<string, unknown>;
    try {
      result = rec(await v.send(method, params, sessionId));
    } catch {
      return sendError(id, ERR.failed);
    }
    if (view !== v) return sendError(id, ERR.noView);
    guard.observe(method, params, result, key);
    if (!raw) {
      if (!sendText({ t: "res", id, result })) sendError(id, ERR.tooBig);
      return;
    }
    let json: Buffer;
    try {
      json = Buffer.from(JSON.stringify(result), "utf8");
    } catch {
      return sendError(id, ERR.failed);
    }
    if (json.length > CAPTURE_BRIDGE_LIMITS.rawBytes) return sendError(id, ERR.tooBig);
    const frame = Buffer.allocUnsafe(4 + json.length);
    frame.writeUInt32BE(id, 0);
    json.copy(frame, 4);
    if (!socket || !authed) return;
    try {
      socket.send(frame);
    } catch {
      log("puente:enviar");
    }
  }

  // ── Órdenes de vista ──
  async function runView(m: Record<string, unknown>): Promise<void> {
    const op = m.op;
    if (["open", "navigate", "reload", "back", "forward", "stop"].includes(String(op)) && m.requestId !== undefined) {
      if (typeof m.requestId !== "number" || !Number.isSafeInteger(m.requestId) || m.requestId < 0 || (op !== "open" && m.requestId < requestId)) return;
      requestId = m.requestId;
    }
    switch (op) {
      case "navigate": {
        if (typeof m.url !== "string" || m.url.length > DESKTOP_BRIDGE_LIMITS.urlChars) return log("puente:vista");
        if (!view?.navigate(m.url)) log("puente:navegar");
        return;
      }
      case "bounds": {
        const r = rec(m.rect);
        if (!isCoord(r.x) || !isCoord(r.y) || !isCoord(r.w) || !isCoord(r.h)) return log("puente:vista");
        const parked = m.parked === true && r.w === 0 && r.h === 0;
        return queueRect({ x: r.x, y: r.y, w: r.w, h: r.h, ...(parked && { parked: true }), ...(m.canvas === true && { canvas: true }) });
      }
      case "device":
        // La emulación la aplica el servidor por CDP (`Emulation.setDeviceMetricsOverride`); aquí solo se valida.
        if (!isWebDevice(m.device)) log("puente:vista");
        return;
    }
    if (typeof op !== "string" || !VIEW_OPS.includes(op)) return log("puente:vista");
    switch (op as ViewOp) {
      case "open":
        return openView(typeof m.remember === "boolean" ? m.remember : undefined);
      case "close":
        return closeView();
      case "back":
        return view?.back();
      case "forward":
        return view?.forward();
      case "stop":
        return view?.stop?.();
      case "reload":
        return view?.reload();
      case "pick":
        setPicking(view !== null, m.nativePointer === true);
        return;
      case "pickLocked":
        setPicking(view !== null, true);
        lockInput = true;
        return;
      case "pickCancel":
        setPicking(false);
        return;
      case "openFolder": {
        const v = view;
        let label: string | null = null;
        try {
          const root = v ? await deps.chooseFolder() : null;
          if (root !== null && v && view === v) {
            await v.openFolder(root);
            label = folderLabel(root);
          }
        } catch {
          log("puente:carpeta");
        }
        sendText(label !== null ? { t: "folder", ok: true, label } : { t: "folder", ok: false });
        return;
      }
      case "clearData": {
        // Primero se cierra la vista (la partición no se vacía con una página escribiendo en ella).
        closeView();
        let ok = true;
        try {
          await deps.clearData();
        } catch {
          ok = false;
          log("puente:borrar");
        }
        sendText({ t: "cleared", ok });
        return;
      }
    }
  }

  const onMessage = (mine: BridgeSocket, data: Buffer, isBinary: boolean) => {
    // Ninguna orden antes de que el servidor acepte el token (ni de un socket que ya no es el vigente).
    if (socket !== mine || !authed) return;
    if (isBinary) return log("puente:binario");
    let m: Record<string, unknown>;
    try {
      m = rec(JSON.parse(data.toString("utf8")));
    } catch {
      return log("puente:json");
    }
    const run = m.t === "cmd" ? runCommand(m) : m.t === "view" ? runView(m) : null;
    if (!run) return log("puente:mensaje");
    run.catch(() => log("puente:orden"));
  };

  // ── Conexión ──
  const scheduleRetry = () => {
    if (stopped || retryTimer !== null) return;
    const wait = Math.min(CAPTURE_BRIDGE_LIMITS.retryMaxMs, CAPTURE_BRIDGE_LIMITS.retryMinMs * 2 ** Math.min(retries, 10));
    retries += 1;
    retryTimer = setTimer(() => {
      retryTimer = null;
      connect();
    }, wait);
  };

  const onLost = (mine: BridgeSocket) => {
    if (socket !== mine) return;
    socket = null;
    authed = false;
    // D13: sin puente no hay quien controle la vista.
    dropView();
    scheduleRetry();
  };

  function connect(): void {
    if (stopped || socket) return;
    const url = deps.url();
    if (url === null) return; // Servidor ajeno o sin IPC: no hay puente.
    // Un token nuevo por intento, entregado antes de conectar; nunca se reutiliza.
    const token = makeToken();
    let delivered = false;
    try {
      delivered = deps.sendToken(token);
    } catch {
      // Canal IPC cerrándose: cuenta como no entregado.
    }
    if (!delivered) return scheduleRetry();
    let mine: BridgeSocket | null = null;
    /** El socket falso o real puede avisar del cierre antes de devolverse. */
    let lostEarly = false;
    const handlers: BridgeSocketHandlers = {
      open: () => {
        if (!mine || socket !== mine) return;
        authed = true;
        retries = 0;
        log("puente:conectado");
        // Estado inicial: el servidor sabe si hay vista.
        if (view) sendState(view.state());
      },
      message: (data, isBinary) => {
        if (mine) onMessage(mine, data, isBinary);
      },
      close: () => {
        if (mine) onLost(mine);
        else lostEarly = true;
      },
    };
    try {
      mine = deps.connect(url, { [DESKTOP_CAPTURE_TOKEN_HEADER]: token }, handlers);
    } catch {
      log("puente:conectar");
      return scheduleRetry();
    }
    socket = mine;
    if (lostEarly) onLost(mine);
  }

  return {
    start() {
      if (started || stopped) return;
      started = true;
      connect();
    },
    stop() {
      if (stopped) return;
      stopped = true;
      if (retryTimer !== null) clearTimer(retryTimer);
      retryTimer = null;
      dropView();
      const s = socket;
      socket = null;
      authed = false;
      try {
        s?.close();
      } catch {
        // Ya cerrado.
      }
    },
    closeView,
    connected: () => socket !== null && authed,
  };
}

/** URL del puente en el servidor local. */
export const bridgeUrl = (port: number): string => `ws://127.0.0.1:${port}${DESKTOP_CAPTURE_PATH}`;
