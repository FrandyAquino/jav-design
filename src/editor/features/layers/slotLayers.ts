import { reorderIndex } from "../../../core/operations/edit.ts";
import type { Op } from "../../../core/operations/ops.ts";
import { isSlotFrame, slotContent, slotHostId, slotsOf } from "../../../core/model/slots.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../core/model/types.ts";

/**
 * Capas con slots (spec 030 · D10). Puro: qué dice cada fila de contenido de una instancia y a dónde va una capa
 * al soltarla en el árbol. El panel solo lo pinta y manda el `move`.
 */

export type LayerDropPos = "before" | "after" | "inside";

/** Lo que una fila de contenido de instancia añade a su nombre. */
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

/** Texto extra del nombre accesible de la fila («, en el slot Cuerpo» / «, fuera de slot»). */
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

/**
 * `move` para soltar `movingId` respecto a la fila `targetId`, o null si no hay nada que hacer
 * (misma posición, destino inválido o junto a contenido huérfano).
 */
export function layerDropMove(doc: JavDocument, movingId: string, targetId: string, pos: LayerDropPos): Extract<Op, { op: "move" }> | null {
  if (movingId === targetId) return null;
  const target = locate(doc, targetId);
  const current = locate(doc, movingId);
  if (!target || !current) return null;

  if (pos === "inside") {
    const node = target.node;
    if (node.type === "instance") {
      const slots = node.ref ? slotsOf(doc, node.ref) : [];
      if (slots.length !== 1) return null;
      return { op: "move", id: movingId, parent: `${node.id}/${slots[0].id}` };
    }
    if (node.type !== "frame" && node.type !== "group") return null;
    if (isSlotFrame(node)) return null;
    return { op: "move", id: movingId, parent: targetId };
  }

  const at = pos === "after" ? 1 : 0;
  // Junto a contenido de un slot: se mueve a ese slot, con índice dentro del slot.
  if (target.parent?.type === "instance") {
    const host = slotHostId(doc, targetId);
    if (!host) return null; // huérfano: no hay slot en el que caer
    const slotId = target.node.slotOf!;
    const inSlot = target.parent.children!.filter((c) => c.slotOf === slotId);
    const index = reorderIndex(inSlot, movingId, inSlot.findIndex((c) => c.id === targetId) + at);
    if (current.parent?.id === target.parent.id && current.node.slotOf === slotId && inSlot.indexOf(current.node) === index) return null;
    return { op: "move", id: movingId, parent: host, index };
  }

  const index = reorderIndex(target.siblings, movingId, target.index + at);
  if (current.parent?.id === target.parent?.id && current.page === target.page && current.index === index) return null;
  return { op: "move", id: movingId, parent: target.parent?.id ?? null, index };
}
