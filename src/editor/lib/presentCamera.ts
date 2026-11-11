/**
 * Cámara de Presentar (spec 036 · D7): un rectángulo del mundo de la página, `WorldRect`. Cada escenario lo encaja
 * con `contain` en su tamaño, así las dos ventanas enseñan lo mismo aunque tengan otra proporción. Puro: sin DOM,
 * store ni React.
 */
import { isNoteNode } from "../../core/model/note.ts";
import { pageById } from "../../core/model/pages.ts";
import { slidesOf } from "../../core/model/slides.ts";
import type { JavDocument, JavNode } from "../../core/model/types.ts";

export interface WorldRect { x: number; y: number; w: number; h: number }
/** pantalla = mundo · scale + t */
export interface StageFit { scale: number; tx: number; ty: number }
export interface ZoomLimits { minW: number; maxW: number; bounds: WorldRect }

export const TOUR_MS = 450;
export const ZOOM_KEY_MS = 160;
export const FIT_MS = 200;
export const ZOOM_STEP = 1.25;
export const TOUR_MARGIN = 0.06;
export const TOUR_PAGE_FACTOR = 1.2;
export const SLIDE_MAX_ZOOM = 8;
export const CULL_MARGIN = 0.25;

const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Encaje `contain`: el rectángulo entero visible y centrado. Con medidas degeneradas, identidad. */
export function fitRect(rect: WorldRect, view: { w: number; h: number }): StageFit {
  if (!(rect.w > 0) || !(rect.h > 0) || !(view.w > 0) || !(view.h > 0)) return { scale: 1, tx: 0, ty: 0 };
  const scale = Math.min(view.w / rect.w, view.h / rect.h);
  return { scale, tx: (view.w - rect.w * scale) / 2 - rect.x * scale, ty: (view.h - rect.h * scale) / 2 - rect.y * scale };
}

export function toWorld(fit: StageFit, screen: { x: number; y: number }): { x: number; y: number } {
  const s = fit.scale || 1;
  return { x: (screen.x - fit.tx) / s, y: (screen.y - fit.ty) / s };
}

/** Caja sin girar de una raíz (como `slidesOf`); x/y ausentes valen 0. */
function rootBox(node: JavNode, size: { width: number; height: number }): WorldRect {
  return { x: fin(node.x) ? node.x : 0, y: fin(node.y) ? node.y : 0, w: size.width, h: size.height };
}

export function slideRect(doc: JavDocument, pageId: string, slideId: string): WorldRect | null {
  const page = pageById(doc, pageId);
  const slide = slidesOf(doc, pageId).find((s) => s.id === slideId);
  const node = page?.children.find((n) => n.id === slideId);
  return slide && node ? rootBox(node, slide) : null;
}

/** La caja más un margen relativo a cada lado, para que el viaje del tour no pegue el frame al borde. */
export function tourRect(slide: WorldRect, margin = TOUR_MARGIN): WorldRect {
  const mx = slide.w * margin;
  const my = slide.h * margin;
  return { x: slide.x - mx, y: slide.y - my, w: slide.w + mx * 2, h: slide.h + my * 2 };
}

/** Unión de las raíces visibles de la página sin notas adhesivas (cualquier tipo, no solo frames). Vacía: null. */
export function pageRect(doc: JavDocument, pageId: string): WorldRect | null {
  const page = pageById(doc, pageId);
  if (!page) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of page.children) {
    if (n.visible === false || isNoteNode(n)) continue;
    const w = fin(n.width) && n.width > 0 ? n.width : 0;
    const h = fin(n.height) && n.height > 0 ? n.height : 0;
    const x = fin(n.x) ? n.x : 0;
    const y = fin(n.y) ? n.y : 0;
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + w); y1 = Math.max(y1, y + h);
  }
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Mete `rect` dentro de `bounds`; si no cabe en un eje, lo centra en él. */
function within(rect: WorldRect, b: WorldRect): WorldRect {
  const x = rect.w >= b.w ? b.x + (b.w - rect.w) / 2 : clamp(rect.x, b.x, b.x + b.w - rect.w);
  const y = rect.h >= b.h ? b.y + (b.h - rect.h) / 2 : clamp(rect.y, b.y, b.y + b.h - rect.h);
  return { ...rect, x, y };
}

/** `factor > 1` acerca. Deja fijo el punto del mundo `at`, conserva la proporción y respeta los límites. */
export function zoomRect(rect: WorldRect, at: { x: number; y: number }, factor: number, limits: ZoomLimits): WorldRect {
  if (!(rect.w > 0) || !(rect.h > 0) || !fin(factor) || factor <= 0) return rect;
  const aspect = rect.h / rect.w;
  // El tope también respeta la altura de la caja: con proporciones distintas la anchura sola no basta.
  const maxW = Math.min(limits.maxW, limits.bounds.w, limits.bounds.h / aspect);
  const w = clamp(rect.w / factor, Math.min(limits.minW, maxW), maxW);
  const k = w / rect.w;
  const next = { x: at.x - (at.x - rect.x) * k, y: at.y - (at.y - rect.y) * k, w, h: w * aspect };
  return within(next, limits.bounds);
}

/** Desplaza en unidades del mundo, sin salir de la caja. */
export function panRect(rect: WorldRect, d: { x: number; y: number }, limits: ZoomLimits): WorldRect {
  return within({ ...rect, x: rect.x + d.x, y: rect.y + d.y }, limits.bounds);
}

/** 1×…8× de la diapositiva; el paneo no sale de su caja. */
export function slideLimits(slide: WorldRect): ZoomLimits {
  return { minW: slide.w / SLIDE_MAX_ZOOM, maxW: slide.w, bounds: slide };
}

/** Con zoom libre en el tour: la caja de la página × 1,2 y el mismo acercamiento máximo que una diapositiva. */
export function tourLimits(page: WorldRect, slide: WorldRect): ZoomLimits {
  const cx = page.x + page.w / 2;
  const cy = page.y + page.h / 2;
  const w = page.w * TOUR_PAGE_FACTOR;
  const h = page.h * TOUR_PAGE_FACTOR;
  const bounds = { x: cx - w / 2, y: cy - h / 2, w, h };
  return { minW: slide.w / SLIDE_MAX_ZOOM, maxW: w, bounds };
}

export function lerpRect(a: WorldRect, b: WorldRect, t: number): WorldRect {
  const u = clamp(fin(t) ? t : 0, 0, 1);
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, w: a.w + (b.w - a.w) * u, h: a.h + (b.h - a.h) * u };
}

export const easeInOutCubic = (t: number): number => {
  const u = clamp(fin(t) ? t : 0, 0, 1);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
};

/** Zoom en % respecto a la caja base (`base.w / rect.w`); redondeado. */
export function zoomPercent(rect: WorldRect, base: WorldRect): number {
  return rect.w > 0 && base.w > 0 ? Math.round((base.w / rect.w) * 100) : 100;
}

/** Ids de las raíces que tocan la vista ampliada un 25 % por lado (para no recortar al paneo ni al viaje). */
export function visibleRoots(roots: readonly { id: string; rect: WorldRect }[], view: WorldRect): string[] {
  const mx = view.w * CULL_MARGIN;
  const my = view.h * CULL_MARGIN;
  const x0 = view.x - mx, y0 = view.y - my, x1 = view.x + view.w + mx, y1 = view.y + view.h + my;
  return roots
    .filter(({ rect: r }) => r.x <= x1 && r.x + r.w >= x0 && r.y <= y1 && r.y + r.h >= y0)
    .map((r) => r.id);
}
