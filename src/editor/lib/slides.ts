import { pageById } from "../../core/model/pages.ts";
import { slidesOf, type Slide } from "../../core/model/slides.ts";
import { isDescendant, locate } from "../../core/model/tree.ts";
import type { JavDocument } from "../../core/model/types.ts";

// `slidesOf` vive en core (el servidor la usa para el PDF de agentes); se reexporta para no tocar a quien la importa.
export { slidesOf, type Slide };

/** Raíz de página que contiene un nodo (ids de instancia `a/b` cuentan como `a`). */
function rootOf(doc: JavDocument, id: string): string | null {
  const base = id.split("/")[0];
  if (!base) return null;
  const found = locate(doc, base);
  if (!found) return null;
  // Las raíces están en `page.children`; subimos buscando cuál contiene al nodo.
  for (const root of found.page.children) {
    if (root.id === base || isDescendant(root, base)) return root.id;
  }
  return null;
}

/** Índice inicial: la diapositiva seleccionada o la que contiene la selección (la primera que coincida); si no, 0. */
export function startSlide(doc: JavDocument, slides: readonly Slide[], selection: readonly string[]): number {
  for (const id of selection) {
    const root = rootOf(doc, id);
    if (!root) continue;
    const index = slides.findIndex((s) => s.id === root);
    if (index >= 0) return index;
  }
  return 0;
}

/** Paso acotado a [0, count-1], sin dar la vuelta. Con 0 diapositivas devuelve 0. */
export function stepSlide(index: number, delta: number, count: number): number {
  if (count <= 0) return 0;
  const next = Math.trunc(index) + Math.trunc(delta);
  return Math.min(count - 1, Math.max(0, Number.isFinite(next) ? next : 0));
}

/** Índice de la diapositiva que contiene `id` (o es él), o -1. */
export function slideIndexOf(doc: JavDocument, slides: readonly Slide[], id: string): number {
  const root = rootOf(doc, id);
  return root ? slides.findIndex((s) => s.id === root) : -1;
}

/**
 * Op `move` que deja la diapositiva `from` en la posición `to` entre las diapositivas (un ⌘Z).
 * El índice es de `page.children` (puede haber raíces que no son diapositivas) tras quitar la que se mueve,
 * que es como lo interpreta `applyOps`. `null` si no hay nada que mover.
 */
export function moveSlideOp(
  doc: JavDocument,
  pageId: string,
  slides: readonly Slide[],
  from: number,
  to: number,
): { op: "move"; id: string; page: string; index: number } | null {
  const page = pageById(doc, pageId);
  const moving = slides[from];
  const target = slides[to];
  if (!page || !moving || !target || from === to) return null;
  const rest = page.children.filter((n) => n.id !== moving.id);
  const at = rest.findIndex((n) => n.id === target.id);
  if (at < 0) return null;
  return { op: "move", id: moving.id, page: page.id, index: to > from ? at + 1 : at };
}
