import { isNoteNode } from "../../../core/model/note.ts";
import { locate, walk } from "../../../core/model/tree.ts";
import { textRunsKey, type TextRun } from "../../../core/model/textRuns.ts";
import { findResolved } from "../../../core/render/resolve.ts";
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
 * ¿Se borra la capa si su texto queda vacío? Quedaría invisible y sin sitio donde pulsarla. Se conserva en una nota, en
 * una instancia (también si su raíz o su slot es el texto) y dentro de un componente, donde otras capas pueden depender de ella.
 */
function deletableWhenEmpty(doc: JavDocument, id: string): boolean {
  const found = id.includes("/") ? null : locate(doc, id);
  if (found?.node.type !== "text" || (found.parent && isNoteNode(found.parent))) return false;
  let kept = false;
  walk(found.page.children, (n) => { if (n.reusable || n.type === "instance") walk([n], (inner) => { if (inner.id === id) kept = true; }); });
  return !kept;
}

/**
 * Ops de un guardado o null si no hay cambios, con la guarda `expectedTextRuns` de lo último confirmado. Los tramos
 * van siempre explícitos (`[]` en un override = sin formato): se guarda lo que la persona ve. Un texto vinculado
 * escribe la propiedad (`boundEditOps`) con una guarda vacía sobre la capa y nunca guarda tramos (el formato
 * vinculado es del componente). Nada aquí predice el resultado: lo confirmado se lee después del documento
 * sincronizado (`confirmedState`), porque solo esa revisión refleja cambios ajenos del componente.
 *
 * `closing`: la edición termina. Solo entonces un texto vacío borra su capa, con la misma guarda en el mismo lote: si
 * otra ventana o un agente escribió ahí mientras tanto, lo suyo se queda.
 */
export function planTextSave(doc: JavDocument | null, id: string, draft: TextState, saved: TextState, closing = false): { ops: Op[]; intent: string; deletes?: true } | null {
  const expectedTextRuns = textRunsKey(saved.text, saved.runs);
  if (closing && !draft.text.trim() && doc && deletableWhenEmpty(doc, id)) {
    // Vacío al entrar y rellenado por otro: no hay nada que borrar ni que guardar.
    if (sameState(draft, saved) && confirmedState(doc, id)?.text.trim()) return null;
    return { intent: "Borrar texto vacío", ops: [{ op: "update", id, expectedTextRuns, props: {} }, { op: "delete", id }], deletes: true };
  }
  if (sameState(draft, saved)) return null;
  const bound = doc ? boundEditOps(doc, id, { text: draft.text }) : null;
  if (bound) {
    if (draft.text === saved.text) return null;
    return { intent: "Cambiar propiedad", ops: [{ op: "update", id, expectedTextRuns, props: {} }, ...bound] };
  }
  const runs = draft.runs?.length ? draft.runs : undefined;
  return { intent: "Editar texto", ops: [{ op: "update", id, expectedTextRuns, props: { text: draft.text, textRuns: runs ?? (id.includes("/") ? [] : null) } }] };
}

/** Texto y tramos RESUELTOS de la capa en un documento (lo que el servidor compara en la guarda). */
export function confirmedState(doc: JavDocument | null, id: string): TextState | null {
  const node = doc ? findResolved(doc, id) : null;
  return node?.type === "text" ? { text: node.text ?? "", runs: node.textRuns?.length ? node.textRuns : undefined } : null;
}

/** Aviso cuando no se sabe si el lote se aplicó (sin respuesta, o aceptado sin revisión comprobable). Nunca se reenvía. */
export const UNCERTAIN_SAVE = "No se pudo confirmar si el cambio se aplicó. No se reenviará: pulsa Esc para cerrar y revisa el texto.";

/**
 * Resultado de un guardado aceptado: solo es «confirmado» lo leído de la revisión alcanzada y con el texto enviado
 * (en otro caso hubo un cambio ajeno entre medias o la revisión no llegó). Nunca se toma lo enviado por confirmado.
 */
export function reconcileConfirmed(confirmed: TextState | null, submitted: TextState): { kind: "confirmed"; state: TextState } | { kind: "uncertain" } {
  return confirmed && confirmed.text === submitted.text ? { kind: "confirmed", state: confirmed } : { kind: "uncertain" };
}

/**
 * Base para lo que quede por guardar cuando un lote se ACEPTÓ con la edición ya cerrada. Sin revisión que lo confirme,
 * un texto propio vale tal como se envió (texto y tramos van explícitos y la guarda del servidor detecta cambios
 * ajenos). En uno vinculado los tramos los decide el componente: sin leerlos no hay base fiable y no se envía más.
 */
export function acceptedBase(confirmed: TextState | null, submitted: TextState, bound: boolean): { saved: TextState; reliable: boolean } {
  const seen = reconcileConfirmed(confirmed, submitted);
  return seen.kind === "confirmed" ? { saved: seen.state, reliable: true } : { saved: submitted, reliable: !bound };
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
