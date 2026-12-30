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
/**
 * Margen alrededor de contenido + vista: al menos 40 unidades y ~8 % de la vista por eje. Con la página vacía a 100 %
 * (vista 1416 × 832 en un mapa de 180 × 95) el marco queda en 156 × 82 px a (12, 8), como el «Minimap» del Pen ha4WG.
 */
export const MAP_PAD_X = 0.077, MAP_PAD_Y = 0.083;
export function mapBounds(boxes: MapBox[], viewport: MapBox): MapBox {
  const all = [...boxes, viewport];
  const px = Math.max(40, viewport.w * MAP_PAD_X), py = Math.max(40, viewport.h * MAP_PAD_Y);
  const x = Math.min(...all.map(b => b.x)) - px, y = Math.min(...all.map(b => b.y)) - py;
  return { x, y, w: Math.max(1, Math.max(...all.map(b => b.x + b.w)) - x + px), h: Math.max(1, Math.max(...all.map(b => b.y + b.h)) - y + py) };
}
export const mapPoint = (bounds: MapBox, x: number, y: number) => ({ x: bounds.x + x * bounds.w, y: bounds.y + y * bounds.h });

/** La unidad extra del ráster deja sitio para los trazos de tamaño cero del borde derecho e inferior. */
export function mapTransform(extent: MapBox, bounds: MapBox) {
  const x = (extent.x - bounds.x) / bounds.w, y = (extent.y - bounds.y) / bounds.h;
  return `translate(${x * 100}%, ${y * 100}%) scale(${(extent.w + 1) / bounds.w}, ${(extent.h + 1) / bounds.h})`;
}
