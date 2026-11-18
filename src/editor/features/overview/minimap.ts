export interface MapBox { x: number; y: number; w: number; h: number }
export function mapBounds(boxes: MapBox[], viewport: MapBox): MapBox {
  const all = [...boxes, viewport];
  const x = Math.min(...all.map(b => b.x)) - 40, y = Math.min(...all.map(b => b.y)) - 40;
  return { x, y, w: Math.max(1, Math.max(...all.map(b => b.x + b.w)) - x + 40), h: Math.max(1, Math.max(...all.map(b => b.y + b.h)) - y + 40) };
}
export const mapPoint = (bounds: MapBox, x: number, y: number) => ({ x: bounds.x + x * bounds.w, y: bounds.y + y * bounds.h });
