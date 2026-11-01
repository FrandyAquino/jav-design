import { isSlotFrame, slotOwner, slotProblem } from "../../../core/model/slots.ts";
import type { JavDocument, JavNode } from "../../../core/model/types.ts";
import { removeSlotBlocker } from "../../state/slotActions.ts";
import type { MenuItem } from "./contextMenuModel.ts";

/**
 * Entradas de slot del menú contextual (spec 030 · D9) para una sola capa editable:
 * - frame dentro de un componente, sin slot → «Convertir en slot» (desactivada con el motivo de `slotProblem`);
 * - frame slot → «Quitar slot» (desactivada si alguna instancia tiene contenido en él).
 * Fuera de componentes (y en la raíz del componente) no aparece nada.
 */
export function slotItems(doc: JavDocument, node: JavNode | null): MenuItem[] {
  if (!node || node.type !== "frame" || node.reusable) return [];
  if (!slotOwner(doc, node.id)) return [];
  if (isSlotFrame(node)) {
    return [{ action: "removeSlot", label: "Quitar slot", disabled: removeSlotBlocker(doc, node) ?? undefined }];
  }
  return [{ action: "makeSlot", label: "Convertir en slot", disabled: slotProblem(doc, node.id) ?? undefined }];
}
