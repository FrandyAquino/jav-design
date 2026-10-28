import type { JavDocument, JavNode, JavPage } from "./types.ts";

export interface Located {
  node: JavNode;
  parent: JavNode | null;
  siblings: JavNode[];
  index: number;
  /** Página donde está el nodo. */
  page: JavPage;
}

export function walk(
  nodes: JavNode[],
  fn: (node: JavNode, parent: JavNode | null, depth: number) => void | false,
  parent: JavNode | null = null,
  depth = 0,
): void {
  for (const node of nodes) {
    if (fn(node, parent, depth) === false) continue;
    if (node.children) walk(node.children, fn, node, depth + 1);
  }
}

/** Busca un nodo por id en todas las páginas (los ids son únicos en todo el documento). */
export function locate(doc: JavDocument, id: string): Located | null {
  let found: Located | null = null;
  const visit = (page: JavPage, siblings: JavNode[], parent: JavNode | null): boolean => {
    for (let index = 0; index < siblings.length; index++) {
      const node = siblings[index];
      if (node.id === id) {
        found = { node, parent, siblings, index, page };
        return true;
      }
      if (node.children && visit(page, node.children, node)) return true;
    }
    return false;
  };
  for (const page of doc.pages) if (visit(page, page.children, null)) break;
  return found;
}

/** Ids de nodos de todas las páginas más los de las propias páginas (comparten espacio). */
export function collectIds(doc: JavDocument): Set<string> {
  const ids = new Set<string>();
  for (const page of doc.pages) {
    ids.add(page.id);
    walk(page.children, (n) => {
      ids.add(n.id);
    });
  }
  return ids;
}

export function isDescendant(ancestor: JavNode, id: string): boolean {
  let hit = false;
  walk(ancestor.children ?? [], (n) => {
    if (n.id === id) hit = true;
  });
  return hit;
}

/** Componentes (`reusable`) de todas las páginas, en orden de página. */
export function components(doc: JavDocument): JavNode[] {
  const out: JavNode[] = [];
  for (const page of doc.pages) {
    walk(page.children, (n) => {
      if (n.reusable) out.push(n);
    });
  }
  return out;
}

/** Copia acotada en profundidad, para respuestas compactas a los agentes. */
export function truncate(node: JavNode, depth: number): JavNode & { childCount?: number } {
  if (!node.children) return { ...node };
  if (depth <= 0) {
    const { children, ...rest } = node;
    return { ...rest, childCount: children.length };
  }
  return { ...node, children: node.children.map((c) => truncate(c, depth - 1)) };
}
