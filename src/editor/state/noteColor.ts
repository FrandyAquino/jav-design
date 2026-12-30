import { NOTE_COLORS } from "../../core/library/stickyNote.ts";

const KEY = "jav.noteColor";
let last: string | null = null;

/** Color de la próxima nota: el último que eligió la persona (un id desconocido vuelve al primero). */
export function noteColor(): string {
  if (last === null) try { last = localStorage.getItem(KEY) ?? ""; } catch { last = ""; }
  return NOTE_COLORS.some((c) => c.id === last) ? last! : NOTE_COLORS[0]!.id;
}
export function rememberNoteColor(id: string) {
  last = id;
  try { localStorage.setItem(KEY, id); } catch { /* Vale para esta ventana. */ }
}
