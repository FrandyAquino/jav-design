import { z } from "zod";
import type { LayoutGrid, NodeType, PageGuide } from "./types.ts";
import { MAX_COORD } from "./vector.ts";

/**
 * Ayudas de maquetación guardadas en el documento (Sprint 6): guías manuales por página (`page.guides`) y rejilla
 * de columnas por frame (`layoutGrid`). Son datos de edición: el render, las capturas y las exportaciones no las
 * pintan. Puro: validación, límites y geometría; el editor las dibuja y las cambia por lotes (`updatePage`/`update`).
 */

/** Guías por página como máximo. */
export const MAX_PAGE_GUIDES = 100;
/** Columnas por rejilla. */
export const LAYOUT_GRID_COUNT = { min: 1, max: 24 } as const;
/** Medianil y margen en px del frame. */
export const LAYOUT_GRID_SPACE_MAX = 1000;
/** Rejilla que pone «Añadir rejilla» en el Inspector (12 columnas, 20 de medianil y 24 de margen). */
export const DEFAULT_LAYOUT_GRID: LayoutGrid = { count: 12, gutter: 20, margin: 24 };

const GUIDE_MESSAGE = `una guía es {"axis":"x"|"y","at":número} (x = línea vertical); at entre -${MAX_COORD} y ${MAX_COORD}`;

export const PageGuideSchema = z
  .object(
    {
      axis: z.enum(["x", "y"], { error: 'axis: usa "x" (línea vertical) o "y" (horizontal)' }),
      at: z.number({ error: "at: un número" }).min(-MAX_COORD, GUIDE_MESSAGE).max(MAX_COORD, GUIDE_MESSAGE),
    },
    { error: GUIDE_MESSAGE },
  )
  .strict();

export const PageGuidesSchema = z
  .array(PageGuideSchema, { error: "guides: una lista de guías" })
  .max(MAX_PAGE_GUIDES, `guides: máximo ${MAX_PAGE_GUIDES} guías por página`);

const space = (key: string) =>
  z.number({ error: `${key}: un número` }).min(0, `${key}: entre 0 y ${LAYOUT_GRID_SPACE_MAX}`).max(LAYOUT_GRID_SPACE_MAX, `${key}: entre 0 y ${LAYOUT_GRID_SPACE_MAX}`);

const COUNT_MESSAGE = `count: un entero entre ${LAYOUT_GRID_COUNT.min} y ${LAYOUT_GRID_COUNT.max}`;

export const LayoutGridSchema = z
  .object(
    {
      count: z.number({ error: COUNT_MESSAGE }).int(COUNT_MESSAGE).min(LAYOUT_GRID_COUNT.min, COUNT_MESSAGE).max(LAYOUT_GRID_COUNT.max, COUNT_MESSAGE),
      gutter: space("gutter"),
      margin: space("margin"),
      visible: z.boolean({ error: "visible: true o false" }).optional(),
    },
    { error: 'layoutGrid: {"count":12,"gutter":20,"margin":24}' },
  )
  .strict();

/** Guías de una página validadas (lista nueva); lanza `Error` con el motivo y la ruta. */
export function parsePageGuides(raw: unknown, where = "guides"): PageGuide[] {
  const r = PageGuidesSchema.safeParse(raw);
  if (!r.success) {
    const issue = r.error.issues[0];
    const path = (issue?.path ?? []).map((k) => (typeof k === "number" ? `[${k}]` : `.${String(k)}`)).join("");
    throw new Error(`${where}${path}: ${issue?.message ?? "guías inválidas"}`);
  }
  return r.data.map((g) => ({ axis: g.axis, at: g.at }));
}

/** Iguales en orden y valor (para conservar la identidad de una página sin cambios). */
export function sameGuides(a: readonly PageGuide[] | undefined, b: readonly PageGuide[] | undefined): boolean {
  if (a === b) return true;
  const x = a ?? [];
  const y = b ?? [];
  return x.length === y.length && x.every((g, i) => g.axis === y[i]!.axis && g.at === y[i]!.at);
}

export const LAYOUT_GRID_TYPE_MESSAGE = '"layoutGrid" solo vale en nodos frame';

/** `layoutGrid` en un tipo que no es frame; `null`/`undefined` siempre valen (limpiar es inocuo). */
export function layoutGridProblem(type: NodeType | string, props: object): string | null {
  const v = (props as Record<string, unknown>).layoutGrid;
  return v !== undefined && v !== null && type !== "frame" ? LAYOUT_GRID_TYPE_MESSAGE : null;
}

/** Claves que `layoutGridProblem` rechazaría (para `repairDocument`). */
export function disallowedLayoutGridKeys(type: NodeType | string, props: object): string[] {
  return layoutGridProblem(type, props) ? ["layoutGrid"] : [];
}

/**
 * Columnas de una rejilla en un frame de `width` px (x local desde su borde izquierdo). Margen a ambos lados y
 * medianil entre columnas; si no caben (ancho ≤ 0) no hay columnas.
 */
export function columnRects(width: number, grid: LayoutGrid): { x: number; w: number }[] {
  const count = Math.max(LAYOUT_GRID_COUNT.min, Math.min(LAYOUT_GRID_COUNT.max, Math.floor(grid.count)));
  const w = (width - 2 * grid.margin - (count - 1) * grid.gutter) / count;
  if (!Number.isFinite(w) || w <= 0) return [];
  return Array.from({ length: count }, (_, i) => ({ x: grid.margin + i * (w + grid.gutter), w }));
}
