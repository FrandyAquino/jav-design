import type { Kit } from "../kits.ts";
import { BROTE_KIT } from "./brote/index.ts";
import { FOLIO_KIT } from "./folio/index.ts";
import { PULSO_KIT } from "./pulso/index.ts";

/**
 * Kits propios con identidad distinta (spec 033 · D13), en el orden del panel: editorial, técnico y amable.
 * Cada uno luce una familia de iconos (Folio · Phosphor, Pulso · Material Symbols, Brote · Lucide).
 */
export const OWN_KITS: Kit[] = [FOLIO_KIT, PULSO_KIT, BROTE_KIT];
