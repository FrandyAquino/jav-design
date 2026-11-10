/**
 * Cámara del lienzo (Sprint 6 · B y D): límites del zoom, zoom anclado a un punto, encuadre de un rectángulo para
 * la herramienta Zoom (Z) y redondeo según el ajuste a píxeles. Puro: sin DOM ni store.
 */

export interface CameraLike {
  x: number;
  y: number;
  zoom: number;
}

type Point = { x: number; y: number };
type Rect = { x: number; y: number; w: number; h: number };

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 8;
export const clampZoom = (z: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

/** Factor de un clic con la herramienta Zoom (Alt divide). */
export const ZOOM_TOOL_FACTOR = 2;
/** Por debajo de este arrastre (px de pantalla, en los dos ejes) un gesto de Zoom es un clic. */
export const ZOOM_DRAG_PX = 4;

/** Zoom por `factor` dejando fijo el punto `at` (px del viewport). Respeta los límites. */
export function zoomAt(c: CameraLike, at: Point, factor: number): CameraLike {
  const zoom = clampZoom(c.zoom * factor);
  const k = zoom / c.zoom;
  return { zoom, x: at.x - (at.x - c.x) * k, y: at.y - (at.y - c.y) * k };
}

/** Clic con la herramienta Zoom: acerca (o aleja con Alt) hacia el cursor. Nunca invierte con la preferencia de la rueda. */
export const zoomToolClick = (c: CameraLike, at: Point, out: boolean): CameraLike => zoomAt(c, at, out ? 1 / ZOOM_TOOL_FACTOR : ZOOM_TOOL_FACTOR);

/** Un gesto de la herramienta Zoom cuenta como recuadro si se arrastró en los dos ejes. */
export const isZoomDrag = (a: Point, b: Point): boolean => Math.abs(b.x - a.x) >= ZOOM_DRAG_PX && Math.abs(b.y - a.y) >= ZOOM_DRAG_PX;

/**
 * Encuadra el recuadro `r` (px del viewport, con la cámara `c`) en un viewport de `view` px: el zoom que lo hace
 * caber entero (dentro de los límites) y su centro en el centro de la vista.
 */
export function zoomToRect(c: CameraLike, r: Rect, view: { w: number; h: number }): CameraLike {
  const w = Math.max(1, Math.abs(r.w));
  const h = Math.max(1, Math.abs(r.h));
  const zoom = clampZoom(c.zoom * Math.min(view.w / w, view.h / h));
  // Centro del recuadro en el mundo.
  const cx = (r.x + r.w / 2 - c.x) / c.zoom;
  const cy = (r.y + r.h / 2 - c.y) / c.zoom;
  return { zoom, x: view.w / 2 - cx * zoom, y: view.h / 2 - cy * zoom };
}

/** Redondeo de posiciones y tamaños: entero con ajuste a píxeles; si no, centésimas. */
export const pixelRound = (pixel: boolean) => (pixel ? Math.round : (v: number) => Math.round(v * 100) / 100);

/** La rejilla de píxeles se ve a partir de este zoom (un px del mundo ≥ 4 px de pantalla). */
export const PIXEL_GRID_ZOOM = 4;
export const pixelGridVisible = (pixel: boolean, zoom: number): boolean => pixel && zoom >= PIXEL_GRID_ZOOM;
