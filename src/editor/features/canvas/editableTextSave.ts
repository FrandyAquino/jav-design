import { remapRuns, textRunsKey, type TextRun } from "../../../core/model/textRuns.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import type { Op } from "../../../core/operations/ops.ts";
import { boundEditOps } from "../../../core/operations/instanceOps.ts";

/**
 * Guardado del texto en edición (U9), puro para poder probarlo. Una edición fija al montarse su destino
 * (documento, página, capa) y una generación; cada envío y cada respuesta se comprueban contra ese destino.
 */
export interface TextEditPin { docId: string; pageId: string; id: string; generation: number }
export interface TextState { text: string; runs: TextRun[] | undefined }

let generations = 0;
/** Generación nueva por edición montada: una respuesta tardía de otra edición nunca cierra esta. */
export const nextGeneration = () => ++generations;

const sameRuns = (a: readonly TextRun[] | undefined, b: readonly TextRun[] | undefined) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
export const sameState = (a: TextState, b: TextState) => a.text === b.text && sameRuns(a.runs, b.runs);

/**
 * Ops de un guardado o null si no hay cambios. Siempre llevan la guarda `expectedTextRuns` de lo último
 * confirmado. Un texto vinculado a una propiedad escribe la propiedad (`boundEditOps`) en el mismo lote que una
 * guarda vacía sobre la capa; nunca guarda tramos (el formato vinculado es del componente). Si las marcas son
 * las que el servidor obtendría remapeando, basta el texto (un override sigue al componente).
 */
export function planTextSave(doc: JavDocument | null, id: string, draft: TextState, saved: TextState): { ops: Op[]; intent: string } | null {
  if (sameState(draft, saved)) return null;
  const expectedTextRuns = textRunsKey(saved.text, saved.runs);
  const bound = doc ? boundEditOps(doc, id, { text: draft.text }) : null;
  if (bound) {
    if (draft.text === saved.text) return null;
    return { intent: "Cambiar propiedad", ops: [{ op: "update", id, expectedTextRuns, props: {} }, ...bound] };
  }
  const derived = remapRuns(saved.text, saved.runs, draft.text);
  const props: Record<string, unknown> = sameRuns(draft.runs, derived) && draft.text !== saved.text
    ? { text: draft.text }
    : { text: draft.text, textRuns: draft.runs ?? (id.includes("/") ? [] : null) };
  return { intent: "Editar texto", ops: [{ op: "update", id, expectedTextRuns, props }] };
}

/** ¿Sigue vigente el destino fijado? (misma edición montada, mismo documento y página, capa en edición). */
export function pinCurrent(pin: TextEditPin, alive: number, state: { docId: string; pageId: string; editingText: string | null }): boolean {
  return alive === pin.generation && state.docId === pin.docId && state.pageId === pin.pageId && state.editingText === pin.id;
}
