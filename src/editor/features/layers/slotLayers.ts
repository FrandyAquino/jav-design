import type { Op } from "../../../core/operations/ops.ts";
import { isSlotFrame, slotContent, containerRefOf, slotHostId, slotsOf } from "../../../core/model/slots.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../core/model/types.ts";
import { blockMoves } from "../canvas/dropTarget.ts";
import { containerChildren } from "../canvas/slotPick.ts";

/**
 * Capas con slots (spec 030 · D10). Puro: qué dice cada fila de contenido de una instancia y a dónde van las capas
 * al soltarlas en el árbol. El panel solo lo pinta y manda el `move`.
 */

export type LayerDropPos = "before" | "after" | "inside";

export interface SlotRowMeta {
  /** Nombre del slot para el chip (solo si el componente tiene ≥ 2 slots). */
  chip: string | null;
  /** Su slot ya no existe: no se pinta. */
  orphan: boolean;
}

/** Metadatos por id de hijo de una instancia; null si no es una instancia con contenido. */
export function slotRowMeta(doc: JavDocument | null, inst: JavNode): Map<string, SlotRowMeta> | null {
  if (!doc || inst.type !== "instance" || !inst.children?.length) return null;
  const slots = inst.ref ? slotsOf(doc, inst.ref) : [];
  const names = new Map(slots.map((s) => [s.id, s.name]));
  const { bySlot, orphans } = slotContent(doc, inst);
  const out = new Map<string, SlotRowMeta>();
  for (const [slotId, nodes] of bySlot) {
    const chip = slots.length >= 2 ? (names.get(slotId) ?? null) : null;
    for (const n of nodes) out.set(n.id, { chip, orphan: false });
  }
  for (const n of orphans) out.set(n.id, { chip: null, orphan: true });
  return out;
}

export function slotRowSuffix(meta: SlotRowMeta | null | undefined): string {
  if (!meta) return "";
  if (meta.orphan) return ", fuera de slot";
  return meta.chip ? `, en el slot ${meta.chip}` : "";
}

/** ¿Acepta soltar «dentro»? Frames y grupos; una instancia solo si su componente tiene exactamente un slot. */
export function acceptsInside(doc: JavDocument | null, node: JavNode): boolean {
  if (isSlotFrame(node)) return false; // su contenido lo ponen las instancias
  if (node.type === "frame" || node.type === "group") return true;
  if (node.type !== "instance" || !doc || !node.ref) return false;
  return slotsOf(doc, node.ref).length === 1;
}

/** ¿Puede caer ahí el bloque entero? */
function layerDropValid(doc: JavDocument, ids: readonly string[], targetId: string, pos: LayerDropPos): boolean {
  const target = locate(doc, targetId);
  if (!target) return false;
  // Dentro de una de las capas que se mueven no hay sitio.
  for (let up = target.parent; up; up = locate(doc, up.id)?.parent ?? null) if (ids.includes(up.id)) return false;
  if (pos === "inside") return !ids.includes(targetId) && acceptsInside(doc, target.node);
  return target.parent?.type !== "instance" || slotHostId(doc, targetId) !== null;
}

/** Movimientos de un lote: el bloque entra junto y en orden en el hueco; los justos, cada uno sobre el resultado del anterior. */
export function layerDropMoves(doc: JavDocument, ids: readonly string[], targetId: string, pos: LayerDropPos): Extract<Op, { op: "move" }>[] {
  // Un destino que no vale lo es para todo el bloque.
  const target = locate(doc, targetId);
  if (!target || !layerDropValid(doc, ids, targetId, pos)) return [];
  const inside = pos === "inside";
  const only = inside && target.node.type === "instance" ? slotsOf(doc, target.node.ref!)[0]!.id : null;
  const parent = only ? `${targetId}/${only}` : inside ? targetId : containerRefOf(doc, targetId);
  const siblings = (parent ? containerChildren(doc, parent) : target.siblings).map((n) => n.id);
  const at = inside ? siblings.length : siblings.indexOf(targetId) + (pos === "after" ? 1 : 0);
  return blockMoves(siblings, ids, at).map(({ id, index }) => ({ op: "move", id, parent, index }));
}
