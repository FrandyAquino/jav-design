import { applyScenarioOps, scopeOf, type ContentScenario } from "../../../../core/content/scenarios.ts";
import type { JavDocument } from "../../../../core/model/types.ts";
import type { Op } from "../../../../core/operations/ops.ts";

/**
 * Decide si se puede aplicar ahora, con la revisión ya confirmada. Puro para probar cada rechazo; el servidor vuelve
 * a comprobar texto y alcance de cada op en el mismo commit.
 */
export function planApply(input: {
  docId: string; rootId: string; scenario: ContentScenario; proofSequence: number; sequence: number | null;
  state: { docId: string; doc: JavDocument | null; patches: Record<string, unknown> };
}): { ops: Op[]; page: string } | { error: string } {
  const { state } = input;
  if (state.docId !== input.docId || !state.doc) return { error: "La ventana muestra otro documento; no se ha cambiado nada." };
  if (Object.keys(state.patches).length) return { error: "Hay una edición en curso. Termínala y vuelve a aplicar." };
  if (input.sequence !== input.proofSequence) return { error: "El documento cambió mientras se confirmaba. Revisa el escenario y vuelve a aplicar." };
  const scope = scopeOf(state.doc, input.rootId), ops = applyScenarioOps(state.doc, input.rootId, input.scenario);
  if (!scope || !ops) return { error: "El escenario ya no coincide con el documento. Revísalo antes de aplicar; no se ha cambiado nada." };
  return { ops, page: scope.page };
}
