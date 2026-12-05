// Pestañas del navegador de captura (spec 066 · F2-T7): registro, pestaña objetivo, URL que ve la barra y la de
// `capture-last.json`. Sin CDP ni disco: `headedSource.ts` lo conecta.
//
// Pestaña objetivo = **la última activada que siga en pie**. «Activada» = adjuntada (pestaña nueva) o con
// foco/interacción **de confianza** (`event.isTrusted`) notificados desde el mundo aislado (`FOCUS_SCRIPT` por el
// binding `CAPTURE_FOCUS_BINDING`, que la página no ve). Navegar (`Target.targetInfoChanged`) solo activa si la pestaña
// ya es la objetivo o tuvo interacción de confianza hace menos de `NAV_TRUST_MS`: una pestaña de fondo que se
// redirige sola (`location.replace`, refresco) no roba el objetivo. Nunca `document.visibilityState`: con la ventana
// tapada por el editor, macOS deja todas las pestañas en `hidden`.
import { LIVE_CAPTURE_LIMITS } from "../../core/editorProtocol.ts";

/** Binding del mundo aislado que avisa de foco o interacción en una pestaña (la carga útil se ignora). */
export const CAPTURE_FOCUS_BINDING = "__javCaptureFocus";
/** Mundo aislado del aviso de foco (distinto del de la extracción). */
export const CAPTURE_FOCUS_WORLD = "jav-capture-focus";

/**
 * Corre en el mundo aislado: comparte el DOM pero no las globales de la página, que no ve ni el binding ni los
 * oyentes. Solo escucha (fase de captura, pasivo): ni scroll, ni foco, ni cambios en el DOM. Como mucho un aviso
 * cada 250 ms.
 */
export const FOCUS_SCRIPT = `(function () {
  var b = globalThis.${CAPTURE_FOCUS_BINDING};
  if (typeof b !== "function") return;
  var last = 0;
  function ping(e) {
    if (!e || e.isTrusted !== true) return;
    var t = Date.now(); if (t - last < 250) return; last = t; try { b(""); } catch (x) {}
  }
  var o = { capture: true, passive: true };
  addEventListener("focus", ping, o);
  addEventListener("pointerdown", ping, o);
  addEventListener("keydown", ping, o);
})();`;

/** Ventana tras una interacción de confianza en la que navegar todavía activa la pestaña. */
export const NAV_TRUST_MS = 10_000;

/** Tope de la URL que se guarda en `capture-last.json` (origen + ruta). */
export const LAST_URL_MAX_CHARS = 2048;

const HTTP_PROTOCOLS = new Set(["http:", "https:"]);

function parseHttp(raw: unknown): URL | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 8192) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  return HTTP_PROTOCOLS.has(url.protocol) ? url : null;
}

export type TabScheme = "blank" | "http" | "other";

/** `about:blank` (o vacío) → `blank`; http(s) → `http`; cualquier otro esquema → `other`. */
export function schemeOf(raw: string): TabScheme {
  if (raw === "" || raw === "about:blank") return "blank";
  return parseHttp(raw) ? "http" : "other";
}

/** `host + ruta` para la barra (≤ `urlChars`), nunca query, fragmento ni credenciales; `null` fuera de http(s). */
export function viewUrlOf(raw: string): string | null {
  const url = parseHttp(raw);
  if (!url) return null;
  return `${url.host}${url.pathname}`.slice(0, LIVE_CAPTURE_LIMITS.urlChars);
}

/** Host de la pestaña (para el nombre de la captura y `origin`); `""` fuera de http(s). */
export function hostOf(raw: string): string {
  return parseHttp(raw)?.hostname ?? "";
}

/** `origin + ruta` (sin query, fragmento ni credenciales) para `capture-last.json`; `null` si no vale. */
export function lastUrlOf(raw: unknown): string | null {
  const url = parseHttp(raw);
  if (!url || url.username || url.password) return null;
  const out = `${url.origin}${url.pathname}`;
  return out.length <= LAST_URL_MAX_CHARS ? out : null;
}

export interface CaptureTab<C> {
  targetId: string;
  sessionId: string;
  url: string;
  /** Orden de la última activación (mayor = más reciente). */
  active: number;
  /** Instante (reloj del registro) de la última interacción de confianza; `-Infinity` si nunca. */
  trusted: number;
  /** Recogida de recursos de la pestaña (`liveResources`), creada al adjuntarla. */
  collector: Promise<C | null>;
}

export interface TabRegistry<C> {
  add(tab: Omit<CaptureTab<C>, "active" | "trusted">): CaptureTab<C>;
  /** Quita la pestaña; devuelve la que había (para liberar su recogida). */
  remove(targetId: string): CaptureTab<C> | undefined;
  bySession(sessionId: string): CaptureTab<C> | undefined;
  byTarget(targetId: string): CaptureTab<C> | undefined;
  /**
   * Cambio de URL. Devuelve si la URL cambió; solo activa la pestaña si ya era la objetivo o tuvo interacción de
   * confianza hace ≤ `NAV_TRUST_MS`.
   */
  navigated(targetId: string, url: string): boolean;
  /** Foco o interacción de confianza (el aviso del mundo aislado): la activa y abre la ventana de `NAV_TRUST_MS`. */
  activate(targetId: string): void;
  /** La última activada que siga en pie. */
  target(): CaptureTab<C> | null;
  size(): number;
  all(): CaptureTab<C>[];
  clear(): void;
}

/** `now` inyectable (pruebas); por defecto `Date.now`. */
export function createTabRegistry<C>(now: () => number = Date.now): TabRegistry<C> {
  const tabs = new Map<string, CaptureTab<C>>();
  let seq = 0;
  const target = (): CaptureTab<C> | null => {
    let best: CaptureTab<C> | null = null;
    for (const t of tabs.values()) if (!best || t.active > best.active) best = t;
    return best;
  };
  return {
    add(tab) {
      const full = { ...tab, active: ++seq, trusted: Number.NEGATIVE_INFINITY };
      tabs.set(tab.targetId, full);
      return full;
    },
    remove(targetId) {
      const tab = tabs.get(targetId);
      tabs.delete(targetId);
      return tab;
    },
    bySession(sessionId) {
      for (const t of tabs.values()) if (t.sessionId === sessionId) return t;
      return undefined;
    },
    byTarget: (targetId) => tabs.get(targetId),
    navigated(targetId, url) {
      const tab = tabs.get(targetId);
      if (!tab || tab.url === url) return false;
      tab.url = url;
      if (target() !== tab && now() - tab.trusted <= NAV_TRUST_MS) tab.active = ++seq;
      return true;
    },
    activate(targetId) {
      const tab = tabs.get(targetId);
      if (!tab) return;
      tab.active = ++seq;
      tab.trusted = now();
    },
    target,
    size: () => tabs.size,
    all: () => [...tabs.values()],
    clear: () => tabs.clear(),
  };
}
