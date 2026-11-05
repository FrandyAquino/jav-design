import { DEFAULT_LAYOUT_GRID, LAYOUT_GRID_COUNT, LAYOUT_GRID_SPACE_MAX } from "../../../core/model/canvasGuides.ts";
import type { LayoutGrid } from "../../../core/model/types.ts";

/** Sección «Rejilla de columnas» del Inspector (Sprint 6 · B): validación de los campos antes de enviar nada. */

export type LayoutGridField = "count" | "gutter" | "margin";

export const LAYOUT_GRID_FIELDS: { field: LayoutGridField; label: string; tip: string }[] = [
  { field: "count", label: "Columnas", tip: `Número de columnas (${LAYOUT_GRID_COUNT.min}–${LAYOUT_GRID_COUNT.max})` },
  { field: "gutter", label: "Medianil", tip: `Espacio entre columnas en px (0–${LAYOUT_GRID_SPACE_MAX})` },
  { field: "margin", label: "Margen", tip: `Margen a izquierda y derecha en px (0–${LAYOUT_GRID_SPACE_MAX})` },
];

/** La rejilla que se añade: la de por defecto, visible. */
export const newLayoutGrid = (): LayoutGrid => ({ ...DEFAULT_LAYOUT_GRID, visible: true });

/**
 * Rejilla con un campo cambiado o el motivo por el que no vale. Las columnas se redondean a entero; los px aceptan
 * hasta dos decimales. Fuera de rango no se recorta en silencio: se avisa.
 */
export function editLayoutGrid(grid: LayoutGrid, field: LayoutGridField, value: unknown): { grid: LayoutGrid } | { error: string } {
  if (typeof value !== "number" || !Number.isFinite(value)) return { error: "Escribe un número" };
  if (field === "count") {
    const n = Math.round(value);
    if (n < LAYOUT_GRID_COUNT.min || n > LAYOUT_GRID_COUNT.max) return { error: `Columnas: entre ${LAYOUT_GRID_COUNT.min} y ${LAYOUT_GRID_COUNT.max}` };
    return { grid: { ...grid, count: n } };
  }
  const v = Math.round(value * 100) / 100;
  if (v < 0 || v > LAYOUT_GRID_SPACE_MAX) return { error: `${field === "gutter" ? "Medianil" : "Margen"}: entre 0 y ${LAYOUT_GRID_SPACE_MAX} px` };
  return { grid: { ...grid, [field]: v } };
}

/** Alterna la visibilidad sin perder la configuración. */
export const toggleLayoutGrid = (grid: LayoutGrid): LayoutGrid => ({ ...grid, visible: grid.visible === false });
