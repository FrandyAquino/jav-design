import { slotLabel } from "../../../core/model/slots.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument } from "../../../core/model/types.ts";

/**
 * Indicador de slots en el canvas (spec 030 · D7). Puro: qué se pinta para cada `[data-jav-slot]` medido.
 * - Vacío: caja discontinua; con etiqueta si en pantalla mide ≥ 72 × 24; solo la caja hasta 24 × 16; menos, nada.
 * - Con contenido: contorno solo si la instancia (o algo de dentro, o el propio slot) está seleccionada o con hover.
 * - Interactuar: nada. Como mucho los 200 primeros slots de la página.
 */

export const SLOT_MARK_CAP = 200;
export const SLOT_LABEL_MIN = { w: 72, h: 24 } as const;
export const SLOT_BOX_MIN = { w: 24, h: 16 } as const;
/** Margen de la etiqueta dentro de la caja (4 px por lado). */
export const SLOT_LABEL_INSET = 8;

export interface SlotMeasure {
  /** `data-jav-id` del frame slot: el id del componente o `inst/slot` en una instancia. */
  id: string;
  name: string;
  empty: boolean;
  /** Tamaño sin girar en px de pantalla. */
  w: number;
  h: number;
  /** Algo seleccionado o con hover está dentro del slot (contenido, en el DOM). */
  inside: boolean;
}

export type SlotMark = { id: string; kind: "empty"; label: string | null; labelMax: number } | { id: string; kind: "outline" };

/** Id del slot en su componente: el último segmento del `data-jav-id` (`card1/card-body` → `card-body`). */
export function slotIdOf(id: string): string {
  const at = id.lastIndexOf("/");
  return at >= 0 ? id.slice(at + 1) : id;
}

/** Nombre del slot para la etiqueta: el del frame del componente (una línea, recortado); si no está, su id. */
export function slotNameOf(doc: JavDocument, id: string): string {
  const own = locate(doc, id)?.node ?? locate(doc, slotIdOf(id))?.node;
  return own ? slotLabel(own) : slotIdOf(id);
}

/** ¿`s` es la instancia (o una instancia anidada expandida) que contiene el frame slot `id`, o el propio slot? */
function hosts(s: string | null, id: string): boolean {
  return !!s && (s === id || id.startsWith(`${s}/`));
}

export function slotMarks(
  items: readonly SlotMeasure[],
  ctx: { selection: readonly string[]; hover: string | null; interact: boolean },
): SlotMark[] {
  if (ctx.interact) return [];
  const out: SlotMark[] = [];
  for (const m of items.slice(0, SLOT_MARK_CAP)) {
    if (m.empty) {
      if (m.w >= SLOT_LABEL_MIN.w && m.h >= SLOT_LABEL_MIN.h) out.push({ id: m.id, kind: "empty", label: m.name, labelMax: m.w - SLOT_LABEL_INSET });
      else if (m.w >= SLOT_BOX_MIN.w && m.h >= SLOT_BOX_MIN.h) out.push({ id: m.id, kind: "empty", label: null, labelMax: 0 });
      continue;
    }
    const active = m.inside || hosts(ctx.hover, m.id) || ctx.selection.some((s) => hosts(s, m.id));
    if (active) out.push({ id: m.id, kind: "outline" });
  }
  return out;
}
