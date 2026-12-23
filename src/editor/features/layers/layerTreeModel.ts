import type { JavNode } from "../../../core/model/types.ts";
import type { LayerFilterResult } from "./layerFilter.ts";

/** Plegado manual por id; por defecto solo el nivel 0 está desplegado. */
export const isOpen = (open: Record<string, boolean>, id: string, depth: number): boolean => open[id] ?? depth < 1;

/** Ids de los ancestros de `id` (de la raíz hacia abajo), o null si no está en el árbol. */
export function pathTo(nodes: readonly JavNode[], id: string): string[] | null {
  for (const n of nodes) {
    if (n.id === id) return [];
    const sub = n.children ? pathTo(n.children, id) : null;
    if (sub) return [n.id, ...sub];
  }
  return null;
}

/** Hijos que se pintan: todos sin filtro; con filtro, solo coincidencias y ancestros de alguna. */
export function shownChildren(node: JavNode, filter: LayerFilterResult | null): JavNode[] {
  const all = node.children ?? [];
  return filter ? all.filter((c) => filter.keep.has(c.id)) : all;
}

export interface VisibleRow {
  node: JavNode;
  depth: number;
  /** Posición y tamaño entre los hermanos que se ven (aria-posinset/setsize). */
  pos: number;
  size: number;
  /** Tiene hijos que se pueden ver (con filtro: hijos que pasan). */
  hasChildren: boolean;
  expanded: boolean;
  /** Con filtro: la fila cumple los criterios (si no, es contexto). Sin filtro, siempre true. */
  match: boolean;
}

/**
 * Filas en orden de pintado. Con filtro, las ramas con coincidencias se ven desplegadas sin escribir `open`:
 * al limpiar vuelve el plegado manual de antes.
 */
export function visibleRows(roots: readonly JavNode[], open: Record<string, boolean>, filter: LayerFilterResult | null): VisibleRow[] {
  const out: VisibleRow[] = [];
  const walk = (nodes: readonly JavNode[], depth: number) => {
    nodes.forEach((node, i) => {
      const kids = shownChildren(node, filter);
      const hasChildren = kids.length > 0;
      const expanded = hasChildren && (filter ? true : isOpen(open, node.id, depth));
      out.push({ node, depth, pos: i + 1, size: nodes.length, hasChildren, expanded, match: filter ? filter.matches.has(node.id) : true });
      if (expanded) walk(kids, depth + 1);
    });
  };
  walk(filter ? roots.filter((r) => filter.keep.has(r.id)) : roots, 0);
  return out;
}

/** Exactamente una fila tabbable: la última enfocada si se ve, si no la primera seleccionada que se ve, si no la primera. */
export function tabbableRowId(visible: readonly string[], focusId: string | null, selection: readonly string[]): string | null {
  if (focusId && visible.includes(focusId)) return focusId;
  if (!selection.length) return visible[0] ?? null;
  const selected = new Set(selection);
  return visible.find((id) => selected.has(id)) ?? visible[0] ?? null;
}

/**
 * Primera fila que cumple el filtro (no contexto). Con filtro, ↓ desde el buscador va aquí: la primera fila visible
 * suele ser un ancestro atenuado. Null si no hay coincidencias.
 */
export function firstMatchRowId(rows: readonly Pick<VisibleRow, "node" | "match">[]): string | null {
  return rows.find((r) => r.match)?.node.id ?? null;
}

/** Fila que hereda el foco cuando la enfocada deja de verse: la siguiente de las que se veían antes, si no la anterior. */
export function neighborFocus(prevVisible: readonly string[], visible: readonly string[], goneId: string): string | null {
  const i = prevVisible.indexOf(goneId);
  if (i < 0) return null;
  const remaining = new Set(visible);
  for (let next = i + 1; next < prevVisible.length; next++) if (remaining.has(prevVisible[next]!)) return prevVisible[next]!;
  for (let previous = i - 1; previous >= 0; previous--) if (remaining.has(prevVisible[previous]!)) return prevVisible[previous]!;
  return null;
}
