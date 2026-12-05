import type { WebSocket } from "ws";
import {
  CAPTURE_BLOCK_KINDS,
  CAPTURE_BROWSER_STATES,
  CAPTURE_DELAYS,
  CAPTURE_REGIONS,
  LIVE_CAPTURE_LIMITS,
  CAPTURE_COMPONENTIZE_DEFAULT,
  refOf,
  type CaptureDelay,
  type CaptureErrorCode,
  type CaptureRegionKind,
} from "../../core/editorProtocol.ts";
import { CAPTURE_RESULT_KEYS, captureFailureOf, type CaptureRpc, type CaptureTarget } from "../api/captureRpc.ts";
import { CAPTURE_SETTINGS_INVALID, CAPTURE_SETTINGS_SAVE_FAILED, CaptureSettingsError, type LiveCaptureSettings } from "../web/captureSettings.ts";
import { CaptureError, type CaptureView, type LiveCaptureSession } from "../web/captureSource.ts";

/**
 * «Capturar web» por el WS del editor (spec 066 · fase 2, F2-T9; C8). Único canal de la captura en vivo: no hay
 * método en el objeto `rpc` de `POST /api/rpc`, herramienta MCP ni entrada en `core/agents/tools.ts` (D12).
 *
 * - Campo a campo: de cada mensaje solo se leen `ref`, `region`, `delayMs`, `componentize` (F3-T6) y `remember`. `agent`, `chat`, `docId`,
 *   `group`, `parentId`, `x`, `y`, `selector` o `url` del cliente nunca llegan a la captura; firma «Tú» (la pone
 *   `captureRpc`) y el destino lo fija `targetOf(ws)` en el momento de `take`.
 * - Dueño por socket: un `Symbol` por socket (`WeakMap`). La sesión entrega `onView` a todos sus oyentes con la
 *   URL de la pestaña: aquí se filtra para que **solo el socket dueño** reciba `capture:state`, agrupado a ≤ 4/s.
 * - Cerrar el socket cancela su captura en curso y llama a `session.release` (cierra el navegador si era el dueño).
 * - Errores: solo los textos fijos de `captureCopy` (vía `captureFailureOf`) o de `captureSettings`; nunca el
 *   `message` de Chrome, del worker, de la sesión ni del lote.
 */

export const CAPTURE_MESSAGE_TYPES = Object.freeze([
  "capture:open",
  "capture:close",
  "capture:take",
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
  "capture:cancel": null,
  "capture:settings": "capture:settings",
  "capture:saveSettings": "capture:settings",
  "capture:clearData": "capture:cleared",
});

export const isCaptureMessageType = (t: unknown): t is CaptureMessageType =>
  typeof t === "string" && (CAPTURE_MESSAGE_TYPES as readonly string[]).includes(t);

export interface CaptureMessageDeps {
  /** `createCaptureRpc(...)`. */
  capture: Pick<CaptureRpc, "take">;
  session: Pick<LiveCaptureSession, "view" | "owner" | "open" | "close" | "release" | "clearData" | "onView">;
  settings: Pick<LiveCaptureSettings, "get" | "update">;
  /** Documento y página del socket en el momento de `take` (`store.active` y su página en `hub.humans`, o la activa). */
  targetOf(ws: WebSocket): CaptureTarget | Promise<CaptureTarget>;
  /** Reloj y temporizador del agrupado de `capture:state` (inyectables en pruebas). */
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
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
  const type = isCaptureMessageType(msg.type) ? REPLY_TYPE[msg.type] : null;
  if (type) send(ws, { type, ref: refOf(msg.ref), ok: false, ...failure("disabled") });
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
  return { type: "capture:state", state, url, ...(blocked ? { blocked } : {}) };
}

/** Resumen de `capture:done`: exactamente `CAPTURE_RESULT_KEYS` (cifras y nombres de Jav, sin texto de la página). */
function summaryOf(result: unknown): Body {
  const src = (result ?? {}) as Record<string, unknown>;
  const out: Body = {};
  for (const key of CAPTURE_RESULT_KEYS) out[key] = src[key];
  return out;
}

const settingsError = (err: unknown) => (err instanceof CaptureSettingsError ? err.message : CAPTURE_SETTINGS_SAVE_FAILED);

export function createCaptureMessageHandler(deps: CaptureMessageDeps) {
  const { capture, session, settings, targetOf } = deps;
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
    if (!ws || session.owner() !== who) return;
    t.last = now();
    t.lastKey = JSON.stringify(body);
    send(ws, body);
  };
  const pushState = (who: symbol, view: CaptureView) => {
    const body = captureStateMessage(view);
    let t = throttles.get(who);
    if (!t) {
      t = { last: -Infinity, timer: null, pending: null, lastKey: "" };
      throttles.set(who, t);
    }
    if (t.timer === null && JSON.stringify(body) === t.lastKey) return;
    t.pending = body;
    if (t.timer !== null) return;
    const wait = t.last + LIVE_CAPTURE_LIMITS.stateMinMs - now();
    if (wait <= 0) return deliver(who);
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

  // Un único oyente de la sesión: lo que entrega (con la URL de la pestaña) se filtra aquí por dueño.
  session.onView((v) => {
    const who = session.owner();
    if (who !== null && sockets.has(who)) pushState(who, v);
  });

  function identityOf(ws: WebSocket): symbol {
    let who = owners.get(ws);
    if (who) return who;
    who = Symbol("capture-owner");
    owners.set(ws, who);
    sockets.set(who, ws);
    const id = who;
    ws.once("close", () => {
      sockets.delete(id);
      dropThrottle(id);
      // Solo aborta: el `finally` de `take` borra la entrada cuando la sesión termina de verdad.
      running.get(ws)?.controller.abort(new CaptureError("disconnected"));
      // Socket muerto: si era el dueño, el servidor cierra el navegador (idempotente).
      void Promise.resolve()
        .then(() => session.release(id))
        .catch(() => {});
    });
    return who;
  }

  async function take(ws: WebSocket, who: symbol, msg: Msg, ref: string | null) {
    const reply = (body: Body) => send(ws, { type: "capture:done", ref, ...body });
    const region = msg.region as CaptureRegionKind;
    const delayMs = msg.delayMs as CaptureDelay;
    // F3-T6: booleano o ausente (= true, D7); cualquier otra cosa se rechaza como una región fuera de lista.
    const componentize = msg.componentize === undefined ? CAPTURE_COMPONENTIZE_DEFAULT : msg.componentize;
    // Solo el dueño captura (C8): desde otro socket no hace nada, ni responde (su barra no tiene navegador).
    if (session.owner() !== who) return;
    // Fuera de las listas: rechazo sin tocar la sesión ni el documento.
    if (!CAPTURE_REGIONS.includes(region) || !CAPTURE_DELAYS.includes(delayMs) || typeof componentize !== "boolean") return reply({ ok: false, ...failure("convert") });
    // Una captura viva (no cancelada) en este socket: `busy`.
    const prev = running.get(ws);
    if (prev && !prev.controller.signal.aborted) return reply({ ok: false, ...failure("busy") });
    // Se registra ya, antes de esperar a la anterior cancelada: así `capture:cancel` con este ref (o cerrar el socket)
    // la encuentra y la aborta durante la espera, y otra `take` del mismo socket responde `busy`.
    const controller = new AbortController();
    let settle: () => void = () => {};
    const entry: Running = { ref, controller, done: new Promise<void>((r) => (settle = r)) };
    running.set(ws, entry);
    const { signal } = controller;
    const live = () => !signal.aborted && running.get(ws) === entry;
    let body: Body;
    try {
      // La anterior ya cancelada que aún no ha terminado: se espera (sin `busy` falso ni dos `take` a la vez).
      if (prev) await prev.done;
      if (signal.aborted) throw signal.reason;
      // Mientras se esperaba, el socket pudo cerrarse o dejar de ser el dueño: sin respuesta.
      if (!sockets.has(who) || session.owner() !== who) return;
      // Destino fijado ahora (documento y página del socket dueño) y para toda la captura.
      const target = await targetOf(ws);
      const result = await capture.take(who, { region, delayMs, componentize }, { docId: target.docId, pageId: target.pageId }, {
        signal,
        onCountdown: (seconds) => {
          if (live()) send(ws, { type: "capture:countdown", ref, seconds });
        },
        onGhost: (g) => {
          if (live()) send(ws, { type: "capture:ghost", ref, x: g.x, y: g.y, w: g.w, h: g.h, data: g.data });
        },
        onStep: (step) => {
          if (live()) send(ws, { type: "capture:progress", ref, step });
        },
      });
      body = { ok: true, ...summaryOf(result) };
    } catch (err) {
      body = { ok: false, ...captureFailureOf(err, signal.aborted) };
    } finally {
      if (running.get(ws) === entry) running.delete(ws);
      settle();
    }
    reply(body);
  }

  return async function handleCapture(ws: WebSocket, msg: Msg): Promise<void> {
    if (!isCaptureMessageType(msg.type)) return;
    const ref = refOf(msg.ref);
    const who = identityOf(ws);
    switch (msg.type) {
      case "capture:open": {
        let body: Body;
        try {
          await session.open(who);
          body = { ok: true };
        } catch (err) {
          body = { ok: false, ...captureFailureOf(err) };
        }
        send(ws, { type: "capture:opened", ref, ...body });
        // Primer estado al nuevo dueño sin esperar al siguiente cambio de la sesión.
        if (body.ok && session.owner() === who) pushState(who, session.view());
        return;
      }
      case "capture:close": {
        // Solo el dueño: otro socket no toca la sesión.
        if (session.owner() !== who) return send(ws, { type: "capture:closed", ref, ok: false, ...failure("notOwner") });
        let body: Body;
        try {
          await session.close(who);
          body = { ok: true };
        } catch (err) {
          body = { ok: false, ...captureFailureOf(err) };
        }
        return send(ws, { type: "capture:closed", ref, ...body });
      }
      case "capture:take":
        return take(ws, who, msg, ref);
      case "capture:cancel": {
        const entry = running.get(ws);
        if (!entry || entry.ref !== ref) return;
        // Solo aborta: la entrada la borra el `finally` de `take` cuando la sesión termina.
        entry.controller.abort(new CaptureError("canceled"));
        return;
      }
      case "capture:settings": {
        const v = session.view();
        return send(ws, {
          type: "capture:settings",
          ref,
          ok: true,
          settings: { remember: settings.get().remember === true },
          browserOpen: v.state === "open" || v.state === "opening",
        });
      }
      case "capture:saveSettings": {
        const remember = msg.remember;
        const v = session.view();
        const browserOpen = v.state === "open" || v.state === "opening";
        const current = () => ({ remember: settings.get().remember === true });
        if (typeof remember !== "boolean") return send(ws, { type: "capture:settings", ref, ok: false, error: CAPTURE_SETTINGS_INVALID, settings: current(), browserOpen });
        try {
          const saved = await settings.update({ remember });
          return send(ws, { type: "capture:settings", ref, ok: true, settings: { remember: saved.remember === true }, browserOpen });
        } catch (err) {
          return send(ws, { type: "capture:settings", ref, ok: false, error: settingsError(err), settings: current(), browserOpen });
        }
      }
      case "capture:clearData": {
        const current = session.owner();
        // Con un dueño vivo que no es este socket, no se borra nada.
        if (current !== null && current !== who && sockets.has(current)) return send(ws, { type: "capture:cleared", ref, ok: false, ...failure("otherOwner") });
        let body: Body;
        try {
          await session.clearData(current === who ? who : null);
          body = { ok: true };
        } catch (err) {
          body = { ok: false, ...captureFailureOf(err) };
        }
        return send(ws, { type: "capture:cleared", ref, ...body });
      }
    }
  };
}

export type CaptureMessageHandler = ReturnType<typeof createCaptureMessageHandler>;
