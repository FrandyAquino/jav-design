/**
 * Árbol del mensaje de Figma (spec 026 · D5, T3). Puro.
 *
 * - Clave de nodo `"${sessionID}:${localID}"` (`FigNode.key`). `phase: "REMOVED"` → fuera. Un `NodeChange`
 *   repetido: gana el primero.
 * - Hijos por `parentIndex.guid`, ordenados por `parentIndex.position` comparando **unidades de código**
 *   (nunca `localeCompare`) y, a igualdad, por clave (también por unidades de código): el orden no depende
 *   del orden de llegada. En Figma el primer hijo es el de abajo (atrás), como en Jav: se copia tal cual.
 * - Raíz = el primer `DOCUMENT`; páginas = sus hijos `CANVAS` (los `internalOnly` aparte: no se importan, pero
 *   sus `SYMBOL` resuelven instancias). Sin `DOCUMENT` (posible en el portapapeles), las páginas son los
 *   `CANVAS` cuyo padre no está.
 * - Lo que no se alcanza desde la raíz (huérfanos y ciclos) se descarta y se cuenta en `orphans`. Recorrido
 *   iterativo con conjunto de visitados: un ciclo no se recorre nunca dos veces.
 */
import type { FigMessage, FigNode } from "./figTypes.ts";

export interface FigTree {
  /** Nodos vivos (sin `REMOVED`) por clave, también los no alcanzables. */
  byKey: Map<string, FigNode>;
  /** Hijos ordenados por clave del padre (solo de nodos vivos). */
  children: Map<string, FigNode[]>;
  root: FigNode | null;
  /** `CANVAS` que se importan, en orden. */
  pages: FigNode[];
  /** `CANVAS` con `internalOnly`. */
  internalPages: FigNode[];
  /** Claves alcanzables desde la raíz (o desde las páginas, sin raíz). */
  reachable: Set<string>;
  /** Nodos vivos que no se alcanzan (sin padre, padre borrado o ciclo). */
  orphans: number;
}

/** Compara dos cadenas por unidades de código UTF-16 (orden de Figma para `position`). */
export function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const byPosition = (a: FigNode, b: FigNode): number =>
  compareCodeUnits(a.parentIndex?.position ?? "", b.parentIndex?.position ?? "") || compareCodeUnits(a.key, b.key);

export function buildFigTree(message: FigMessage): FigTree {
  const byKey = new Map<string, FigNode>();
  for (const node of message.nodeChanges) {
    if (node.phase === "REMOVED" || byKey.has(node.key)) continue;
    byKey.set(node.key, node);
  }
  const children = new Map<string, FigNode[]>();
  let root: FigNode | null = null;
  for (const node of byKey.values()) {
    if (node.type === "DOCUMENT" && !root) root = node;
    const parent = node.parentIndex ? `${node.parentIndex.guid.sessionID}:${node.parentIndex.guid.localID}` : null;
    if (parent === null || parent === node.key) continue;
    let list = children.get(parent);
    if (!list) children.set(parent, (list = []));
    list.push(node);
  }
  for (const list of children.values()) list.sort(byPosition);

  const starts: FigNode[] = [];
  if (root) starts.push(root);
  else {
    for (const node of byKey.values()) {
      const parent = node.parentIndex ? `${node.parentIndex.guid.sessionID}:${node.parentIndex.guid.localID}` : null;
      if (node.type === "CANVAS" && (parent === null || !byKey.has(parent))) starts.push(node);
    }
    starts.sort(byPosition);
  }

  const reachable = new Set<string>();
  const stack = [...starts];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (reachable.has(node.key)) continue;
    reachable.add(node.key);
    for (const c of children.get(node.key) ?? []) if (!reachable.has(c.key)) stack.push(c);
  }

  const canvases = root ? (children.get(root.key) ?? []).filter((n) => n.type === "CANVAS") : starts;
  return {
    byKey,
    children,
    root,
    pages: canvases.filter((p) => p.internalOnly !== true),
    internalPages: canvases.filter((p) => p.internalOnly === true),
    reachable,
    orphans: byKey.size - reachable.size,
  };
}

/** Hijos ordenados de un nodo (vacío si no tiene). */
export const childrenOf = (tree: FigTree, node: FigNode): FigNode[] => tree.children.get(node.key) ?? [];

/** Nodos del subárbol (el propio incluido), con tope para no recorrer de más. */
export function subtreeSize(tree: FigTree, node: FigNode, cap = Number.MAX_SAFE_INTEGER): number {
  let n = 0;
  const seen = new Set<string>();
  const stack = [node];
  while (stack.length > 0 && n < cap) {
    const cur = stack.pop()!;
    if (seen.has(cur.key)) continue;
    seen.add(cur.key);
    n++;
    for (const c of childrenOf(tree, cur)) stack.push(c);
  }
  return n;
}
