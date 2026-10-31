/**
 * Revelar al seleccionar (spec 017 · D8): cuánto desplazar un frame con scroll para que se vea una capa suya.
 * Puro: las cajas llegan ya en unidades de contenido (px del canvas, sin zoom) y en el mismo sistema.
 */
import type { ScrollAxis } from "../../../core/model/overflow.ts";

export interface Box { x: number; y: number; w: number; h: number }
export interface ScrollPos { left: number; top: number }

/** Desplazamiento mínimo de un eje (`nearest`): 0 si cabe; si es más grande que la vista, alinea el inicio. */
function delta(start: number, size: number, viewStart: number, viewSize: number): number {
  const end = start + size;
  const viewEnd = viewStart + viewSize;
  if (start >= viewStart && end <= viewEnd) return 0;
  if (size > viewSize || start < viewStart) return start - viewStart;
  return end - viewEnd;
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Nuevo scroll de `container` (su caja visible, sin barras) para mostrar `target`, o `null` si ya se ve.
 * Solo toca los ejes de `axis`; nunca baja de 0 (el navegador recorta el máximo en `scrollTo`).
 */
export function revealScroll(container: Box, target: Box, scroll: ScrollPos, axis: ScrollAxis = "both"): ScrollPos | null {
  const dx = axis === "y" ? 0 : delta(target.x, target.w, container.x, container.w);
  const dy = axis === "x" ? 0 : delta(target.y, target.h, container.y, container.h);
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return null;
  return { left: Math.max(0, round(scroll.left + dx)), top: Math.max(0, round(scroll.top + dy)) };
}

/** ¿Asoma algo de `target` dentro de `container`? Si asoma, revelar no mueve nada (no salta bajo el puntero). */
export function intersects(container: Box, target: Box): boolean {
  return target.x < container.x + container.w && target.x + target.w > container.x &&
    target.y < container.y + container.h && target.y + target.h > container.y;
}
