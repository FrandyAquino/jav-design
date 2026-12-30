import type { Op } from "./ops.ts";
import type { Bounds } from "./edit.ts";
import { expandInstance } from "../render/resolve.ts";
import { isFreeChild } from "../model/layout.ts";
import { flipPatch, rotatedAabb, type TransformProps } from "../model/transform.ts";
import type { JavDocument, JavNode } from "../model/types.ts";

export type FlipAxis = "x" | "y";

interface Target {
  id: string;
  node: JavNode;
  /** Clave del grupo de hermanos libres (mismo padre, sin layout); null si se voltea solo en su sitio. */
  group: string | null;
  /** Para hijos de instancia: la transformación del componente sin overrides (ver `overrideProps`). */
  base?: TransformProps;
}

/** Busca un nodo y dice si él o algún ancestro está bloqueado; también su padre y página. */
function find(doc: JavDocument, id: string): { node: JavNode; parent: JavNode | null; page: string; locked: boolean } | null {
  let hit: { node: JavNode; parent: JavNode | null; page: string; locked: boolean } | null = null;
  const visit = (nodes: JavNode[], parent: JavNode | null, page: string, inherited: boolean): boolean => {
    for (const n of nodes) {
      const locked = inherited || n.locked === true;
      if (n.id === id) {
        hit = { node: n, parent, page, locked };
        return true;
      }
      if (n.children && visit(n.children, n, page, locked)) return true;
    }
    return false;
  };
  for (const page of doc.pages) if (visit(page.children, null, page.id, false)) break;
  return hit;
}

/** Nodo resuelto de un árbol expandido de instancia, con el bloqueo heredado dentro de él. */
function findExpanded(root: JavNode, id: string, inherited: boolean): { node: JavNode; locked: boolean } | null {
  const locked = inherited || root.locked === true;
  if (root.id === id) return { node: root, locked };
  for (const c of root.children ?? []) {
    const hit = findExpanded(c, id, locked);
    if (hit) return hit;
  }
  return null;
}

/**
 * En un override, `null` quita la clave y vuelve al valor del componente: si el componente trae un
 * valor no neutro, hay que escribir el neutro explícito (0 / false) para que el volteo se vea.
 */
export function overrideProps(patch: Partial<ReturnType<typeof flipPatch>>, base: TransformProps): Record<string, unknown> {
  const out: Record<string, unknown> = { ...patch };
  if (out.rotation === null && base.rotation) out.rotation = 0;
  if (out.flipX === null && base.flipX) out.flipX = false;
  if (out.flipY === null && base.flipY) out.flipY = false;
  return out;
}

function targetOf(doc: JavDocument, id: string): Target | null {
  const slash = id.indexOf("/");
  if (slash > 0) {
    const found = find(doc, id.slice(0, slash));
    if (!found || found.node.type !== "instance") return null;
    const expanded = expandInstance(doc, found.node);
    const hit = expanded && findExpanded(expanded, id, found.locked);
    if (!hit || hit.locked) return null;
    const { overrides: _overrides, ...bare } = found.node;
    const plain = expandInstance(doc, bare);
    const base = (plain && findExpanded(plain, id, false)?.node) ?? {};
    return { id, node: hit.node, group: null, base };
  }
  const found = find(doc, id);
  if (!found || found.locked) return null;
  const free = isFreeChild(found.node, found.parent);
  const group = free ? `${found.page}:${found.parent?.id ?? ""}` : null;
  if (found.node.type === "instance") {
    // La instancia hereda el giro y el volteo de su componente: se parte de lo que se ve.
    const { rotation: _r, flipX: _x, flipY: _y, ...bare } = found.node;
    const base = expandInstance(doc, bare as JavNode);
    if (base && (base.rotation || base.flipX || base.flipY)) {
      const { rotation = base.rotation, flipX = base.flipX, flipY = base.flipY } = found.node;
      return { id, node: { ...found.node, rotation, flipX, flipY }, group, base };
    }
  }
  return { id, node: found.node, group };
}

/** Capas que se pueden transformar, sin repetir ni bloqueadas. */
export function targetsOf(doc: JavDocument, ids: readonly string[]): Target[] {
  return [...new Set(ids)].flatMap((id) => targetOf(doc, id) ?? []);
}

/** Caja visual (AABB en el padre): la medida o, si no hay, la de x/y/width/height numéricos girada. */
export function visualBox(node: JavNode, measured: Bounds | undefined): Bounds | null {
  if (measured) return measured;
  const { x, y, width, height } = node as { x?: unknown; y?: unknown; width?: unknown; height?: unknown };
  if (typeof x !== "number" || typeof y !== "number" || typeof width !== "number" || typeof height !== "number") return null;
  const aabb = rotatedAabb(width, height, node.rotation ?? 0);
  return { x: x + width / 2 - aabb.w / 2, y: y + height / 2 - aabb.h / 2, w: aabb.w, h: aabb.h };
}

/**
 * Voltea la selección en ejes de pantalla (spec 013 · D8): cada capa alterna su volteo y cambia el signo
 * de su rotación (`flipPatch`). Si hay varias hermanas libres (raíz o frame sin layout, mismo padre), además
 * se reflejan sus posiciones respecto al centro de la caja que las envuelve. Las de auto layout y las de
 * dentro de instancias (override) se voltean en su sitio; las bloqueadas se saltan. `bounds` = cajas
 * visuales medidas en el padre (AABB). Devuelve [] si no hay nada que voltear.
 */
export function flipOps(doc: JavDocument, ids: readonly string[], bounds: Record<string, Bounds>, axis: FlipAxis): Op[] {
  const targets = targetsOf(doc, ids);

  // Desplazamiento de posición por id, solo para grupos de ≥ 2 hermanas libres con caja conocida (todo o nada).
  const shift = new Map<string, number>();
  const groups = new Map<string, Target[]>();
  for (const t of targets) if (t.group) groups.set(t.group, [...(groups.get(t.group) ?? []), t]);
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const boxes = members.map((m) => visualBox(m.node, bounds[m.id]));
    if (boxes.some((b) => !b)) continue;
    const start = (b: Bounds) => (axis === "x" ? b.x : b.y);
    const size = (b: Bounds) => (axis === "x" ? b.w : b.h);
    const min = Math.min(...boxes.map((b) => start(b!)));
    const max = Math.max(...boxes.map((b) => start(b!) + size(b!)));
    members.forEach((m, i) => {
      const b = boxes[i]!;
      // Borde reflejado: 2·centro − borde opuesto; se aplica como delta (igual que moveOps).
      shift.set(m.id, min + max - (start(b) + size(b)) - start(b));
    });
  }

  return targets.map((t): Op => {
    const patch = flipPatch(t.node, axis);
    const props: Record<string, unknown> = t.base ? overrideProps(patch, t.base) : { ...patch };
    // Sin rotación previa, `rotation: null` no cambia nada: no se envía.
    if (props.rotation === null && t.node.rotation === undefined) delete props.rotation;
    const d = shift.get(t.id);
    if (d) {
      const key = axis === "x" ? "x" : "y";
      const b = bounds[t.id] ?? visualBox(t.node, undefined)!;
      const current = t.node[key] ?? (axis === "x" ? b.x : b.y);
      props[key] = Math.round(current + d);
    }
    return { op: "update", id: t.id, props };
  });
}
