import { remapRuns, textRunsKey, type TextRun } from "../../../core/model/textRuns.ts";
import { locate, walk } from "../../../core/model/tree.ts";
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
 * Ops de un guardado o null si no hay cambios, con la guarda `expectedTextRuns` de lo último confirmado y el
 * estado que quedará confirmado (`expected`), con las mismas reglas que resuelve el servidor (las pruebas lo
 * contrastan con `applyOps` + `findResolved`): así lo «guardado» coincide siempre con lo resuelto (overrides,
 * propiedades vinculadas). Los tramos van siempre explícitos (`[]` en un override = sin formato): se guarda lo que
 * la persona ve, no una deducción. Un texto vinculado escribe la propiedad (`boundEditOps`) con una guarda vacía
 * sobre la capa y nunca guarda tramos (el formato vinculado es del componente).
 */
export function planTextSave(doc: JavDocument | null, id: string, draft: TextState, saved: TextState): { ops: Op[]; intent: string; expected: TextState } | null {
  if (sameState(draft, saved)) return null;
  const expectedTextRuns = textRunsKey(saved.text, saved.runs);
  const bound = doc ? boundEditOps(doc, id, { text: draft.text }) : null;
  if (bound) {
    if (draft.text === saved.text) return null;
    // La propiedad sustituye al override (`setInstance` lo retira con sus tramos) y la capa del componente se
    // remapea con la regla única: eso es lo que queda confirmado.
    const layer = componentLayer(doc!, id);
    return { intent: "Cambiar propiedad", ops: [{ op: "update", id, expectedTextRuns, props: {} }, ...bound], expected: { text: draft.text, runs: layer ? remapRuns(layer.text ?? "", layer.textRuns, draft.text) : undefined } };
  }
  // Tramos explícitos: lo confirmado es exactamente el borrador (`[]` en un override = sin formato).
  const runs = draft.runs?.length ? draft.runs : undefined;
  return { intent: "Editar texto", ops: [{ op: "update", id, expectedTextRuns, props: { text: draft.text, textRuns: runs ?? (id.includes("/") ? [] : null) } }], expected: { text: draft.text, runs } };
}

/** Capa de texto del componente para `instancia/capa` (la base de una propiedad vinculada). */
function componentLayer(doc: JavDocument, id: string) {
  const slash = id.indexOf("/");
  if (slash <= 0) return null;
  const inst = locate(doc, id.slice(0, slash))?.node;
  const comp = inst?.ref ? locate(doc, inst.ref)?.node : undefined;
  let hit: { text?: string; textRuns?: TextRun[] } | null = null;
  const key = id.slice(slash + 1);
  if (comp) walk(comp.children ?? [], (n) => { if (n.id === key && n.type === "text") hit = n; });
  return hit as { text?: string; textRuns?: TextRun[] } | null;
}

/** ¿Sigue vigente el destino fijado? (misma edición montada, mismo documento y página, capa en edición). */
export function pinCurrent(pin: TextEditPin, alive: number, state: { docId: string; pageId: string; editingText: string | null }): boolean {
  return alive === pin.generation && state.docId === pin.docId && state.pageId === pin.pageId && state.editingText === pin.id;
}

/**
 * Historial local de la edición (U9): el editor vuelve a pintar el DOM en cada entrada y eso borra el deshacer
 * nativo del navegador, así que ⌘Z/⇧⌘Z mientras se edita recorren estos pasos (texto, tramos y selección).
 * Escribir seguido se agrupa en un paso; formatear, pegar, borrar tras escribir o una composición IME abren uno nuevo.
 * Acotado a `HISTORY_MAX` pasos.
 */
export const HISTORY_MAX = 200;
export interface HistoryEntry extends TextState { sel: [number, number] | null }
export type EditKind = "type" | "delete" | "paste" | "format" | "ime" | "other";

export class TextEditHistory {
  private past: HistoryEntry[] = [];
  private future: HistoryEntry[] = [];
  private lastKind: EditKind | null = null;
  private lastAt = 0;
  /** Registra `before` como paso antes de un cambio. Escribir o borrar seguido (< 1 s) se agrupa. */
  record(before: HistoryEntry, kind: EditKind, now: number): void {
    const merge = (kind === "type" || kind === "delete") && kind === this.lastKind && now - this.lastAt < 1000;
    if (!merge) {
      this.past.push(before);
      if (this.past.length > HISTORY_MAX) this.past.shift();
    }
    this.future = [];
    this.lastKind = kind;
    this.lastAt = now;
  }
  undo(current: HistoryEntry): HistoryEntry | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(current);
    this.lastKind = null;
    return prev;
  }
  redo(current: HistoryEntry): HistoryEntry | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(current);
    this.lastKind = null;
    return next;
  }
}

/** Tipo de edición de un `InputEvent.inputType` (para agrupar pasos del historial). */
export function editKind(inputType: string): EditKind {
  if (inputType.startsWith("insertFromPaste") || inputType === "insertFromDrop") return "paste";
  if (inputType.startsWith("delete")) return "delete";
  if (inputType === "insertCompositionText") return "ime";
  if (inputType.startsWith("insert")) return "type";
  return "other";
}
