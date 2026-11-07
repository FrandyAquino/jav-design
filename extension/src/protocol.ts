/**
 * Mensajes entre el webview (shell con nonce) y la extensión. Puro: lo prueban `tests/extension/` con node:test.
 *
 * El webview solo puede decir tres cosas: «listo» (con sus orígenes reales), «guardar» (atajo reenviado por el
 * editor enmarcado) y «el marco falló». La extensión solo contesta «carga» o «error». Nada lleva URLs, rutas ni
 * órdenes arbitrarias; todo lleva el token de la vista y se descarta si no cuadra o pesa demasiado.
 */
import { frameOriginsOf } from "../../src/server/ide/framePolicy.ts";

/** Tope del JSON de un mensaje del webview (un `ready` con 8 ancestros cabe de sobra). */
export const MAX_WEBVIEW_MESSAGE = 4096;
const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;

export type WebviewMessage =
  | { type: "ready"; origins: string[] }
  | { type: "save" }
  | { type: "frame-error" };

export type Rejection = "size" | "shape" | "token" | "origins";

export function isViewToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN_RE.test(value);
}

/** Valida un mensaje del webview contra el token de esa vista. */
export function parseWebviewMessage(raw: unknown, token: string): { ok: true; message: WebviewMessage } | { ok: false; reason: Rejection } {
  let size: number;
  try {
    size = JSON.stringify(raw)?.length ?? 0;
  } catch {
    return { ok: false, reason: "shape" };
  }
  if (size > MAX_WEBVIEW_MESSAGE) return { ok: false, reason: "size" };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "shape" };
  const m = raw as Record<string, unknown>;
  if (typeof m.token !== "string" || m.token !== token) return { ok: false, reason: "token" };
  const keys = Object.keys(m).sort().join(",");
  switch (m.type) {
    case "ready": {
      if (keys !== "ancestors,origin,token,type") return { ok: false, reason: "shape" };
      const origins = frameOriginsOf(m.origin, m.ancestors);
      return origins ? { ok: true, message: { type: "ready", origins } } : { ok: false, reason: "origins" };
    }
    case "save":
    case "frame-error":
      return keys === "token,type" ? { ok: true, message: { type: m.type } } : { ok: false, reason: "shape" };
    default:
      return { ok: false, reason: "shape" };
  }
}

/** Unión estable de los orígenes de las vistas de un documento (lo que va a `frame-ancestors`). */
export function unionOrigins(views: Iterable<readonly string[]>): string[] {
  const out = new Set<string>();
  for (const list of views) for (const origin of list) out.add(origin);
  return [...out].sort();
}
