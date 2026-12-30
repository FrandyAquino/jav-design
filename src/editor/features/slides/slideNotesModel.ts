import { MAX_SPEAKER_NOTES, speakerNotesProblem } from "../../../core/model/speakerNotes.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import type { Op } from "../../../core/operations/ops.ts";

export const NOTES_INTENT = "Notas del presentador";
/** El contador aparece cerca del tope (spec 036 · D4). */
export const NOTES_COUNTER_FROM = 4500;
export const NOTES_WARN_FROM = 4800;
import { slideIndexOf, type Slide } from "../../lib/slides.ts";

/**
 * Texto del campo → lo que se guarda: `\r\n` y `\r` pasan a `\n`, se quitan los demás controles (salvo `\t`) y se
 * recorta al tope sin partir un par sustituto. `trimmed` avisa de que se perdió texto.
 */
export function normalizeNotes(raw: string): { text: string; trimmed: boolean } {
  let text = raw.replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]/gu, "");
  let trimmed = false;
  if (text.length > MAX_SPEAKER_NOTES) {
    let end = MAX_SPEAKER_NOTES;
    const last = text.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end -= 1;
    text = text.slice(0, end);
    trimmed = true;
  }
  return { text, trimmed };
}

/** Un `update` de `speakerNotes` (`null` si queda vacío) o nada si no cambió respecto a lo guardado. */
export function notesOps(slideId: string, saved: string, draft: string): { ops: Op[]; trimmed: boolean } {
  const { text, trimmed } = normalizeNotes(draft);
  if (text === saved || speakerNotesProblem(text)) return { ops: [], trimmed: false };
  return { ops: [{ op: "update", id: slideId, props: { speakerNotes: text === "" ? null : text }, expectedSpeakerNotes: saved }], trimmed };
}

/** «4.620 / 5.000» desde 4500; null antes. */
export function notesCounter(length: number): { label: string; warn: boolean } | null {
  if (length < NOTES_COUNTER_FROM) return null;
  const group = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return { label: `${group(length)} / ${group(MAX_SPEAKER_NOTES)}`, warn: length >= NOTES_WARN_FROM };
}

/** Índice de la diapositiva activa: la primera de la selección que pertenece a alguna; -1 si ninguna. */
export function activeSlideIndex(doc: JavDocument, slides: readonly Slide[], selection: readonly string[]): number {
  for (const id of selection) {
    const i = slideIndexOf(doc, slides, id);
    if (i >= 0) return i;
  }
  return -1;
}

/** Resumen de la cabecera «Notas del orador» (Pen ha4WG): «0 palabras», «1 palabra», «12 palabras». */
export function notesWords(text: string): string {
  const n = text.trim() ? text.trim().split(/\s+/u).length : 0;
  return `${n.toLocaleString("es-ES")} ${n === 1 ? "palabra" : "palabras"}`;
}
