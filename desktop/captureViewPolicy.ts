// Partes puras de la vista de captura integrada (spec 066 · D13, C9; F4-T3). Sin `electron` en tiempo de ejecución:
// se prueban con `node --test`. `captureView.ts` las aplica sobre el `WebContentsView` real.
//
// Lo que se decide aquí es una **comprobación previa**: la red la decide siempre `captureNet.ts` (único oyente de la
// sesión). La previa sirve para no llamar a `loadURL` (que sustituye la página actual por una de error) con algo que
// nunca va a pasar, y para cortar en `will-navigate`/`will-redirect` lo que no es red: otros esquemas, el origen del
// editor, `file:`. Es permisiva con lo que no sabe sin DNS (un nombre): eso lo decide `captureNet` con su DNS.
import { randomBytes } from "node:crypto";
import type { CaptureBlockKind, CaptureLoadError } from "../src/core/editorProtocol.ts";
import { decideLive, type LiveContext } from "../src/core/web/livePolicy.ts";
import type { AddressClass } from "../src/core/web/urlPolicy.ts";
import { CAPTURE_NET_LIMITS, documentClass, JAV_LOCAL_SCHEME, stripHash } from "./captureNet.ts";

/** Partición persistente (D10 «Recordar sesiones»); sin recordar, una en memoria y nueva por apertura. */
export const CAPTURE_PARTITION = "persist:jav-capture";
export const CAPTURE_TEMP_PREFIX = "jav-capture-";
/** Protocolo de CDP del depurador de Electron. */
export const CAPTURE_CDP_VERSION = "1.3";
/** URL de la vista recién abierta. */
export const CAPTURE_BLANK = "about:blank";
/** Tope de la URL que sube en el estado (`DESKTOP_BRIDGE_LIMITS.urlChars` del servidor); más larga → `null`. */
export const CAPTURE_STATE_URL_CHARS = 8192;

/** Nombre de la partición: `persist:` solo con «Recordar sesiones»; si no, en memoria (sin prefijo) y aleatoria. */
export function capturePartition(remember: boolean, random: () => string = () => randomBytes(16).toString("hex")): string {
  return remember ? CAPTURE_PARTITION : `${CAPTURE_TEMP_PREFIX}${random()}`;
}

/**
 * `webPreferences` exactas de la vista (sin `preload`, sin Node, en sandbox y aislada). La sesión se añade aparte
 * (`session`): aquí solo lo fijo, que es lo que se prueba.
 */
export function capturePreferences() {
  return Object.freeze({
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    nodeIntegrationInWorker: false,
    webviewTag: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    experimentalFeatures: false,
    spellcheck: false,
    navigateOnDragDrop: false,
    safeDialogs: true,
  } as const);
}

// ── Geometría ───────────────────────────────────────────────────────────────────────────────────────────────

/** Rectángulo que publica el editor (px CSS de su página). `w = h = 0` → vista oculta. */
export interface ViewRect {
  /** La X conserva la pestaña sin sonido. Un menú superpuesto solo la oculta. */
  parked?: boolean;
  /** La pinta un frame web vivo del lienzo: Esc en la página sale de ese modo (y no llega a la página). */
  canvas?: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface ViewBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Límites de la vista dentro del área de contenido de la ventana (coordenadas del contenido, en DIP). Recorta a la
 * ventana, nunca negativo, enteros; `zoom` = factor de zoom del editor (px CSS → DIP). Vacío, no finito o fuera de la
 * ventana → `null` (vista oculta).
 */
export function boundsFrom(rect: ViewRect, content: { width: number; height: number }, zoom = 1): ViewBounds | null {
  const nums = [rect?.x, rect?.y, rect?.w, rect?.h, content?.width, content?.height, zoom];
  if (!nums.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  if (rect.w <= 0 || rect.h <= 0 || zoom <= 0) return null;
  const cw = Math.max(0, Math.floor(content.width));
  const ch = Math.max(0, Math.floor(content.height));
  const clamp = (v: number, max: number) => Math.min(max, Math.max(0, Math.round(v)));
  const x0 = clamp(rect.x * zoom, cw);
  const y0 = clamp(rect.y * zoom, ch);
  const x1 = clamp((rect.x + rect.w) * zoom, cw);
  const y1 = clamp((rect.y + rect.h) * zoom, ch);
  if (x1 - x0 <= 0 || y1 - y0 <= 0) return null;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

// ── Navegación ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface CaptureNavContext {
  live: LiveContext;
  /** Origen exacto del editor: la vista nunca navega a él. */
  editorOrigin: string;
  /** Token de la carpeta abierta (`jav-local://<token>/`); `null` sin carpeta. */
  folderToken: string | null;
}

export type CaptureNavDecision = { allow: true } | { allow: false; reason: CaptureBlockKind };

const ALLOW: CaptureNavDecision = Object.freeze({ allow: true });
const BLOCK_JAV: CaptureNavDecision = Object.freeze({ allow: false, reason: "jav" });
const BLOCK_OTHER: CaptureNavDecision = Object.freeze({ allow: false, reason: "other" });

const schemeOf = (url: string) => /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase() ?? null;

function sameOrigin(url: string, origin: string): boolean {
  try {
    const a = new URL(url);
    const b = new URL(origin);
    // `ws:` al editor es el mismo servidor.
    const proto = a.protocol === "ws:" ? "http:" : a.protocol === "wss:" ? "https:" : a.protocol;
    return proto === b.protocol && a.host === b.host;
  } catch {
    return false;
  }
}

function tokenOf(url: string): string | null {
  const m = /^jav-local:\/\/([^/?#]*)/i.exec(url);
  return m ? m[1]!.toLowerCase() : null;
}

/**
 * Comprobación previa de una navegación de documento (`will-navigate`, `will-redirect`, `will-frame-navigate`, el
 * destino de un `window.open`). `initiator` = clase del que la pide (`null` = la persona); por defecto la más
 * permisiva (`loopback`): aquí solo se corta lo que **nunca** pasa (esquemas sin red, el editor, puertos de Jav,
 * link-local, `BAD_PORTS`). La clase real del documento la aplica `captureNet`.
 */
export function navigationDecision(url: string, ctx: CaptureNavContext, initiator: AddressClass | null = "loopback"): CaptureNavDecision {
  if (typeof url !== "string" || !url || url.length > CAPTURE_STATE_URL_CHARS) return BLOCK_OTHER;
  const scheme = schemeOf(url);
  if (scheme === null) return BLOCK_OTHER;
  if (scheme === JAV_LOCAL_SCHEME) {
    const t = tokenOf(url);
    return ctx.folderToken !== null && t !== null && t === ctx.folderToken.toLowerCase() ? ALLOW : BLOCK_OTHER;
  }
  if (scheme === "about") return /^about:(blank|srcdoc)([?#]|$)/i.test(url) ? ALLOW : BLOCK_OTHER;
  // Un `blob:` de documento hereda el origen de quien lo creó: se mira ese origen.
  const target = scheme === "blob" ? url.slice(5) : url;
  const inner = schemeOf(target);
  if (inner !== "http" && inner !== "https") return BLOCK_OTHER;
  if (sameOrigin(target, ctx.editorOrigin)) return BLOCK_JAV;
  const d = decideLive({ url: target, kind: "navigation", initiator }, withEditorPort(ctx));
  return "resolve" in d ? ALLOW : d;
}

/** `javPorts` con el puerto del editor, por si el contexto no lo llevaba. */
function withEditorPort(ctx: CaptureNavContext): LiveContext {
  let port = NaN;
  try {
    const u = new URL(ctx.editorOrigin);
    port = u.port ? Number(u.port) : u.protocol === "https:" ? 443 : 80;
  } catch {
    // Sin origen legible: los puertos fijos de Jav siguen en `livePolicy`.
  }
  if (!Number.isInteger(port) || ctx.live.javPorts.has(port)) return ctx.live;
  return { javPorts: new Set([...ctx.live.javPorts, port]), ownIps: () => ctx.live.ownIps() };
}

// ── window.open ───────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Orígenes de los marcos de la vista que pudieron llamar a `window.open` (`framesInSubtree[].origin`, que en un
 * `about:blank` es el heredado). Sin repetidos; más de `maxOpeners`, uno ilegible o ninguno → `["null"]` (opaco =
 * `public`, falla cerrado).
 */
export function openerOrigins(read: () => readonly string[]): string[] {
  let list: readonly string[];
  try {
    list = read();
  } catch {
    return ["null"]; // Marco destruido a mitad: no se sabe quién abrió.
  }
  if (!Array.isArray(list) || list.some((o) => typeof o !== "string" || o.length > 2048)) return ["null"];
  const out = [...new Set(list)];
  return out.length === 0 || out.length > CAPTURE_NET_LIMITS.maxOpeners ? ["null"] : out;
}

/** Clase más estricta de los orígenes (sin DNS: un nombre cuenta como `loopback`, lo decide `captureNet`). */
function openerClass(openers: readonly string[], ctx: CaptureNavContext): AddressClass {
  const RANK: Record<AddressClass, number> = { public: 0, linkLocal: 0, unspecified: 0, reserved: 0, private: 1, loopback: 2 };
  let out: AddressClass | null = null;
  for (const o of openers) {
    const cls = documentClass(o === "null" ? "data:" : o, {
      live: ctx.live,
      editorOrigin: ctx.editorOrigin,
      folderToken: ctx.folderToken,
      userNavigation: null,
      addressesOf: () => null,
    });
    const c: AddressClass = typeof cls === "string" ? cls : "loopback";
    if (out === null || RANK[c] < RANK[out]) out = c;
  }
  return out ?? "public";
}

export interface OpenRequest {
  /** `HandlerDetails.url`: la URL ya resuelta. */
  url: string;
  /** `HandlerDetails.postBody` presente (formulario con `target`): no se puede reproducir con `loadURL`. */
  hasPostBody?: boolean;
  /** `openerOrigins(...)` de la vista en el momento del `window.open`. */
  openers: readonly string[];
}

export type OpenDecision =
  /** Cargar en la misma vista (tras anunciarla a `captureNet` con sus `openers`). */
  | { action: "load"; url: string }
  /** No hacer nada (otros esquemas, `about:blank`, formularios). Sin aviso. */
  | { action: "ignore" }
  /** Bloqueada: se avisa como un bloqueo de red y la página actual se queda. */
  | { action: "block"; reason: CaptureBlockKind };

/**
 * `setWindowOpenHandler` siempre responde `deny` (ninguna ventana nueva); esto decide si el destino se carga en la
 * misma vista. Solo http(s) y la carpeta abierta; el `about:blank` que una página rellena por script se ignora.
 */
export function openDecision(req: OpenRequest, ctx: CaptureNavContext): OpenDecision {
  const url = typeof req.url === "string" ? stripHash(req.url) : "";
  if (!url || req.hasPostBody) return { action: "ignore" };
  const scheme = schemeOf(url);
  if (scheme !== "http" && scheme !== "https" && scheme !== JAV_LOCAL_SCHEME) return { action: "ignore" };
  let href = url;
  if (scheme !== JAV_LOCAL_SCHEME) {
    try {
      href = new URL(url).href;
    } catch {
      return { action: "ignore" };
    }
  }
  const d = navigationDecision(href, ctx, scheme === JAV_LOCAL_SCHEME ? "loopback" : openerClass(req.openers, ctx));
  return d.allow ? { action: "load", url: href } : { action: "block", reason: d.reason };
}

// ── Depurador ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * ¿El depurador se soltó por las DevTools? Electron lo suelta al abrirlas sobre la vista (motivo de CDP
 * `replaced_with_devtools`, o las DevTools ya abiertas). Otros motivos (proceso caído, cierre) no.
 */
export function detachedByDevtools(reason: unknown, devtoolsOpen: boolean): boolean {
  return devtoolsOpen || (typeof reason === "string" && /devtools/i.test(reason));
}

/** URL para el estado: tal cual, sin fragmento; demasiado larga o vacía → `null`. */
export function stateUrl(url: unknown): string | null {
  if (typeof url !== "string" || !url) return null;
  const u = stripHash(url);
  return u.length <= CAPTURE_STATE_URL_CHARS ? u : null;
}

/**
 * Fallo de carga del marco principal (`did-fail-load`) → aviso de la barra (navegador integrado). Códigos de red de
 * Chromium: -3 (`ABORTED`: otra navegación lo sustituyó) y -20 (`BLOCKED_BY_CLIENT`: lo bloqueó `captureNet`, que ya
 * avisa con su propio texto) no son fallos; -106 (`INTERNET_DISCONNECTED`) es «sin conexión»; el resto, «no cargó».
 */
export function loadErrorOf(errorCode: unknown, isMainFrame: unknown): CaptureLoadError | null {
  if (isMainFrame !== true || typeof errorCode !== "number" || !Number.isInteger(errorCode) || errorCode >= 0) return null;
  if (errorCode === -3 || errorCode === -20) return null;
  return errorCode === -106 ? "offline" : "failed";
}

/** ¿La tecla es Esc al pulsarse (no al soltarse ni repetida)? `before-input-event` de Electron. */
export function isEscapeDown(input: unknown): boolean {
  const i = input && typeof input === "object" ? (input as { type?: unknown; key?: unknown; isAutoRepeat?: unknown }) : {};
  return i.type === "keyDown" && i.key === "Escape" && i.isAutoRepeat !== true;
}
