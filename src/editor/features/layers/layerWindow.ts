import type { JavDocument, JavNode } from "../../../core/model/types.ts";
import type { LayerFilterResult } from "./layerFilter.ts";
import { isOpen, shownChildren } from "./layerTreeModel.ts";
import { slotRowMeta, type SlotRowMeta } from "./slotLayers.ts";
import { childPropNames, variantChips, type VariantChip } from "./variantLayers.ts";

/**
 * Capas en ventana (Sprint 7 · requisito 8). Puro: el árbol se aplana una vez en filas de altura fija (28 px) con
 * todo lo que la fila necesita de su padre (slots, variantes, propiedades), y solo se pintan las que caen en la
 * vista más un margen. Teclado, revelar y foco trabajan sobre el modelo, nunca sobre las filas montadas.
 */

/** Pen ha4WG · «Layer Tree»: filas de 30 px. */
export const ROW_HEIGHT = 30;
/** Relleno vertical del árbol: la fila i empieza en TREE_PAD + i·ROW_HEIGHT. La hoja ya separa con 12 px. */
export const TREE_PAD = 0;
/** Filas extra por encima y por debajo de la vista: el scroll rápido no deja huecos de un frame. */
export const OVERSCAN = 10;

export interface LayerRowModel {
  node: JavNode;
  depth: number;
  /** aria-posinset/setsize entre los hermanos que se ven. */
  pos: number;
  size: number;
  hasChildren: boolean;
  expanded: boolean;
  /** Con filtro: cumple los criterios (si no, es contexto). Sin filtro, siempre true. */
  match: boolean;
  /** Índice de la fila padre (-1 en la raíz): ← va ahí sin buscar en el DOM. */
  parent: number;
  slot?: SlotRowMeta;
  variant?: VariantChip;
  propNames: ReadonlyMap<string, string> | null;
  inSet: boolean;
}

/**
 * Filas en orden de pintado, como el árbol recursivo de antes: con filtro, las ramas con coincidencias se ven
 * desplegadas sin escribir `open`; los metadatos de cada hijo salen de su padre (O(n), sin `locate`).
 */
export function flattenLayers(doc: JavDocument | null, roots: readonly JavNode[], open: Record<string, boolean>, filter: LayerFilterResult | null): LayerRowModel[] {
  const out: LayerRowModel[] = [];
  const walk = (
    nodes: readonly JavNode[],
    depth: number,
    parent: number,
    ctx: { metas: Map<string, SlotRowMeta> | null; chips: Map<string, VariantChip> | null; names: ReadonlyMap<string, string> | null; inSet: boolean },
  ) => {
    nodes.forEach((node, i) => {
      const kids = shownChildren(node, filter);
      const hasChildren = kids.length > 0;
      const expanded = hasChildren && (filter ? true : isOpen(open, node.id, depth));
      const index = out.length;
      const row: LayerRowModel = {
        node, depth, pos: i + 1, size: nodes.length, hasChildren, expanded, match: filter ? filter.matches.has(node.id) : true, parent,
        propNames: ctx.names, inSet: ctx.inSet,
      };
      const slot = ctx.metas?.get(node.id);
      if (slot) row.slot = slot;
      const variant = ctx.chips?.get(node.id);
      if (variant) row.variant = variant;
      out.push(row);
      if (!expanded) return;
      const chips = variantChips(node);
      walk(kids, depth + 1, index, {
        metas: node.type === "instance" ? slotRowMeta(doc, node) : null,
        chips,
        names: childPropNames(node, ctx.inSet, ctx.names),
        inSet: !!chips,
      });
    });
  };
  walk(filter ? roots.filter((r) => filter.keep.has(r.id)) : roots, 0, -1, { metas: null, chips: null, names: null, inSet: false });
  return out;
}

/** Filas [start, end) a pintar para un scroll y una altura de vista dados. */
export function windowRange(count: number, scrollTop: number, viewport: number, overscan = OVERSCAN): { start: number; end: number } {
  if (count <= 0) return { start: 0, end: 0 };
  const top = Math.max(0, scrollTop - TREE_PAD);
  const first = Math.floor(top / ROW_HEIGHT);
  const last = Math.ceil((top + Math.max(0, viewport)) / ROW_HEIGHT);
  return { start: Math.max(0, Math.min(count, first - overscan)), end: Math.max(0, Math.min(count, last + overscan)) };
}

/** Sangría por nivel cuando el árbol cabe holgado. */
export const INDENT = 16;
/** Ancho que toda fila conserva para plegar, icono, nombre (o renombrar) y los dos botones, además de la sangría. */
export const ROW_RESERVE = 126;

/**
 * Sangría por nivel como longitud CSS (`cqw` = ancho del árbol): INDENT mientras quepa y, si no, el hueco repartido
 * entre los niveles desplegados. Así el árbol nunca necesita scroll horizontal y cada nivel se sigue distinguiendo.
 */
export function indentStep(rows: readonly { depth: number }[]): string {
  let deepest = 0;
  for (const row of rows) if (row.depth > deepest) deepest = row.depth;
  return `min(${INDENT}px, max(0px, 100cqw - ${ROW_RESERVE}px) / ${Math.max(1, deepest)})`;
}

export const treeHeight = (count: number) => (count > 0 ? TREE_PAD * 2 + count * ROW_HEIGHT : 0);

/** scrollTop mínimo que deja la fila `index` entera a la vista (o el actual si ya lo está). */
export function revealScrollTop(index: number, scrollTop: number, viewport: number): number {
  const top = TREE_PAD + index * ROW_HEIGHT;
  const bottom = top + ROW_HEIGHT;
  if (top < scrollTop) return Math.max(0, top - TREE_PAD);
  if (bottom > scrollTop + viewport) return Math.max(0, bottom - viewport);
  return scrollTop;
}

export type NavKey = "ArrowDown" | "ArrowUp" | "Home" | "End" | "ArrowRight" | "ArrowLeft";
export const NAV_KEYS: ReadonlySet<string> = new Set<NavKey>(["ArrowDown", "ArrowUp", "Home", "End", "ArrowRight", "ArrowLeft"]);

/** Qué hace una tecla de navegación en la fila `index`: enfocar otra, plegar/desplegar o nada. */
export function navAction(rows: readonly LayerRowModel[], index: number, key: NavKey, filtering: boolean): { focus: number } | { toggle: string; open: boolean } | null {
  const row = rows[index];
  if (!row) return null;
  switch (key) {
    case "ArrowDown":
      return { focus: Math.min(rows.length - 1, index + 1) };
    case "ArrowUp":
      return { focus: Math.max(0, index - 1) };
    case "Home":
      return { focus: 0 };
    case "End":
      return { focus: rows.length - 1 };
    case "ArrowRight":
      // Con filtro las ramas ya se ven desplegadas: → baja al primer hijo.
      if (row.hasChildren && !row.expanded) return filtering ? null : { toggle: row.node.id, open: true };
      return row.hasChildren ? { focus: index + 1 } : null;
    case "ArrowLeft":
      // Con filtro no se pliega: ← va al padre.
      if (row.hasChildren && row.expanded && !filtering) return { toggle: row.node.id, open: false };
      return row.parent >= 0 ? { focus: row.parent } : null;
  }
}

/** Capas de la página (todas, también las plegadas): pie del árbol. Iterativo, sin recursión profunda. */
export function countLayers(roots: readonly { children?: readonly unknown[] }[]): number {
  let count = 0;
  const stack: { children?: readonly unknown[] }[] = [...roots];
  while (stack.length) {
    const node = stack.pop()!;
    count++;
    if (node.children) for (const child of node.children) stack.push(child as { children?: readonly unknown[] });
  }
  return count;
}
