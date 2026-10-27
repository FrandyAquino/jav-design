import type { JavDocument, JavNode } from "./types.ts";

export interface Located {
  node: JavNode;
  parent: JavNode | null;
  siblings: JavNode[];
  index: number;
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

export function locate(doc: JavDocument, id: string): Located | null {
  let found: Located | null = null;
  const visit = (siblings: JavNode[], parent: JavNode | null): boolean => {
    for (let index = 0; index < siblings.length; index++) {
      const node = siblings[index];
      if (node.id === id) {
        found = { node, parent, siblings, index };
        return true;
      }
      if (node.children && visit(node.children, node)) return true;
    }
    return false;
  };
  visit(doc.children, null);
  return found;
}

export function collectIds(doc: JavDocument): Set<string> {
  const ids = new Set<string>();
  walk(doc.children, (n) => {
    ids.add(n.id);
  });
  return ids;
}

export function isDescendant(ancestor: JavNode, id: string): boolean {
  let hit = false;
  walk(ancestor.children ?? [], (n) => {
    if (n.id === id) hit = true;
  });
  return hit;
}

export function components(doc: JavDocument): JavNode[] {
  const out: JavNode[] = [];
  walk(doc.children, (n) => {
    if (n.reusable) out.push(n);
  });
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
