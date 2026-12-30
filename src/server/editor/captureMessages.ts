import { randomBytes } from "node:crypto";
import { webFrameUrl } from "../../core/model/webFrame.ts";
import { isNodeIdParam } from "../../core/model/safe.ts";
import type { WebSocket } from "ws";
import {
  CAPTURE_BLOCK_KINDS,
  CAPTURE_BROWSER_STATES,
  CAPTURE_DELAYS,
  CAPTURE_EMBED_UNAVAILABLE,
  CAPTURE_LOAD_ERRORS,
  CAPTURE_NAV_OPS,
  DESKTOP_CAPTURE_LIMITS,
  CAPTURE_REGIONS,
  isInspectionKey,
  parseCaptureReadiness,
  LIVE_CAPTURE_LIMITS,
  CAPTURE_COMPONENTIZE_DEFAULT,
  CAPTURE_OUTPUTS,
  refOf,
  type CaptureDelay,
  type CaptureErrorCode,
  type CaptureNavOp,
  type CaptureOutput,
  type CaptureRegionKind,
  type CaptureSourceName,
} from "../../core/editorProtocol.ts";
import { previewSettingsOf, isPreviewZoom, isWebDevice } from "../../core/web/devices.ts";
import { CAPTURE_SEARCH_LIMITS, cleanQuery, isSearchEngine, searchUrl } from "../../core/web/captureSearch.ts";
import type { CaptureHistory, DesktopCaptureHistory } from "../web/captureHistory.ts";
import type { CaptureProposalCloseReason } from "../../core/editorProtocol.ts";
import { PAGE_COMMIT_MS, PAGE_DECISION_MS, PAGE_PROCESS_MS, readPagePreparation, type PagePreparationProgress } from "../../core/web/pageCoverage.ts";
import { CAPTURE_RESULT_KEYS, CapturePagePartial, captureFailureOf, type CaptureRpc, type CaptureTarget } from "../api/captureRpc.ts";
import { CAPTURE_SETTINGS_INVALID, CAPTURE_SETTINGS_SAVE_FAILED, CaptureSettingsError, type LiveCaptureSettings } from "../web/captureSettings.ts";
import { CaptureError, type CaptureView, type LiveCaptureSession } from "../web/captureSource.ts";
import type { DesktopCaptureSession } from "../web/desktopSource.ts";
import { ensureCompiledNodeSchema } from "../storage/compiledSchemas.ts";

/**
 * «Capturar web» por el WS del editor (spec 066 · fase 2, F2-T9; C8). Único canal de la captura en vivo: no hay
 * método en el objeto `rpc` de `POST /api/rpc`, herramienta MCP ni entrada en `core/agents/tools.ts` (D12).
 *
 * - Campo a campo: de cada mensaje solo se leen `ref`, `region`, `delayMs`, `componentize` (F3-T6), `output` y `remember`. `agent`, `chat`, `docId`,
 *   `group`, `parentId`, `x`, `y`, `selector` o `url` del cliente nunca llegan a la captura; firma «Tú» (la pone
 *   `captureRpc`) y el destino lo fija `targetOf(ws)` en el momento de `take`.
 * - Dueño por socket: un `Symbol` por socket (`WeakMap`). La sesión entrega `onView` a todos sus oyentes con la
 *   URL de la pestaña: solo el socket dueño recibe el estado. La apertura nativa es inmediata, los cambios se agrupan a ≤ 4/s.
 * - Cerrar el socket cancela su captura en curso y llama a `session.release` (cierra el navegador si era el dueño).
 * - Errores: solo los textos fijos de `captureCopy` (vía `captureFailureOf`) o de `captureSettings`; nunca el
 *   `message` de Chrome, del worker, de la sesión ni del lote.
 */

export const CAPTURE_MESSAGE_TYPES = Object.freeze([
  "capture:open",
  "capture:close",
  "capture:take",
  "capture:recover",
  "capture:decide",
  "capture:cancel",
  "capture:settings",
  "capture:saveSettings",
  "capture:clearData",
] as const);
export type CaptureMessageType = (typeof CAPTURE_MESSAGE_TYPES)[number];

/** Tipo de la respuesta de cada mensaje (`capture:cancel` no responde: lo hace el `capture:done` de su captura). */
const REPLY_TYPE: Readonly<Record<CaptureMessageType, string | null>> = Object.freeze({
  "capture:open": "capture:opened",
  "capture:close": "capture:closed",
  "capture:take": "capture:done",
  "capture:recover": "capture:done",
  "capture:decide": "capture:done",
  "capture:cancel": null,
  "capture:settings": "capture:settings",
  "capture:saveSettings": "capture:settings",
  "capture:clearData": "capture:cleared",
});

export const isCaptureMessageType = (t: unknown): t is CaptureMessageType =>
  typeof t === "string" && (CAPTURE_MESSAGE_TYPES as readonly string[]).includes(t);

/**
 * Vista integrada del escritorio (spec 066 · fase 4, F4-T4; contrato en `core/editorProtocol.ts`). Aparte de
 * `CAPTURE_MESSAGE_TYPES` (la tabla de la fase 2 no cambia). Solo hacen algo para el socket del renderer nativo que
 * abrió la vista integrada; a cualquier otro se le responde `notOwner`.
 */
export const DESKTOP_CAPTURE_MESSAGE_TYPES = Object.freeze([
  "capture:viewRect",
  "capture:navigate",
  "capture:nav",
  "capture:pick",
  "capture:zoom",
  "capture:device",
  "capture:openFolder",
] as const);
export type DesktopCaptureMessageType = (typeof DESKTOP_CAPTURE_MESSAGE_TYPES)[number];

/** Respuesta de cada mensaje de la vista integrada (`capture:viewRect` no responde). Se fija aquí. */
const DESKTOP_REPLY_TYPE: Readonly<Record<DesktopCaptureMessageType, string | null>> = Object.freeze({
  "capture:viewRect": null,
  "capture:navigate": "capture:navigated",
  "capture:nav": "capture:navigated",
  "capture:pick": "capture:picked",
  "capture:zoom": "capture:zoomChanged",
  "capture:device": "capture:deviceChanged",
  "capture:openFolder": "capture:folder",
});

export const isDesktopCaptureMessageType = (t: unknown): t is DesktopCaptureMessageType =>
  typeof t === "string" && (DESKTOP_CAPTURE_MESSAGE_TYPES as readonly string[]).includes(t);

/**
 * Navegador integrado (contrato en `core/editorProtocol.ts`). `capture:search` y `capture:parent` solo para el dueño
 * de la vista integrada (como `capture:navigate` y `capture:pick`); el historial, para cualquier socket del editor
 * (es dato de la persona, no del navegador abierto), nunca para el RPC ni el MCP.
 */
export const BROWSER_CAPTURE_MESSAGE_TYPES = Object.freeze(["capture:search", "capture:parent", "capture:history", "capture:historyDelete"] as const);
export type BrowserCaptureMessageType = (typeof BROWSER_CAPTURE_MESSAGE_TYPES)[number];

const BROWSER_REPLY_TYPE: Readonly<Record<BrowserCaptureMessageType, string>> = Object.freeze({
  "capture:search": "capture:navigated",
  "capture:parent": "capture:picked",
  "capture:history": "capture:history",
  "capture:historyDelete": "capture:history",
});

export const isBrowserCaptureMessageType = (t: unknown): t is BrowserCaptureMessageType =>
  typeof t === "string" && (BROWSER_CAPTURE_MESSAGE_TYPES as readonly string[]).includes(t);

const HISTORY_ID = new RegExp(`^[a-f0-9]{8,${CAPTURE_SEARCH_LIMITS.idChars}}$`);

/** Lo que el manejador usa de la vista integrada (sesión, su `captureRpc` y quién es el renderer nativo). */
export interface DesktopCaptureDeps {
  session: Pick<DesktopCaptureSession, "view" | "owner" | "open" | "close" | "release" | "clearData" | "onView" | "available" | "navigate" | "nav" | "viewRect" | "pick" | "pickParent" | "inspectBody" | "inspectChildren" | "clearInspection" | "onTakeEscape" | "pickedKeys" | "pickedPath" | "device" | "zoom" | "openFolder" | "discardParked">;
  history?: DesktopCaptureHistory;
  capture: Pick<CaptureRpc, "take">;
  /** `hub.isNativeEditor(ws)`: solo el renderer nativo controla la vista integrada. */
  isNative(ws: WebSocket): boolean;
}

export interface CaptureMessageDeps {
  /** `createCaptureRpc(...)`. */
  capture: Pick<CaptureRpc, "take">;
  session: Pick<LiveCaptureSession, "view" | "owner" | "open" | "close" | "release" | "clearData" | "onView">;
  settings: Pick<LiveCaptureSettings, "get" | "update">;
  /** Documento y página del socket en el momento de `take` (`store.active` y su página en `hub.humans`, o la activa). */
  targetOf(ws: WebSocket): CaptureTarget;
  /** Reloj y temporizador del agrupado de `capture:state` (inyectables en pruebas). */
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  /**
   * Historial del navegador integrado (búsquedas y páginas visitadas, dato privado). Sin él, `capture:history*`
   * responde una lista vacía y no se guarda nada.
   */
  history?: Pick<CaptureHistory, "list" | "addVisit" | "addSearch" | "remove" | "clear">;
  /**
   * Vista integrada del escritorio (F4-T4). Sin ella todo es como en la fase 2. Con ella, `capture:open` elige por
   * socket: la vista integrada si hay puente **y** el socket es el renderer nativo; si no, Chrome con ventana (al
   * renderer nativo, con el aviso `CAPTURE_EMBED_UNAVAILABLE`).
   */
  desktop?: DesktopCaptureDeps;
}

type Msg = Record<string, unknown>;
type Body = Record<string, unknown>;

const OPEN = 1;
const isOpen = (ws: WebSocket) => (ws as { readyState?: number }).readyState === undefined || ws.readyState === OPEN;
function send(ws: WebSocket, body: Body): void {
  if (!isOpen(ws)) return;
  try {
    ws.send(JSON.stringify(body));
  } catch {
    // Socket cerrándose: nada que entregar.
  }
}

const failure = (code: CaptureErrorCode) => captureFailureOf(new CaptureError(code));

/** Respuesta a un `capture:*` sin captura (`JAV_WEB_IMPORT=0` o sin sesión): `disabled` con su texto fijo. */
export function captureDisabledReply(ws: WebSocket, msg: Msg): void {
  const type = isCaptureMessageType(msg.type)
    ? REPLY_TYPE[msg.type]
    : isDesktopCaptureMessageType(msg.type)
      ? DESKTOP_REPLY_TYPE[msg.type]
      : isBrowserCaptureMessageType(msg.type)
        ? BROWSER_REPLY_TYPE[msg.type]
        : null;
  if (type) send(ws, { type, ref: refOf(msg.ref), ok: false, ...(msg.type === "capture:recover" ? { unknown: true } : failure("disabled")) });
}

/** `CaptureView` → `capture:state` saneado: estado y bloqueo de sus listas, URL sin query ni fragmento y con tope. */
export function captureStateMessage(v: CaptureView): Body {
  const state = CAPTURE_BROWSER_STATES.includes(v?.state) ? v.state : "closed";
  let url: string | null = null;
  if (typeof v?.url === "string" && v.url) {
    const cut = v.url.split(/[?#]/, 1)[0] ?? "";
    url = cut ? cut.slice(0, LIVE_CAPTURE_LIMITS.urlChars) : null;
  }
  const blocked = v?.blocked !== undefined && CAPTURE_BLOCK_KINDS.includes(v.blocked) ? v.blocked : undefined;
  const readiness = parseCaptureReadiness(v?.readiness);
  return { type: "capture:state", state, url, ...(readiness ? { readiness } : {}), ...(blocked ? { blocked } : {}) };
}

/**
 * `capture:state` con la fuente (F4-T4): lo de `captureStateMessage` más `source`, `embedded`, `canBack`,
 * `canForward`, `picked` y `devtools` (booleanos estrictos). Solo lo usa el manejador cuando el servidor tiene puente.
 */
export function captureStateMessageFor(v: CaptureView, source: CaptureSourceName): Body {
  const desktop = source === "desktop";
  return {
    ...captureStateMessage(v),
    source: desktop ? "desktop" : "headed",
    embedded: desktop,
    ...(desktop && previewSettingsOf(v?.preview) ? { preview: previewSettingsOf(v.preview) } : {}),
    canBack: desktop && v?.canBack === true,
    canForward: desktop && v?.canForward === true,
    picked: desktop && v?.picked === true,
    ...(desktop && v?.inspection ? { inspection: v.inspection } : {}),
    ...(desktop && v?.inspectionEnd ? { inspectionEnd: v.inspectionEnd } : {}),
    ...(desktop && v?.hoverLabel && isInspectionKey(v.hoverKey) ? { hoverLabel: v.hoverLabel, hoverKey: v.hoverKey } : {}),
    devtools: desktop && v?.devtools === true,
    loading: desktop && v?.loading === true,
    loadError: desktop && v?.loadError !== undefined && v.loadError !== null && CAPTURE_LOAD_ERRORS.includes(v.loadError) ? v.loadError : null,
    // Frame web vivo (C12): la dirección confirmada que se guardaría al salir, en la forma canónica del documento
    // (`origen + ruta`, sin consulta, fragmento ni credenciales, ≤ 2048). Sale de `href`, que ya filtró páginas de
    // acceso y búsquedas; null si no vale.
    ...(desktop && webFrameUrl(v?.href) ? { frameUrl: webFrameUrl(v.href) } : {}),
    ...(desktop && Number.isSafeInteger(v?.canvasEscape) && v.canvasEscape! >= 0 ? { canvasEscape: v.canvasEscape } : {}),
    ...(desktop && Number.isSafeInteger(v?.navigationId) && v.navigationId! >= 0 ? { navigationId: v.navigationId } : {}),
  };
}

/** `navigationId` del acuse, solo si es un entero seguro no negativo. */
const navigationIdOf = (r: { navigationId?: unknown }): Body =>
  Number.isSafeInteger(r.navigationId) && (r.navigationId as number) >= 0 ? { navigationId: r.navigationId } : {};

/** Resumen de `capture:done`: exactamente `CAPTURE_RESULT_KEYS` (cifras y nombres de Jav, sin texto de la página). */
function summaryOf(result: unknown): Body {
  const src = (result ?? {}) as Record<string, unknown>;
  const out: Body = {};
  for (const key of CAPTURE_RESULT_KEYS) out[key] = src[key];
  return out;
}

const settingsError = (err: unknown) => (err instanceof CaptureSettingsError ? err.message : CAPTURE_SETTINGS_SAVE_FAILED);

/** Ajustes tal como los ve el editor: «Recordar sesiones» y el buscador (lista cerrada). */
const settingsBody = (v: { remember?: unknown; engine?: unknown }) => ({ remember: v.remember === true, engine: isSearchEngine(v.engine) ? v.engine : "duckduckgo" });

export function createCaptureMessageHandler(deps: CaptureMessageDeps) {
  const { settings, targetOf, history } = deps;
  const now = deps.now ?? Date.now;
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>));

  /** Identidad de cada socket ante la sesión. */
  const owners = new WeakMap<WebSocket, symbol>();
  /** Sockets vivos por identidad: solo para entregar `capture:state` al dueño (se borran al cerrar). */
  const sockets = new Map<symbol, WebSocket>();
  /**
   * Captura en curso por socket (una a la vez por socket; la sesión impone una por servidor con `busy`). Solo el
   * `finally` de `take` borra la entrada: cancelar o cerrar el socket solo abortan, y una captura nueva tras cancelar
   * espera a que la anterior termine (`done`) en vez de responder `busy` o lanzar dos `take` a la vez.
   */
  type Running = { ref: string | null; controller: AbortController; done: Promise<void> };
  const running = new Map<WebSocket, Running>();
  type Receipt = { owner: symbol; token: string; target: CaptureTarget; firstReply: Promise<Body>; outcome: Promise<Body>; processing: boolean; expires: number };
  // Solo el titular recibe el secreto. La recuperación nunca abre una sesión ni vuelve a ejecutar la toma.
  const receipts = new Map<string, Receipt>();
  const lastOperation = new WeakMap<WebSocket, number>();
  const receiptMs = 5 * 60_000;
  const pruneReceipts = () => {
    for (const [id, entry] of receipts) if (entry.expires <= now()) receipts.delete(id);
  };
  const sameTarget = (a: CaptureTarget, b: CaptureTarget) => a.docId === b.docId && a.pageId === b.pageId;
  const unknown = () => ({ ok: false, unknown: true });
  const validOperation = isInspectionKey; // Tanto el identificador de la toma como las claves del inspector son UUID v4.

  type PendingPage = {
    id: string;
    ref: string | null;
    operationId: string | undefined;
    target: CaptureTarget;
    generation: number | undefined;
    deadline: number;
    timer: unknown;
    partial: CapturePagePartial;
    finishReceipt?: (body: Body) => void;
    releaseEscape?: () => void;
  };
  const pendingPages = new Map<WebSocket, PendingPage>();
  const proposalBody = (p: PendingPage) => ({
    ok: true,
    proposal: { id: p.id, decisionMs: Math.max(0, p.deadline - now()), coverage: p.partial.coverage },
  });
  const removePending = (ws: WebSocket) => {
    const p = pendingPages.get(ws);
    if (p) {
      pendingPages.delete(ws);
      clearTimer(p.timer);
      p.releaseEscape?.();
    }
    return p;
  };
  /**
   * `canceled` es solo lo que pide la persona (Cancelar, Escape en la vista, cerrar): sus abortos se marcan aquí.
   * Un plazo propio agotado es `timeout`; cualquier otra cancelación (origen, destino o vista cambiaron) es `stale`.
   */
  const userAborts = new WeakSet<object>();
  const userCancel = () => {
    const err = new CaptureError("canceled");
    userAborts.add(err);
    return err;
  };
  const failureFor = (err: unknown, signal: AbortSignal) => {
    const reason: unknown = signal.aborted ? signal.reason : undefined;
    if (reason instanceof CaptureError && reason.code === "timeout") return captureFailureOf(reason, true);
    const out = captureFailureOf(err, signal.aborted);
    return out.code === "canceled" && !(typeof reason === "object" && reason !== null && userAborts.has(reason)) ? failure("stale") : out;
  };
  /** El editor ya conoce sus propios descartes. Escape desde la vista nativa necesita un aviso. */
  const discardPending = (ws: WebSocket, reason: CaptureProposalCloseReason = "stale", notify = reason !== "canceled") => {
    const p = removePending(ws);
    if (!p) return;
    p.finishReceipt?.({ ok: false, ...failure(reason === "expired" ? "timeout" : reason) });
    if (notify) send(ws, { type: "capture:proposalClosed", id: p.id, reason });
  };

  /** «Elegir elemento» en curso por socket (F4-T4): `capture:cancel` con su `ref` lo cancela. */
  const picks = new Map<WebSocket, { ref: string | null; controller: AbortController }>();

  // ── Fuentes (F4-T4): Chrome con ventana siempre; la vista integrada, solo con puente y para el renderer nativo ──
  type Lane = { name: CaptureSourceName; session: CaptureMessageDeps["session"]; capture: Pick<CaptureRpc, "take">; desktop: DesktopCaptureDeps["session"] | null };
  const headedLane: Lane = { name: "headed", session: deps.session, capture: deps.capture, desktop: null };
  const desktopLane: Lane | null = deps.desktop ? { name: "desktop", session: deps.desktop.session, capture: deps.desktop.capture, desktop: deps.desktop.session } : null;
  const lanes: Lane[] = desktopLane ? [headedLane, desktopLane] : [headedLane];
  /** Fuente fijada por `capture:open` para cada socket. */
  const chosen = new WeakMap<WebSocket, Lane>();
  const isNative = (ws: WebSocket) => deps.desktop?.isNative(ws) === true;
  const nativeHistory = deps.desktop?.history;
  let restorePending = !!nativeHistory && settings.get().remember;
  const opening = new WeakMap<WebSocket, symbol>();
  // Tras activar Recordar, las páginas de una partición temporal no pasan al perfil persistente.
  const temporary = new WeakSet<WebSocket>();
  const canRecord = (ws: WebSocket) => !temporary.has(ws) || !settings.get().remember;
  const pickLane = (ws: WebSocket): Lane => (desktopLane && isNative(ws) && deps.desktop!.session.available() ? desktopLane : headedLane);
  const laneOf = (ws: WebSocket): Lane => chosen.get(ws) ?? pickLane(ws);
  const historyFor = (ws: WebSocket) => laneOf(ws).desktop && isNative(ws) && nativeHistory ? nativeHistory : history;
  const stateBody = (lane: Lane, v: CaptureView): Body => (desktopLane ? captureStateMessageFor(v, lane.name) : captureStateMessage(v));

  // ── `capture:state` solo al dueño, ≤ 4/s ──
  type Throttle = { last: number; timer: unknown; pending: Body | null; lastKey: string };
  const throttles = new Map<symbol, Throttle>();
  const deliver = (who: symbol) => {
    const t = throttles.get(who);
    const ws = sockets.get(who);
    if (!t || !t.pending) return;
    const body = t.pending;
    t.pending = null;
    // Entre que se agrupó y se envía, el socket pudo dejar de ser el dueño: entonces no recibe nada.
    if (!ws || laneOf(ws).session.owner() !== who) return;
    t.last = now();
    t.lastKey = JSON.stringify(body);
    send(ws, body);
  };
  const pushState = (who: symbol, view: CaptureView, lane: Lane, immediate = false) => {
    const body = stateBody(lane, view);
    let t = throttles.get(who);
    if (!t) {
      t = { last: -Infinity, timer: null, pending: null, lastKey: "" };
      throttles.set(who, t);
    }
    if (immediate && t.timer !== null) {
      clearTimer(t.timer);
      t.timer = null;
      t.pending = null;
    }
    if (t.timer === null && JSON.stringify(body) === t.lastKey) return;
    t.pending = body;
    if (t.timer !== null) return;
    const wait = t.last + LIVE_CAPTURE_LIMITS.stateMinMs - now();
    if (immediate || wait <= 0) return deliver(who);
    const tt = t;
    t.timer = setTimer(() => {
      tt.timer = null;
      deliver(who);
    }, wait);
  };
  const dropThrottle = (who: symbol) => {
    const t = throttles.get(who);
    if (t?.timer !== null && t?.timer !== undefined) clearTimer(t.timer);
    throttles.delete(who);
  };

  /** Última página registrada en el historial por fuente (se registra al cambiar, no en cada estado). */
  const lastVisit = new Map<Lane, string | null>();
  // Un único oyente por sesión: lo que entrega (con la URL de la pestaña) se filtra aquí por dueño y por la fuente
  // que ese socket eligió.
  for (const lane of lanes) {
    lane.session.onView((v) => {
      const who = lane.session.owner();
      if (who === null) return;
      const ws = sockets.get(who);
      if (!ws || laneOf(ws) !== lane) return;
      // Historial: solo `origen + ruta` de páginas http(s) que la persona tiene abiertas (nunca query ni fragmento), y
      // solo al cambiar de página: otros cambios de estado (elegir, cargar, DevTools) no vuelven a registrar la misma
      // visita, que la persona pudo haber quitado del historial.
      const href = v?.state === "open" && typeof v.href === "string" ? v.href : null;
      if (lane.desktop && v.state === "open" && v.url && v.href === null && !v.loading && !v.loadError &&
          !v.blocked && (!v.readiness || v.readiness.usable) && canRecord(ws)) {
        nativeHistory?.addVisit(null);
      }
      if (href !== lastVisit.get(lane)) {
        lastVisit.set(lane, href);
        if (href && canRecord(ws)) historyFor(ws)?.addVisit(href);
      }
      const proposal = pendingPages.get(ws);
      if (proposal && (v.state !== "open" || v.readiness?.generation !== proposal.generation || !sameTarget(targetOf(ws), proposal.target))) discardPending(ws);
      pushState(who, v, lane);
    });
  }

  function identityOf(ws: WebSocket): symbol {
    let who = owners.get(ws);
    if (who) return who;
    who = Symbol("capture-owner");
    owners.set(ws, who);
    sockets.set(who, ws);
    const id = who;
    ws.once("close", () => {
      sockets.delete(id);
      opening.delete(ws);
      dropThrottle(id);
      // Solo aborta: el `finally` de `take` borra la entrada cuando la sesión termina de verdad.
      discardPending(ws);
      running.get(ws)?.controller.abort(new CaptureError("disconnected"));
      picks.get(ws)?.controller.abort(new CaptureError("disconnected"));
      // Socket muerto: si era el dueño, el servidor cierra el navegador (idempotente; en cada fuente).
      for (const lane of lanes) {
        void Promise.resolve()
          .then(() => lane.session.release(id))
          .catch(() => {});
      }
    });
    return who;
  }

  async function take(ws: WebSocket, who: symbol, msg: Msg, ref: string | null, rejected?: () => void) {
    const reply = (body: Body) => {
      if (body.ok === false) rejected?.();
      send(ws, { type: "capture:done", ref, ...body });
    };
    const lane = laneOf(ws);
    const session = lane.session;
    const region = msg.region as CaptureRegionKind;
    const delayMs = msg.delayMs as CaptureDelay;
    // F3-T6: booleano o ausente (= true, D7); cualquier otra cosa se rechaza como una región fuera de lista.
    const componentize = msg.componentize === undefined ? CAPTURE_COMPONENTIZE_DEFAULT : msg.componentize;
    const output = msg.output === undefined ? "layers" : msg.output;
    // Solo el dueño captura (C8): desde otro socket no hace nada, ni responde (su barra no tiene navegador).
    if (session.owner() !== who) return;
    pruneReceipts();
    const operationId = msg.operationId;
    if (operationId !== undefined && !validOperation(operationId)) return reply({ ok: false, ...failure("convert") });
    const target = targetOf(ws);
    const existing = operationId && receipts.get(operationId);
    if (existing) {
      if (existing.owner !== who || !sameTarget(existing.target, target)) return reply(unknown());
      send(ws, { type: "capture:receipt", ref, operationId, receipt: existing.token });
      const proposal = pendingPages.get(ws);
      if (proposal && proposal.operationId === operationId && proposal.deadline > now()) return reply(proposalBody(proposal));
      const outcome = await (existing.processing ? existing.firstReply : existing.outcome);
      return reply(sameTarget(targetOf(ws), target) ? outcome : unknown());
    }
    const sequence = msg.operationSeq;
    if (operationId || sequence !== undefined) {
      if (!operationId || typeof sequence !== "number" || !Number.isSafeInteger(sequence) || sequence <= 0) return reply({ ok: false, ...failure("convert") });
      // Ya admitida, pero su recibo caducó. Un reenvío tardío nunca vuelve a insertar.
      if (sequence <= (lastOperation.get(ws) ?? 0)) return reply(unknown());
    }
    // #15: la ventana manda el documento y la página que muestra; `targetOf` (el activo del servidor) puede ir por
    // delante de lo que pintó si otra ventana cambió de proyecto. Sin identidad o distinta, se rechaza sin capturar.
    if (msg.expectedDocId !== target.docId || msg.expectedPageId !== target.pageId) return reply({ ok: false, ...failure("stale") });
    // Fuera de las listas: rechazo sin tocar la sesión ni el documento.
    if (!CAPTURE_REGIONS.includes(region) || !CAPTURE_DELAYS.includes(delayMs) || typeof componentize !== "boolean" || !CAPTURE_OUTPUTS.includes(output as CaptureOutput)) return reply({ ok: false, ...failure("convert") });
    // «Elemento» (F4-T4): solo en la vista integrada y con algo elegido; la raíz la pone la sesión, nunca el cliente.
    if (region === "element" && (lane.desktop === null || session.view().picked !== true)) return reply({ ok: false, ...failure("convert") });
    const targetKey = msg.targetKey;
    if (targetKey !== undefined && (region !== "element" || !isInspectionKey(targetKey))) return reply({ ok: false, ...failure("convert") });
    const selectedKey = region === "element" ? (session.view().inspection?.activeKey ?? lane.desktop?.pickedKeys?.().at(-1)) : undefined;
    const captureKey = targetKey ?? selectedKey;
    const generation = session.view().readiness?.generation;
    if (msg.expectedGeneration !== undefined && generation !== msg.expectedGeneration) return reply({ ok: false, ...failure("stale") });
    // Frame web vivo (C12): la imagen es el relleno de ese frame. Solo «Como imagen» de lo visible, en la vista
    // integrada, con un id de nodo válido; que sea un frame web raíz de la página fijada lo comprueba el lote.
    const fillFrame = msg.fillFrame;
    if (fillFrame !== undefined && (output !== "image" || region !== "viewport" || lane.desktop === null || !isNodeIdParam(fillFrame))) return reply({ ok: false, ...failure("convert") });
    // Dirección con la que esta ventana abrió la web: si el frame ya guarda otra, los píxeles no son suyos.
    const fillFrameUrl = msg.fillFrameUrl;
    if (fillFrame !== undefined && (typeof fillFrameUrl !== "string" || webFrameUrl(fillFrameUrl) !== fillFrameUrl)) return reply({ ok: false, ...failure("convert") });
    const prepareOffscreen = msg.prepareOffscreen;
    if (prepareOffscreen !== undefined && (region !== "page" || typeof prepareOffscreen !== "boolean")) return reply({ ok: false, ...failure("convert") });
    let paneId: number | undefined;
    if (msg.pane !== undefined || msg.proposalId !== undefined) {
      const proposal = pendingPages.get(ws);
      if (proposal && proposal.id === msg.proposalId && proposal.deadline <= now()) {
        discardPending(ws, "expired");
        return reply({ ok: false, ...failure("timeout") });
      }
      if (region !== "page" || !proposal || proposal.id !== msg.proposalId ||
          proposal.generation !== generation || !sameTarget(proposal.target, target) || typeof msg.pane !== "number" || !Number.isInteger(msg.pane))
        return reply({ ok: false, ...failure("stale") });
      paneId = proposal.partial.paneIds[msg.pane];
      if (paneId === undefined) return reply({ ok: false, ...failure("stale") });
    }
    const prev = running.get(ws);
    if (prev && !prev.controller.signal.aborted) return reply({ ok: false, ...failure("busy") });
    // Se registra ya, antes de esperar a la anterior cancelada: así `capture:cancel` con este ref (o cerrar el socket)
    // la encuentra y la aborta durante la espera, y otra `take` del mismo socket responde `busy`.
    if (operationId && receipts.size >= 256) return reply({ ok: false, ...failure("busy") });
    let finishReceipt: ((body: Body) => void) | undefined;
    let finishFirstReply: ((body: Body) => void) | undefined;
    if (operationId) {
      const token = randomBytes(16).toString("hex");
      let resolveOutcome!: (body: Body) => void;
      const outcome = new Promise<Body>(resolve => { resolveOutcome = resolve; });
      let resolveFirst!: (body: Body) => void;
      const firstReply = new Promise<Body>(resolve => { resolveFirst = resolve; });
      const receipt: Receipt = { owner: who, token, target, expires: Infinity, outcome, firstReply, processing: true };
      finishFirstReply = body => {
        receipt.processing = false;
        resolveFirst(body);
      };
      finishReceipt = (body) => {
        receipt.expires = now() + receiptMs;
        resolveOutcome(body);
      };
      receipts.set(operationId, receipt);
      if (typeof sequence === "number") lastOperation.set(ws, sequence);
      send(ws, { type: "capture:receipt", ref, operationId, receipt: token });
    }
    discardPending(ws);
    const controller = new AbortController();
    let settle: () => void = () => {};
    const entry: Running = { ref, controller, done: new Promise<void>((r) => (settle = r)) };
    running.set(ws, entry);
    const { signal } = controller;
    const live = () => !signal.aborted && running.get(ws) === entry;
    let body: Body;
    let releaseEscape: (() => void) | undefined;
    let isProposal = false;
    const deadline = region === "page" ? setTimer(() => controller.abort(new CaptureError("timeout")), PAGE_PROCESS_MS + delayMs) : null;
    try {
      releaseEscape = lane.desktop?.onTakeEscape?.(who, () => controller.abort(userCancel()));
      // La anterior ya cancelada que aún no ha terminado: se espera (sin `busy` falso ni dos `take` a la vez).
      if (prev) await prev.done;
      if (signal.aborted) throw signal.reason;
      // Un cierre durante la espera también deja un resultado terminal en el recibo.
      if (!sockets.has(who) || session.owner() !== who) throw new CaptureError("disconnected");
      // Las comprobaciones no esperan: también se ejecutan en el mismo tick que la escritura.
      const assertCurrent = () => {
        signal.throwIfAborted();
        if (session.owner() !== who || session.view().readiness?.generation !== generation ||
            (selectedKey && (session.view().inspection?.activeKey ?? lane.desktop?.pickedKeys?.().at(-1)) !== selectedKey) ||
            !sameTarget(targetOf(ws), target)) throw new CaptureError("canceled");
      };
      const result = await lane.capture.take(who, { region, delayMs, componentize, ...(output === "image" ? { output: "image" as const } : {}), ...(typeof fillFrame === "string" ? { fillFrame, fillFrameUrl: fillFrameUrl as string } : {}), ...(prepareOffscreen ? { prepareOffscreen } : {}), ...(paneId !== undefined ? { paneId } : {}), ...(operationId ? { operationId } : {}), ...(captureKey ? { targetKey: captureKey } : {}) }, { docId: target.docId, pageId: target.pageId }, {
        signal,
        assertCurrent,
        onCountdown: (seconds) => {
          if (live()) send(ws, { type: "capture:countdown", ref, seconds });
        },
        onGhost: (g) => {
          if (live()) send(ws, { type: "capture:ghost", ref, x: g.x, y: g.y, w: g.w, h: g.h, data: g.data });
        },
        onStep: (step) => {
          if (live()) send(ws, { type: "capture:progress", ref, step });
        },
        ...(prepareOffscreen ? {
          onPageProgress(value: PagePreparationProgress) {
            const preparation = readPagePreparation(value);
            if (live() && preparation) send(ws, { type: "capture:progress", ref, step: "prepare", preparation });
          },
        } : {}),
      });
      body = { ok: true, ...summaryOf(result) };
    } catch (err) {
      if (err instanceof CapturePagePartial && !signal.aborted && sockets.has(who) && session.owner() === who &&
          session.view().readiness?.generation === generation && sameTarget(targetOf(ws), target)) {
        const id = randomBytes(16).toString("hex");
        const p: PendingPage = {
          id, ref, operationId, target, generation, deadline: now() + PAGE_DECISION_MS, partial: err, finishReceipt,
          timer: setTimer(() => { if (pendingPages.get(ws)?.id === id) discardPending(ws, "expired"); }, PAGE_DECISION_MS),
        };
        releaseEscape?.();
        releaseEscape = undefined;
        p.releaseEscape = lane.desktop?.onTakeEscape?.(who, () => {
          if (pendingPages.get(ws) === p) discardPending(ws, "canceled", true);
        });
        pendingPages.set(ws, p);
        isProposal = true;
        body = proposalBody(p);
      } else {
        body = { ok: false, ...failureFor(err instanceof CapturePagePartial ? new CaptureError("canceled") : err, signal) };
      }
    } finally {
      if (deadline !== null) clearTimer(deadline);
      releaseEscape?.();
      if (running.get(ws) === entry) running.delete(ws);
      settle();
    }
    finishFirstReply?.(body);
    if (!isProposal) finishReceipt?.(body);
    reply(body);
  }

  async function decidePage(ws: WebSocket, who: symbol, msg: Msg, ref: string | null) {
    const reply = (body: Body) => send(ws, { type: "capture:done", ref, ...body });
    const lane = laneOf(ws);
    const { session } = lane;
    const p = pendingPages.get(ws);
    if (!p || p.id !== msg.id || typeof msg.accept !== "boolean" || session.owner() !== who)
      return reply({ ok: false, ...failure("stale") });
    if (!msg.accept) {
      discardPending(ws, "canceled");
      return reply({ ok: false, ...failure("canceled") });
    }
    if (now() >= p.deadline) {
      discardPending(ws, "expired");
      return reply({ ok: false, ...failure("timeout") });
    }
    if (session.view().readiness?.generation !== p.generation || !sameTarget(targetOf(ws), p.target)) {
      discardPending(ws, "stale");
      return reply({ ok: false, ...failure("stale") });
    }
    if (running.has(ws)) return reply({ ok: false, ...failure("busy") });
    removePending(ws);
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimer(() => controller.abort(new CaptureError("timeout")), PAGE_COMMIT_MS);
    let settle!: () => void;
    const entry: Running = { ref, controller, done: new Promise<void>(resolve => { settle = resolve; }) };
    running.set(ws, entry);
    const releaseEscape = lane.desktop?.onTakeEscape?.(who, () => controller.abort(userCancel()));
    let body: Body;
    try {
      const assertCurrent = () => {
        signal.throwIfAborted();
        if (!sockets.has(who) || session.owner() !== who || session.view().readiness?.generation !== p.generation ||
            !sameTarget(targetOf(ws), p.target)) throw new CaptureError("canceled");
      };
      assertCurrent();
      const result = await p.partial.accept({
        signal, assertCurrent,
        onStep: step => send(ws, { type: "capture:progress", ref, step }),
      });
      body = { ok: true, ...summaryOf(result) };
    } catch (err) {
      body = { ok: false, ...failureFor(err, signal) };
    } finally {
      releaseEscape?.();
      clearTimer(timer);
      if (running.get(ws) === entry) running.delete(ws);
      settle();
    }
    p.finishReceipt?.(body);
    reply(body);
  }

  /** Mensajes de la vista integrada (F4-T4): campo a campo, solo para el dueño de la vista integrada. */
  async function handleDesktop(ws: WebSocket, who: symbol, msg: Msg & { type: DesktopCaptureMessageType }, ref: string | null): Promise<void> {
    const lane = laneOf(ws);
    const d = lane.desktop;
    const owns = d !== null && lane.session.owner() === who;
    if (msg.type === "capture:viewRect") {
      if (owns) d!.viewRect(who, { x: msg.x as number, y: msg.y as number, w: msg.w as number, h: msg.h as number, ...(msg.canvas === true ? { canvas: true } : {}) });
      return;
    }
    const type = DESKTOP_REPLY_TYPE[msg.type]!;
    if (!owns) return send(ws, { type, ref, ok: false, ...failure("notOwner") });
    const view = d!;
    let controller: AbortController | null = null;
    let body: Body;
    try {
      switch (msg.type) {
        case "capture:navigate": {
          if (typeof msg.url !== "string") throw new CaptureError("convert");
          const r = await view.navigate(who, msg.url);
          body = r.ok ? { ok: true, ...navigationIdOf(r) } : { ok: false, blocked: r.blocked };
          break;
        }
        case "capture:nav": {
          if (!CAPTURE_NAV_OPS.includes(msg.op as CaptureNavOp)) throw new CaptureError("convert");
          view.nav(who, msg.op as CaptureNavOp);
          body = { ok: true };
          break;
        }
        case "capture:pick": {
          const prev = picks.get(ws);
          if (prev && !prev.controller.signal.aborted) throw new CaptureError("busy");
          controller = new AbortController();
          const entry = { ref, controller };
          picks.set(ws, entry);
          try {
            const label = await view.pick(who, controller.signal);
            const keys = view.pickedKeys?.();
            body = { ok: true, label, path: view.pickedPath(), ...(keys?.length ? { keys } : {}), ...(view.view().inspection ?? {}) };
          } finally {
            if (picks.get(ws) === entry) picks.delete(ws);
          }
          break;
        }
        case "capture:zoom": {
          if (!isPreviewZoom(msg.mode) || !view.zoom) throw new CaptureError("convert");
          await view.zoom(who, msg.mode);
          body = { ok: true };
          break;
        }
        case "capture:device": {
          if (!isWebDevice(msg.device)) throw new CaptureError("convert");
          await view.device(who, msg.device);
          body = { ok: true };
          break;
        }
        case "capture:openFolder": {
          const r = await view.openFolder(who);
          body = { ok: r.ok === true, ...(r.ok === true && typeof r.label === "string" ? { label: r.label } : {}) };
          break;
        }
      }
    } catch (err) {
      body = { ok: false, ...captureFailureOf(err, controller?.signal.aborted === true) };
    }
    send(ws, { type, ref, ...body });
  }

  /** Navegador integrado: búsqueda, «Elemento padre» e historial (campo a campo). */
  async function handleBrowser(ws: WebSocket, who: symbol, msg: Msg & { type: BrowserCaptureMessageType }, ref: string | null): Promise<void> {
    const type = BROWSER_REPLY_TYPE[msg.type];
    const browserHistory = historyFor(ws);
    const entries = () => browserHistory?.list() ?? [];
    if (msg.type === "capture:history") return send(ws, { type, ref, ok: true, entries: entries() });
    if (msg.type === "capture:historyDelete") {
      const all = msg.all === true;
      const id = msg.id;
      if (!all && (typeof id !== "string" || !HISTORY_ID.test(id))) return send(ws, { type, ref, ok: false, ...failure("convert"), entries: entries() });
      if (all) browserHistory?.clear();
      else browserHistory?.remove(id as string);
      if (nativeHistory && browserHistory === nativeHistory) {
        try { await nativeHistory.flush(); }
        catch { return send(ws, { type, ref, ok: false, ...failure("convert"), entries: entries() }); }
      }
      return send(ws, { type, ref, ok: true, entries: entries() });
    }
    const lane = laneOf(ws);
    const view = lane.desktop;
    if (view === null || lane.session.owner() !== who) return send(ws, { type, ref, ok: false, ...failure("notOwner") });
    let body: Body;
    try {
      if (msg.type === "capture:search") {
        const query = cleanQuery(msg.query);
        if (!query) throw new CaptureError("convert");
        // La URL la construye el servidor con el buscador de los ajustes: el cliente solo manda el texto.
        const url = searchUrl(settings.get().engine, query);
        // `searchUrl` ya recorta el texto para que la URL quepa; nunca se registra algo que no se puede abrir.
        if (!url || url.length > DESKTOP_CAPTURE_LIMITS.urlChars) throw new CaptureError("convert");
        const r = await view.navigate(who, url);
        if (r.ok && view.owner() === who && canRecord(ws)) browserHistory?.addSearch(browserHistory === nativeHistory ? msg.query : query);
        body = r.ok ? { ok: true, ...navigationIdOf(r) } : { ok: false, blocked: r.blocked };
      } else if (msg.action === "clear" && view.clearInspection) {
        view.clearInspection(who);
        body = { ok: true, cleared: true };
      } else if (msg.action === "children" && view.inspectChildren && isInspectionKey(msg.targetKey)) {
        body = { ok: true, children: await view.inspectChildren(who, msg.targetKey) };
      } else {
        if (msg.action !== undefined && !(msg.action === "body" && view.inspectBody)) throw new CaptureError("convert");
        const levels = msg.levels === undefined ? 1 : msg.levels;
        if (typeof levels !== "number" || !Number.isSafeInteger(levels) || levels < 1 || levels > DESKTOP_CAPTURE_LIMITS.pathDepth) throw new CaptureError("convert");
        if (msg.targetKey !== undefined && !isInspectionKey(msg.targetKey)) throw new CaptureError("convert");
        const label = msg.action === "body" ? await view.inspectBody!(who) : await view.pickParent(who, levels, msg.targetKey);
        const keys = view.pickedKeys?.();
        body = { ok: true, label, path: view.pickedPath(), ...(keys?.length ? { keys } : {}), ...(view.view().inspection ?? {}) };
      }
    } catch (err) {
      body = { ok: false, ...captureFailureOf(err) };
    }
    send(ws, { type, ref, ...body });
  }

  async function handleCapture(ws: WebSocket, msg: Msg, rejected?: () => void): Promise<void> {
    if (isBrowserCaptureMessageType(msg.type)) return handleBrowser(ws, identityOf(ws), msg as Msg & { type: BrowserCaptureMessageType }, refOf(msg.ref));
    if (isDesktopCaptureMessageType(msg.type)) return handleDesktop(ws, identityOf(ws), msg as Msg & { type: DesktopCaptureMessageType }, refOf(msg.ref));
    if (!isCaptureMessageType(msg.type)) return;
    const ref = refOf(msg.ref);
    const who = identityOf(ws);
    const lane = msg.type === "capture:open" ? pickLane(ws) : laneOf(ws);
    const session = lane.session;
    switch (msg.type) {
      case "capture:open": {
        // Frame web del lienzo (`embedded: true`): solo la vista integrada. Sin puente no se abre Chrome aparte ni se
        // suelta lo que este socket tuviera abierto; el editor lo dice y ofrece la captura guardada.
        if (msg.embedded === true && lane !== desktopLane) return send(ws, { type: "capture:opened", ref, ok: false, ...failure("noEmbed") });
        const attempt = Symbol("open");
        opening.set(ws, attempt);
        // La fuente se fija al abrir: si antes este socket era dueño en la otra, la suelta.
        if (chosen.get(ws) !== lane) discardPending(ws);
        const prev = chosen.get(ws);
        if (prev && prev !== lane) await prev.session.release(who).catch(() => {});
        if (opening.get(ws) !== attempt) return send(ws, { type: "capture:opened", ref, ok: false, ...failure("canceled") });
        if (session.owner() !== who) {
          dropThrottle(who);
          if (nativeHistory && isNative(ws) && !settings.get().remember) temporary.add(ws);
          else temporary.delete(ws);
        }
        if (desktopLane) chosen.set(ws, lane);
        let body: Body;
        try {
          await session.open(who);
          body = { ok: true };
        } catch (err) {
          body = { ok: false, ...captureFailureOf(err) };
        }
        if (opening.get(ws) !== attempt) return send(ws, { type: "capture:opened", ref, ok: false, ...failure("canceled") });
        opening.delete(ws);
        // Un ACK sin fuente hacía aparecer la barra de Chrome durante los 250 ms de agrupación.
        if (body.ok && lane.desktop && session.owner() === who) {
          // Un frame web abre su propia dirección: ni carga la última visita ni gasta la restauración del panel.
          if (restorePending && msg.embedded !== true) {
            restorePending = false;
            const url = settings.get().remember && nativeHistory?.lastVisit();
            if (url && session.view().url === null) {
              // Solo al abrir el panel por primera vez. La navegación normal revalida la red y admite cancelación.
              void lane.desktop.navigate(who, url).catch(() => {});
            }
          }
          pushState(who, session.view(), lane, true);
        }
        // El renderer nativo sin vista integrada (sin puente) usa Chrome con ventana, con aviso.
        const notice = body.ok && desktopLane && lane === headedLane && isNative(ws) ? { notice: CAPTURE_EMBED_UNAVAILABLE } : {};
        send(ws, { type: "capture:opened", ref, ...body, ...notice });
        // El lote de cada toma valida un árbol de miles de nodos. Con el esquema compilado ese tramo baja y no se
        // degrada entre tomas (Node 26: de ≈ 5 a ≈ 10 ms tras la cuarta captura con el parser interpretado; ver
        // performance.md). Compilar cuesta ≈ 25 ms una sola vez: se hace al abrir, tras el ACK, y nunca dentro de una toma.
        if (body.ok) setTimeout(ensureCompiledNodeSchema, 0);
        // Primer estado al nuevo dueño sin esperar al siguiente cambio de la sesión.
        if (body.ok && !lane.desktop && session.owner() === who) pushState(who, session.view(), lane);
        return;
      }
      case "capture:close": {
        opening.delete(ws);
        // Solo el dueño: otro socket no toca la sesión.
        if (session.owner() !== who) return send(ws, { type: "capture:closed", ref, ok: false, ...failure("notOwner") });
        let body: Body;
        try {
          discardPending(ws, "canceled");
          dropThrottle(who);
          running.get(ws)?.controller.abort(userCancel());
          await session.close(who);
          body = { ok: true };
        } catch (err) {
          body = { ok: false, ...captureFailureOf(err) };
        }
        return send(ws, { type: "capture:closed", ref, ...body });
      }
      case "capture:recover": {
        pruneReceipts();
        const entry = validOperation(msg.operationId) ? receipts.get(msg.operationId) : undefined;
        let result: Body = unknown();
        if (entry && (entry.owner === who || !sockets.has(entry.owner)) && entry.token === msg.receipt && sameTarget(targetOf(ws), entry.target)) {
          const outcome = await entry.outcome;
          if (sameTarget(targetOf(ws), entry.target)) result = outcome;
        }
        return send(ws, { type: "capture:done", ref, ...result });
      }
      case "capture:decide":
        return decidePage(ws, who, msg, ref);
      case "capture:take":
        return take(ws, who, msg, ref, rejected);
      case "capture:cancel": {
        // También cancela «Elegir elemento» (F4-T4) con su `ref`.
        const pickEntry = picks.get(ws);
        if (pickEntry && pickEntry.ref === ref) pickEntry.controller.abort(userCancel());
        if (pendingPages.get(ws)?.ref === ref) discardPending(ws, "canceled");
        const entry = running.get(ws);
        if (!entry || entry.ref !== ref) return;
        // Solo aborta: la entrada la borra el `finally` de `take` cuando la sesión termina.
        entry.controller.abort(userCancel());
        return;
      }
      case "capture:settings": {
        const v = session.view();
        return send(ws, {
          type: "capture:settings",
          ref,
          ok: true,
          settings: settingsBody(settings.get()),
          browserOpen: v.state === "open" || v.state === "opening",
        });
      }
      case "capture:saveSettings": {
        const v = session.view();
        const browserOpen = v.state === "open" || v.state === "opening";
        const current = () => settingsBody(settings.get());
        // Campo a campo: `remember` booleano y `engine` de la lista cerrada; al menos uno.
        const patch: { remember?: boolean; engine?: string } = {};
        if (msg.remember !== undefined) {
          if (typeof msg.remember !== "boolean") return send(ws, { type: "capture:settings", ref, ok: false, error: CAPTURE_SETTINGS_INVALID, settings: current(), browserOpen });
          patch.remember = msg.remember;
        }
        if (msg.engine !== undefined) {
          if (!isSearchEngine(msg.engine)) return send(ws, { type: "capture:settings", ref, ok: false, error: CAPTURE_SETTINGS_INVALID, settings: current(), browserOpen });
          patch.engine = msg.engine;
        }
        if (patch.remember === undefined && patch.engine === undefined) return send(ws, { type: "capture:settings", ref, ok: false, error: CAPTURE_SETTINGS_INVALID, settings: current(), browserOpen });
        try {
          const saved = await settings.update(patch);
          if (patch.remember !== undefined) {
            if (!saved.remember) {
              restorePending = false;
              desktopLane?.desktop?.discardParked?.();
            }
            await nativeHistory?.setRemember(saved.remember);
          }
          return send(ws, { type: "capture:settings", ref, ok: true, settings: settingsBody(saved), browserOpen });
        } catch (err) {
          return send(ws, { type: "capture:settings", ref, ok: false, error: settingsError(err), settings: current(), browserOpen });
        }
      }
      case "capture:clearData": {
        // «Cerrar sesión y borrar datos» borra las DOS fuentes (revisión de seguridad de la parte 1): el perfil de
        // Chrome con ventana (+ `capture-last.json`) y, con puente, la partición de la vista integrada. Con un dueño
        // vivo que no es este socket en cualquiera de ellas, no se borra nada.
        for (const l of lanes) {
          const current = l.session.owner();
          if (current !== null && current !== who && sockets.has(current)) return send(ws, { type: "capture:cleared", ref, ok: false, ...failure("otherOwner") });
        }
        opening.delete(ws);
        restorePending = false;
        dropThrottle(who);
        lastVisit.clear();
        running.get(ws)?.controller.abort(userCancel());
        for (const socket of pendingPages.keys()) discardPending(socket, "canceled");
        receipts.clear();
        // Se intentan todas aunque una falle; si alguna falla, `ok: false` con el primer error.
        let body: Body = { ok: true };
        for (const l of lanes) {
          const current = l.session.owner();
          try {
            await l.session.clearData(current === who ? who : null);
          } catch (err) {
            if (body.ok === true) body = { ok: false, ...captureFailureOf(err) };
          }
        }
        // El historial del navegador integrado también es dato del navegador de captura: se borra con lo demás.
        history?.clear();
        if (nativeHistory) {
          nativeHistory.clear();
          try { await nativeHistory.flush(); }
          catch { if (body.ok) body = { ok: false, ...failure("convert") }; }
        }
        return send(ws, { type: "capture:cleared", ref, ...body });
      }
    }
  }
  return Object.assign(handleCapture, {
    targetChanged() {
      for (const [ws, p] of pendingPages) {
        if (!sameTarget(targetOf(ws), p.target)) discardPending(ws);
      }
    },
  });
}

export type CaptureMessageHandler = ReturnType<typeof createCaptureMessageHandler>;
