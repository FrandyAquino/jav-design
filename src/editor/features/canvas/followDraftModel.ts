interface Rect { x: number; y: number; w: number; h: number }
interface Camera { x: number; y: number; zoom: number }

/** Espacio que tapan los paneles y las herramientas. */
const MARGIN = 64;
const MIN_ZOOM = 0.2;

/**
 * Cámara para ver crecer `section` dentro de `root` (rectángulos en pantalla): la pieza entera a lo ancho y, si la
 * sección no cabe a lo alto, su final, que es donde se dibuja. null si ya se ve bien (no mover por mover).
 */
export function draftCamera(cam: Camera, view: { w: number; h: number }, root: Rect, section: Rect): Camera | null {
  if (root.w <= 0 || view.w <= MARGIN * 2 || view.h <= MARGIN * 2) return null;
  const width = root.w / cam.zoom;
  const fits = root.w <= view.w - MARGIN * 2;
  // Se aleja si no cabe; se acerca solo si se ve diminuta. Nunca pasa del 100 %.
  const ideal = Math.max(MIN_ZOOM, Math.min(1, (view.w - MARGIN * 2) / width));
  const zoom = !fits || root.w < view.w * 0.3 ? ideal : cam.zoom;
  const scale = zoom / cam.zoom;
  const h = section.h * scale;
  const tall = h > view.h - MARGIN * 2;
  const bottom = section.y + section.h;
  const seen = tall ? bottom <= view.h - MARGIN / 2 && bottom >= view.h * 0.5 : section.y >= MARGIN / 2 && bottom <= view.h - MARGIN / 2;
  const across = root.x >= 0 && root.x + root.w <= view.w;
  if (zoom === cam.zoom && seen && across) return null;
  const world = (sx: number, sy: number) => ({ x: (sx - cam.x) / cam.zoom, y: (sy - cam.y) / cam.zoom });
  const left = world(root.x, 0).x;
  const y = tall ? view.h - MARGIN - world(0, bottom).y * zoom : (view.h - h) / 2 - world(0, section.y).y * zoom;
  return { zoom, x: (view.w - width * zoom) / 2 - left * zoom, y };
}
