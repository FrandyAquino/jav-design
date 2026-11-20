export interface MapBox { x: number; y: number; w: number; h: number }
/** Extensión del contenido sin margen: se calcula cuando cambian las raíces, no al mover la cámara. */
export function contentBounds(boxes: readonly MapBox[]): MapBox | null {
  if (!boxes.length) return null;
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
  for (const box of boxes) {
    x = Math.min(x, box.x); y = Math.min(y, box.y);
    right = Math.max(right, box.x + box.w); bottom = Math.max(bottom, box.y + box.h);
  }
  return { x, y, w: right - x, h: bottom - y };
}
export function mapBounds(boxes: MapBox[], viewport: MapBox): MapBox {
  const all = [...boxes, viewport];
  const x = Math.min(...all.map(b => b.x)) - 40, y = Math.min(...all.map(b => b.y)) - 40;
  return { x, y, w: Math.max(1, Math.max(...all.map(b => b.x + b.w)) - x + 40), h: Math.max(1, Math.max(...all.map(b => b.y + b.h)) - y + 40) };
}
export const mapPoint = (bounds: MapBox, x: number, y: number) => ({ x: bounds.x + x * bounds.w, y: bounds.y + y * bounds.h });
