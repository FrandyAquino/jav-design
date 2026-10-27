import type { Op } from "./ops.ts";
import { parentLayoutOf } from "./style.ts";
import { locate } from "./tree.ts";
import type { JavDocument, JavNode, Layout } from "./types.ts";

/** Caja de un nodo en coordenadas locales de su padre (medida en el editor). */
export interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const CLIPBOARD_MARK = "jav-design/nodes@1";

export interface ClipboardPayload {
  kind: typeof CLIPBOARD_MARK;
  nodes: JavNode[];
  /** Caja de cada nodo copiado, para poder pegarlo con posición aunque venga de un auto-layout. */
  bounds: Record<string, Bounds>;
}

/** Copia sin ids (se regeneran al insertar). Un componente pegado deja de ser componente. */
export function withoutIds(node: JavNode): Record<string, unknown> {
  const { id: _id, children, reusable: _reusable, ...rest } = node;
  const out: Record<string, unknown> = { ...rest };
  if (children) out.children = children.map(withoutIds);
  return out;
}

export function parseClipboard(text: string): ClipboardPayload | null {
  try {
    const data = JSON.parse(text) as ClipboardPayload;
    return data?.kind === CLIPBOARD_MARK && Array.isArray(data.nodes) ? data : null;
  } catch {
    return null;
  }
}

/**
 * Ops para pegar nodos. Si el destino es libre (raíz o frame sin layout) se colocan
 * con un desplazamiento; si es un auto-layout se añaden al final y se quitan x/y.
 */
export function pasteOps(doc: JavDocument, payload: ClipboardPayload, parentId: string | null, offset = 24): Op[] {
  const parent = parentId ? locate(doc, parentId)?.node : null;
  if (parentId && parent?.type !== "frame") throw new Error("solo se puede pegar dentro de un frame");
  const free = !parent || (parent.layout ?? "none") === "none";
  return payload.nodes.map((n): Op => {
    const node = withoutIds(n);
    if (free) {
      const b = payload.bounds[n.id];
      node.x = Math.round((n.x ?? b?.x ?? 0) + offset);
      node.y = Math.round((n.y ?? b?.y ?? 0) + offset);
    } else {
      delete node.x;
      delete node.y;
    }
    return { op: "insert", parent: parentId, node };
  });
}

function siblingsOf(doc: JavDocument, ids: string[]) {
  if (ids.length === 0) throw new Error("no hay nada seleccionado");
  const located = ids.map((id) => {
    if (id.includes("/")) throw new Error("no se pueden agrupar elementos dentro de una instancia");
    const l = locate(doc, id);
    if (!l) throw new Error(`nodo "${id}" no existe`);
    return l;
  });
  const parent = located[0].parent;
  if (located.some((l) => l.parent?.id !== parent?.id)) throw new Error("para agrupar, los elementos deben tener el mismo padre");
  return { located: located.sort((a, b) => a.index - b.index), parent };
}

/** Dirección y gap que mejor describen cómo están colocadas las cajas. */
export function inferStack(boxes: Bounds[]): { layout: Exclude<Layout, "none">; gap: number; order: number[] } {
  const spread = (vals: number[]) => Math.max(...vals) - Math.min(...vals);
  const horizontal = spread(boxes.map((b) => b.x + b.w / 2)) > spread(boxes.map((b) => b.y + b.h / 2));
  const order = boxes.map((_, i) => i).sort((a, b) => (horizontal ? boxes[a].x - boxes[b].x : boxes[a].y - boxes[b].y));
  const gaps: number[] = [];
  for (let k = 1; k < order.length; k++) {
    const prev = boxes[order[k - 1]];
    const cur = boxes[order[k]];
    gaps.push(horizontal ? cur.x - (prev.x + prev.w) : cur.y - (prev.y + prev.h));
  }
  const gap = gaps.length ? Math.max(0, Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length)) : 0;
  return { layout: horizontal ? "horizontal" : "vertical", gap, order };
}

/**
 * Envuelve hermanos en un frame nuevo. `autoLayout` crea un frame con auto-layout
 * deducido de la posición actual; si no, un grupo libre del tamaño de la selección.
 */
export function groupOps(doc: JavDocument, ids: string[], bounds: Record<string, Bounds>, autoLayout: boolean): Op[] {
  const { located, parent } = siblingsOf(doc, ids);
  const parentLayout = parentLayoutOf(parent);
  const freeParent = parentLayout === "root" || parentLayout === "none";
  const boxes = located.map((l) => bounds[l.node.id] ?? { x: l.node.x ?? 0, y: l.node.y ?? 0, w: 0, h: 0 });
  const minX = Math.min(...boxes.map((b) => b.x));
  const minY = Math.min(...boxes.map((b) => b.y));
  const maxX = Math.max(...boxes.map((b) => b.x + b.w));
  const maxY = Math.max(...boxes.map((b) => b.y + b.h));

  const group: Record<string, unknown> = { type: "frame", name: autoLayout ? "Auto layout" : "Grupo" };
  let order = located.map((_, i) => i);
  if (freeParent) {
    group.x = Math.round(minX);
    group.y = Math.round(minY);
  }
  if (autoLayout || !freeParent) {
    const stack = freeParent
      ? inferStack(boxes)
      : { layout: parentLayout as Exclude<Layout, "none">, gap: parent?.gap ?? 0, order };
    group.layout = stack.layout;
    if (stack.gap) group.gap = stack.gap;
    if (freeParent) order = stack.order;
  } else {
    group.width = Math.round(maxX - minX);
    group.height = Math.round(maxY - minY);
  }

  const ops: Op[] = [{ op: "insert", parent: parent?.id ?? null, index: located[0].index, node: group, as: "group" }];
  for (const i of order) ops.push({ op: "move", id: located[i].node.id, parent: "@group" });
  for (const i of order) {
    const l = located[i];
    const free = group.layout === undefined;
    const props = free
      ? { x: Math.round(boxes[i].x - minX), y: Math.round(boxes[i].y - minY) }
      : { x: null, y: null };
    if (free || l.node.x !== undefined || l.node.y !== undefined) ops.push({ op: "update", id: l.node.id, props });
  }
  return ops;
}

/** Saca los hijos de un frame a su padre (conservando su posición visual) y borra el frame. */
export function ungroupOps(doc: JavDocument, id: string, childBounds: Record<string, Bounds>): Op[] {
  const found = locate(doc, id);
  if (!found) throw new Error(`nodo "${id}" no existe`);
  if (found.node.type !== "frame") throw new Error("solo se pueden desagrupar frames");
  const children = found.node.children ?? [];
  const parentLayout = parentLayoutOf(found.parent);
  const freeParent = parentLayout === "root" || parentLayout === "none";
  const fx = found.node.x ?? 0;
  const fy = found.node.y ?? 0;
  const ops: Op[] = [];
  children.forEach((c, k) => {
    ops.push({ op: "move", id: c.id, parent: found.parent?.id ?? null, index: found.index + 1 + k });
    if (freeParent) {
      const b = childBounds[c.id] ?? { x: c.x ?? 0, y: c.y ?? 0, w: 0, h: 0 };
      const local = (found.node.layout ?? "none") === "none" ? { x: c.x ?? b.x, y: c.y ?? b.y } : b;
      ops.push({ op: "update", id: c.id, props: { x: Math.round(fx + local.x), y: Math.round(fy + local.y) } });
    } else if (c.x !== undefined || c.y !== undefined) {
      ops.push({ op: "update", id: c.id, props: { x: null, y: null } });
    }
  });
  ops.push({ op: "delete", id });
  return ops;
}

/** Índice destino para `move` cuando se suelta antes/después de un hermano. */
export function reorderIndex(siblings: JavNode[], movingId: string, targetIndex: number): number {
  const from = siblings.findIndex((s) => s.id === movingId);
  return from >= 0 && from < targetIndex ? targetIndex - 1 : targetIndex;
}
