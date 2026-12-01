import { groupOps, type Bounds } from "./edit.ts";
import type { Op } from "./ops.ts";
import { isMaskable, maskOf } from "../model/mask.ts";
import { locate, type Located } from "../model/tree.ts";
import type { JavDocument } from "../model/types.ts";

export { isMaskable, MASK_TYPES } from "../model/mask.ts";

/**
 * Acciones de máscara (spec 023 · D9): «Usar como máscara» agrupa la selección en «Grupo de máscara» y marca
 * la capa de abajo; con una capa que ya es la de abajo de un grupo, solo la marca. «Quitar máscara» limpia
 * `mask` y deja el grupo. Las ops pasan por `applyOps` en un solo lote (un ⌘Z).
 */

export const MASK_GROUP_NAME = "Grupo de máscara";

export const MASK_PROBLEMS = {
  selection: "Selecciona la forma de la máscara y las capas que debe recortar",
  instance: "No se puede dentro de una instancia",
  container: "Las capas deben estar en el mismo contenedor",
  locked: "Hay capas bloqueadas en la selección",
  type: "La capa de abajo debe ser una forma o una imagen",
} as const;

export const NOT_A_MASK = "La capa no es una máscara ni un grupo de máscara";

/** La capa es la de abajo de un grupo y todavía no es máscara: se puede marcar sin crear grupo. */
const isBottomOfGroup = (l: Located | null): l is Located =>
  !!l && l.parent?.type === "group" && l.index === 0 && l.node.mask !== true;

/**
 * Motivo por el que no se puede usar como máscara la selección, o null. En este orden: selección
 * (ninguna, o una sola capa que no es la de abajo de un grupo), instancia, mismo contenedor, bloqueo y tipo
 * de la capa de abajo (la de menor índice).
 */
export function maskProblem(doc: JavDocument, ids: readonly string[], locateNode: typeof locate = locate): string | null {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return MASK_PROBLEMS.selection;
  if (unique.length === 1) {
    const l = locateNode(doc, unique[0]);
    if (!isBottomOfGroup(l)) return MASK_PROBLEMS.selection;
    if (l.node.locked) return MASK_PROBLEMS.locked;
    if (!isMaskable(l.node)) return MASK_PROBLEMS.type;
    return null;
  }
  if (unique.some((id) => id.includes("/"))) return MASK_PROBLEMS.instance;
  const found: Located[] = [];
  for (const id of unique) {
    const l = locateNode(doc, id);
    if (!l) return `No existe la capa "${id}"`;
    found.push(l);
  }
  const container = (l: Located) => (l.parent ? `n:${l.parent.id}` : `p:${l.page.id}`);
  if (new Set(found.map(container)).size > 1) return MASK_PROBLEMS.container;
  if (found.some((l) => l.node.locked)) return MASK_PROBLEMS.locked;
  const bottom = found.reduce((a, b) => (b.index < a.index ? b : a));
  if (!isMaskable(bottom.node)) return MASK_PROBLEMS.type;
  return null;
}

/**
 * `groupOps(…, "group")` de la selección, con el grupo llamado «Grupo de máscara», + `mask: true` en la capa
 * de abajo (en su mismo `update` de posición). Con una sola capa que ya es la de abajo de un grupo, solo el
 * `update`. Lanza `Error` con el motivo de `maskProblem` si no se puede.
 */
export function maskOps(doc: JavDocument, ids: readonly string[], bounds: Record<string, Bounds>): Op[] {
  const problem = maskProblem(doc, ids);
  if (problem) throw new Error(problem);
  const unique = [...new Set(ids)];
  if (unique.length === 1) return [{ op: "update", id: unique[0], props: { mask: true } }];
  const bottom = unique.map((id) => locate(doc, id)!).reduce((a, b) => (b.index < a.index ? b : a)).node.id;
  const ops = groupOps(doc, unique, bounds, "group");
  for (const op of ops) {
    if (op.op === "insert" && op.as === "group") (op.node as Record<string, unknown>).name = MASK_GROUP_NAME;
  }
  const own = ops.find((op): op is Extract<Op, { op: "update" }> => op.op === "update" && op.id === bottom);
  if (own) own.props = { ...(own.props as Record<string, unknown>), mask: true };
  else ops.push({ op: "update", id: bottom, props: { mask: true } });
  return ops;
}

/** `update { mask: null }` sobre la máscara (`id` de la máscara o de su grupo). El grupo se queda. */
export function unmaskOps(doc: JavDocument, id: string): Op[] {
  const target = maskTarget(doc, id);
  if (!target) throw new Error(NOT_A_MASK);
  return [{ op: "update", id: target, props: { mask: null } }];
}

/** Id del nodo máscara si `id` es una máscara o un grupo de máscara; si no, null. */
export function maskTarget(doc: JavDocument, id: string): string | null {
  const l = locate(doc, id);
  if (!l) return null;
  if (l.node.type === "group") return maskOf(l.node)?.id ?? null;
  return maskOf(l.parent) === l.node ? l.node.id : null;
}
