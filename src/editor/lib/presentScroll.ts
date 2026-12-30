/**
 * Encaje de un frame en pantalla completa (Presentar): «Ajustar» y «100 %», con desplazamiento real cuando el frame
 * no cabe. Una landing alta no se encoge a una miniatura: se ajusta al ancho y se desplaza como una página. Puro: sin
 * DOM, store ni React. El desplazamiento se guarda en unidades del mundo desde la esquina del frame, así las dos
 * ventanas (presentador y público) muestran la misma zona aunque tengan otro tamaño.
 */
import type { StageFit, WorldRect } from "./presentCamera.ts";

export type FrameFit = "fit" | "actual";

/** Un frame es «alto» (página, landing) si su proporción supera la de la pantalla en este factor. */
export const TALL_RATIO = 1.2;
/** Paso de una flecha y de una página (px de pantalla), como en un navegador. */
export const SCROLL_LINE_PX = 80;
export const SCROLL_PAGE_FRACTION = 0.85;

export interface Scroll { x: number; y: number }
export const NO_SCROLL: Scroll = { x: 0, y: 0 };

export interface ScrollView {
  fit: StageFit;
  scale: number;
  /** Desplazamiento máximo (mundo) en cada eje; 0 = cabe entero. */
  max: Scroll;
  /** Desplazamiento aplicado, ya acotado a [0, max]. */
  scroll: Scroll;
}

const fin = (v: number) => Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, fin(v) ? v : lo));

/** ¿El frame es más alto (en proporción) que la pantalla, claramente? Entonces «Ajustar» va al ancho y desplaza. */
export function isTallFrame(slide: WorldRect, view: { w: number; h: number }): boolean {
  if (!(slide.w > 0) || !(slide.h > 0) || !(view.w > 0) || !(view.h > 0)) return false;
  return slide.h / slide.w > (view.h / view.w) * TALL_RATIO;
}

export function clampScroll(s: Scroll, max: Scroll): Scroll {
  return { x: clamp(s.x, 0, Math.max(0, max.x)), y: clamp(s.y, 0, Math.max(0, max.y)) };
}

/**
 * Encaje con desplazamiento, o null si no aplica (`fit` con un frame que cabe en proporción: lo resuelve el `contain`
 * de siempre). `fit` en un frame alto: ancho completo; `actual`: 1 px del diseño = 1 px CSS. Un eje que cabe se centra.
 */
export function scrollView(slide: WorldRect, view: { w: number; h: number }, mode: FrameFit, scroll: Scroll): ScrollView | null {
  if (!(slide.w > 0) || !(slide.h > 0) || !(view.w > 0) || !(view.h > 0)) return null;
  let scale: number;
  if (mode === "actual") scale = 1;
  else if (isTallFrame(slide, view)) scale = view.w / slide.w;
  else return null;
  const cw = slide.w * scale;
  const ch = slide.h * scale;
  const max = { x: Math.max(0, (cw - view.w) / scale), y: Math.max(0, (ch - view.h) / scale) };
  const s = clampScroll(scroll, max);
  const tx = cw <= view.w ? (view.w - cw) / 2 - slide.x * scale : -(slide.x + s.x) * scale;
  const ty = ch <= view.h ? (view.h - ch) / 2 - slide.y * scale : -(slide.y + s.y) * scale;
  return { fit: { scale, tx, ty }, scale, max, scroll: s };
}

/** Rectángulo del mundo que se ve con un encaje (para empezar un zoom desde lo que hay en pantalla). */
export function visibleWorld(fit: StageFit, view: { w: number; h: number }): WorldRect {
  const s = fit.scale || 1;
  return { x: -fit.tx / s, y: -fit.ty / s, w: view.w / s, h: view.h / s };
}

/** Métricas que una ventana comunica a la sesión para que el teclado sepa cuánto desplazar. */
export interface ScrollMetrics {
  max: Scroll;
  /** Alto de la vista en unidades del mundo. */
  pageH: number;
  scale: number;
}

/**
 * Flechas y páginas con un frame que desplaza: el siguiente desplazamiento, o null si ya está en el borde (entonces
 * la tecla cambia de diapositiva, como al llegar al final de un documento).
 */
export function scrollNav(scroll: Scroll, m: ScrollMetrics, action: "next" | "prev", step: "line" | "page"): Scroll | null {
  if (!(m.max.y > 0)) return null;
  const eps = 0.5 / (m.scale || 1);
  const amount = step === "page" ? m.pageH * SCROLL_PAGE_FRACTION : SCROLL_LINE_PX / (m.scale || 1);
  if (action === "next") {
    if (scroll.y >= m.max.y - eps) return null;
    return { x: scroll.x, y: Math.min(m.max.y, scroll.y + amount) };
  }
  if (scroll.y <= eps) return null;
  return { x: scroll.x, y: Math.max(0, scroll.y - amount) };
}
