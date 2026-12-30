import { moveTray, NEW_TRAY } from "../../services/attachments.ts";
import { useDeckIntent } from "./deckIntent.ts";
import { setSkillChip, useSkillChips } from "./skillChips.ts";
import { omitSelection, useSelectionOmissions } from "./selectionOmissions.ts";

/** Por qué no se puede llevar un borrador a una conversación nueva: allí ya hay otro y ninguno de los dos se pisa. */
export const NEW_TRAY_BUSY = "La conversación nueva ya tiene un borrador. Envíalo o bórralo y vuelve a intentarlo.";

/** Lleva el borrador entero (texto, imágenes y skill) de una conversación a la nueva. false si ya hay algo allí. */
export function moveToNew(from: string): boolean {
  if (useDeckIntent.getState().request || useSkillChips.getState()[NEW_TRAY] || !moveTray(from, NEW_TRAY)) return false;
  omitSelection(NEW_TRAY, useSelectionOmissions.getState().has(from));
  setSkillChip(NEW_TRAY, useSkillChips.getState()[from] ?? null);
  setSkillChip(from, null);
  return true;
}
