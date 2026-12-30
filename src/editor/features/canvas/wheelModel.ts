// Quién recibe cada evento de rueda en el lienzo (spec 017 · D5). Puro: el
// componente lee la cadena de frames con scroll bajo el puntero y aplica el plan.

import type { ScrollAxis } from "../../../core/model/overflow.ts";

/** Ejes en los que un frame hace scroll (mismo valor que `data-jav-scroll`). */
export type { ScrollAxis };

/** Un frame con scroll bajo el puntero, medido en px de contenido (sin zoom). */
export interface Scroller {
  id: string;
  axis: ScrollAxis;
  left: number;
  top: number;
  maxLeft: number;
  maxTop: number;
}

export interface WheelInput {
  mode: "design" | "interact";
  /** ⌘ o Ctrl (incluido el pellizco del trackpad, que llega como Ctrl). */
  zoomKey: boolean;
  alt: boolean;
  shift: boolean;
  /** Px de pantalla, ya normalizados con `normalizeDelta`. */
  dx: number;
  dy: number;
  zoom: number;
  /** Frames con scroll bajo el puntero, de dentro afuera. */
  chain: Scroller[];
  latch: { id: string; at: number } | null;
  now: number;
}

export type WheelPlan =
  | { kind: "zoom" }
  | { kind: "pan"; dx: number; dy: number }
  | { kind: "scroll"; id: string; left: number; top: number }
  | { kind: "none" };

export type Latch = { id: string; at: number };

/** Entre dos eventos de un mismo gesto (incluida la inercia del trackpad) pasan menos de esto. */
export const LATCH_MS = 150;

/**
 * Enganche del lienzo: un gesto que empezó como pan sigue siendo pan aunque, al
 * moverse la cámara, un frame con scroll quede bajo el puntero. No es un id de nodo.
 */
export const CANVAS_LATCH = "@canvas";

const LINE_PX = 16;
const PAGE_PX = 800;

/** `deltaMode` 1 (líneas) × 16 y 2 (páginas) × 800. Mayús sin `deltaX` → horizontal (ratones de Windows). */
export function normalizeDelta(e: { deltaX: number; deltaY: number; deltaMode: number }, shift: boolean): { dx: number; dy: number } {
  const k = e.deltaMode === 1 ? LINE_PX : e.deltaMode === 2 ? PAGE_PX : 1;
  const dx = e.deltaX * k;
  const dy = e.deltaY * k;
  if (shift && dx === 0) return { dx: dy, dy: 0 };
  return { dx, dy };
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), Math.max(max, 0));

/** Posición tras aplicar el delta en los ejes permitidos, o null si no se movería. */
function scrollTarget(s: Scroller, dx: number, dy: number, zoom: number): { left: number; top: number } | null {
  const z = zoom > 0 ? zoom : 1;
  const left = s.axis === "y" ? s.left : clamp(round2(s.left + dx / z), s.maxLeft);
  const top = s.axis === "x" ? s.top : clamp(round2(s.top + dy / z), s.maxTop);
  return left === s.left && top === s.top ? null : { left, top };
}

export function wheelPlan(i: WheelInput): { plan: WheelPlan; latch: Latch | null } {
  // 1. ⌘/Ctrl gana siempre, también sobre un frame con scroll.
  if (i.zoomKey) return { plan: { kind: "zoom" }, latch: null };
  const pan: WheelPlan = { kind: "pan", dx: i.dx, dy: i.dy };
  // 2. En diseño la rueda es pan; ⌥ + rueda desplaza un frame.
  if (i.mode !== "interact" && !i.alt) return { plan: pan, latch: null };

  // 3. Gesto en curso: sigue siendo de quien lo empezó. El enganche se renueva en
  // cada evento para que la inercia no se cuele al lienzo al llegar al borde.
  const latch = i.latch && i.now - i.latch.at < LATCH_MS ? i.latch : null;
  if (latch) {
    if (latch.id === CANVAS_LATCH) return { plan: pan, latch: { id: CANVAS_LATCH, at: i.now } };
    const s = i.chain.find((c) => c.id === latch.id);
    if (s) {
      const t = scrollTarget(s, i.dx, i.dy, i.zoom);
      return { plan: t ? { kind: "scroll", id: s.id, ...t } : { kind: "none" }, latch: { id: s.id, at: i.now } };
    }
  }

  // 4. Gesto nuevo: el frame más interno que pueda moverse; si ninguno, el lienzo.
  for (const s of i.chain) {
    const t = scrollTarget(s, i.dx, i.dy, i.zoom);
    if (t) return { plan: { kind: "scroll", id: s.id, ...t }, latch: { id: s.id, at: i.now } };
  }
  return { plan: pan, latch: { id: CANVAS_LATCH, at: i.now } };
}

/**
 * Atributo de las superficies del chrome montadas dentro del lienzo que desplazan su propia lista con la rueda
 * (lista de «Vista general», sugerencias de «Capturar web»). No es `data-jav-ignore`: ese también marca minimapa,
 * reglas y zoom, donde la rueda sigue moviendo la cámara. Tampoco `data-jav-scroll`, que es de los frames del documento.
 */
export const OWN_WHEEL_ATTR = "data-jav-own-wheel";

/**
 * ¿La rueda pertenece a una superficie del chrome y el lienzo debe dejarla pasar (sin `preventDefault` ni cámara)?
 * Con ⌘/Ctrl (o pellizco del trackpad, que llega como Ctrl) no: la lista no tiene zoom propio y dejarla pasar
 * haría zoom del navegador; el lienzo la sigue consumiendo como zoom de cámara, igual que sobre el minimapa.
 */
export function wheelBelongsToChrome(target: { closest(selector: string): unknown } | null, zoomKey: boolean): boolean {
  return !zoomKey && !!target?.closest(`[${OWN_WHEEL_ATTR}]`);
}

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

/** Sensibilidad del zoom con la rueda: `exp(-deltaY × 0,01)` (sin invertir, rueda abajo = alejar). */
const ZOOM_PER_PX = 0.01;
/** Un evento cambia el zoom un 25 % como mucho: una muesca de ratón (100–120 px) lo triplicaba. El pellizco del trackpad manda pasos menores. */
const MAX_ZOOM_PX = 22;

/** Factor del zoom con la rueda; `invert` (Ajustes generales) solo cambia el signo, no la magnitud. */
export function wheelZoomFactor(deltaY: number, invert: boolean): number {
  return Math.exp((invert ? 1 : -1) * Math.max(-MAX_ZOOM_PX, Math.min(MAX_ZOOM_PX, deltaY)) * ZOOM_PER_PX);
}

/**
 * Cámara tras aplicar el plan de la rueda, o `null` si la cámara no se mueve (scroll de un frame o nada). El zoom
 * deja quieto el punto del mundo bajo el cursor (`px`, `py` relativos al viewport) también después de `clampZoom`.
 * `invertZoom` nunca toca el pan: esa dirección es la del sistema.
 */
export function wheelCamera(
  c: Camera,
  plan: WheelPlan,
  e: { px: number; py: number; deltaY: number; invertZoom: boolean },
  clampZoom: (zoom: number) => number,
): Camera | null {
  if (plan.kind === "pan") return { ...c, x: c.x - plan.dx, y: c.y - plan.dy };
  if (plan.kind !== "zoom") return null;
  const zoom = clampZoom(c.zoom * wheelZoomFactor(e.deltaY, e.invertZoom));
  const k = zoom / c.zoom;
  return { zoom, x: e.px - (e.px - c.x) * k, y: e.py - (e.py - c.y) * k };
}
