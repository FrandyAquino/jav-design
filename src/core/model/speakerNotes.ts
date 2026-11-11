import type { JavNode, NodeType } from "./types.ts";

/**
 * Notas del presentador (spec 036 · D3): texto plano en el frame raíz que es la diapositiva. No se pinta ni se
 * exporta. Vienen de documentos importados, librerías y agentes, así que son datos hostiles (S3): tope de largo y sin
 * caracteres de control, salvo salto de línea y tabulador, para que no lleguen a la UI ni a los prompts secuencias
 * que cambien cómo se ve o se lee el texto.
 */

export const MAX_SPEAKER_NOTES = 5000;

export const SPEAKER_NOTES_TYPE_MESSAGE = "speakerNotes: solo un frame lleva notas del presentador";
export const SPEAKER_NOTES_LENGTH_MESSAGE = `speakerNotes: máximo ${MAX_SPEAKER_NOTES} caracteres`;
export const SPEAKER_NOTES_CONTROL_MESSAGE = "speakerNotes: sin caracteres de control (solo saltos de línea y tabuladores)";

// Categoría Cc de Unicode (C0, DEL y C1) menos \n y \t. \r también fuera: el editor normaliza a \n.
const CONTROL = /[^\P{Cc}\n\t]/u;

export function speakerNotesProblem(value: string): string | null {
  if (value.length > MAX_SPEAKER_NOTES) return SPEAKER_NOTES_LENGTH_MESSAGE;
  if (CONTROL.test(value)) return SPEAKER_NOTES_CONTROL_MESSAGE;
  return null;
}

export function speakerNotesPropProblem(type: NodeType | string, props: object): string | null {
  const v = (props as Record<string, unknown>).speakerNotes;
  return v !== undefined && v !== null && type !== "frame" ? SPEAKER_NOTES_TYPE_MESSAGE : null;
}

/** Claves que `speakerNotesPropProblem` rechazaría (para `repairDocument`). */
export function disallowedSpeakerNotesKeys(type: NodeType | string, props: object): string[] {
  return speakerNotesPropProblem(type, props) ? ["speakerNotes"] : [];
}

/** Notas de un frame; "" si no es frame, no tiene o el valor no es texto. */
export function speakerNotesOf(node: JavNode | undefined): string {
  return node?.type === "frame" && typeof node.speakerNotes === "string" ? node.speakerNotes : "";
}
