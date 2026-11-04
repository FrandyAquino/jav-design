import { create } from "zustand";
import type { JavNode } from "../../../core/model/types.ts";
export type DropPos = "before" | "after" | "inside";
// focusId: última fila enfocada. open: plegado manual por id (por defecto solo el nivel 0 está desplegado).
// El estado de plegado vive aquí para que el panel pueda derivar qué filas son visibles.
export const useTreeFocus = create<{ focusId: string | null; open: Record<string, boolean> }>(() => ({ focusId: null, open: {} }));
export const isOpen = (open: Record<string, boolean>, id: string, depth: number) => open[id] ?? depth < 1;

export function visibleIds(nodes: JavNode[], depth: number, open: Record<string, boolean>, out: string[] = []): string[] {
  for (const n of nodes) {
    out.push(n.id);
    if (n.children?.length && isOpen(open, n.id, depth)) visibleIds(n.children, depth + 1, open, out);
  }
  return out;
}
/** Ids de los ancestros de `id` (de la raíz hacia abajo), o null si no está en el árbol. */
export function pathTo(nodes: JavNode[], id: string): string[] | null {
  for (const n of nodes) {
    if (n.id === id) return [];
    const sub = n.children ? pathTo(n.children, id) : null;
    if (sub) return [n.id, ...sub];
  }
  return null;
}

