import type { WorldRect } from "./snap.ts";

/**
 * Medidas con Alt (Sprint 6 · A): distancias reales (mundo) entre la caja de la selección y la capa bajo el cursor
 * o su contenedor. Puro: el Canvas mide las cajas (DOM) y pasa los segmentos a pantalla.
 */

/** Segmento de medida en el mundo: horizontal (`y1 === y2`) o vertical; `value` es su longitud en px del mundo. */
export interface MeasureSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  value: number;
}

const EPS = 1e-6;
const round2 = (v: number) => Math.round(v * 100) / 100;

const contains = (outer: WorldRect, inner: WorldRect) =>
  inner.x >= outer.x - EPS && inner.y >= outer.y - EPS && inner.x + inner.w <= outer.x + outer.w + EPS && inner.y + inner.h <= outer.y + outer.h + EPS;

const h = (x1: number, x2: number, y: number): MeasureSegment => ({ x1: Math.min(x1, x2), y1: y, x2: Math.max(x1, x2), y2: y, value: round2(Math.abs(x2 - x1)) });
const v = (y1: number, y2: number, x: number): MeasureSegment => ({ x1: x, y1: Math.min(y1, y2), x2: x, y2: Math.max(y1, y2), value: round2(Math.abs(y2 - y1)) });

/**
 * Distancias de `a` (selección) a `b` (objetivo):
 * - uno dentro del otro: de cada borde del de dentro al del de fuera (las 4 que no son 0);
 * - separados: el hueco en cada eje en que no se solapan, a la altura del solape (o del centro de `a`);
 * - solapados sin contener: la diferencia entre bordes del mismo lado.
 * Sin segmentos de longitud 0. Orden fijo: izquierda, derecha, arriba, abajo.
 */
export function measureBetween(a: WorldRect, b: WorldRect): MeasureSegment[] {
  const ar = a.x + a.w;
  const ab = a.y + a.h;
  const br = b.x + b.w;
  const bb = b.y + b.h;
  const acx = a.x + a.w / 2;
  const acy = a.y + a.h / 2;
  const out: MeasureSegment[] = [];
  if (contains(b, a) || contains(a, b)) {
    const [inner, outer] = contains(b, a) ? [a, b] : [b, a];
    const cy = inner.y + inner.h / 2;
    const cx = inner.x + inner.w / 2;
    out.push(h(outer.x, inner.x, cy), h(inner.x + inner.w, outer.x + outer.w, cy), v(outer.y, inner.y, cx), v(inner.y + inner.h, outer.y + outer.h, cx));
  } else {
    const overlapX = Math.min(ar, br) - Math.max(a.x, b.x);
    const overlapY = Math.min(ab, bb) - Math.max(a.y, b.y);
    const midY = overlapY > 0 ? (Math.max(a.y, b.y) + Math.min(ab, bb)) / 2 : acy;
    const midX = overlapX > 0 ? (Math.max(a.x, b.x) + Math.min(ar, br)) / 2 : acx;
    if (overlapX <= 0) out.push(br <= a.x ? h(br, a.x, midY) : h(ar, b.x, midY));
    if (overlapY <= 0) out.push(bb <= a.y ? v(bb, a.y, midX) : v(ab, b.y, midX));
    if (overlapX > 0 && overlapY > 0) out.push(h(b.x, a.x, acy), h(br, ar, acy), v(b.y, a.y, acx), v(bb, ab, acx));
  }
  return out.filter((s) => s.value > 0);
}

/** Texto de una medida: hasta dos decimales con coma («12,5»). */
export const formatMeasure = (value: number): string => String(round2(value)).replace(".", ",");
