/**
 * Nombres e ids de documento (Sprint 6 · gestionar documentos): reglas puras que comparten el editor (aviso antes de
 * enviar) y el servidor (la validación de verdad). Un nombre es texto libre de una línea; el id es el del archivo
 * `<id>.jav` y nunca cambia al renombrar.
 */

export const DOCUMENT_NAME_MAX = 120;
/**
 * Id de documento = nombre de su archivo sin `.jav`: minúsculas ASCII, números y guiones, empezando por letra o
 * número. Es lo único que se convierte en ruta (nunca `../` ni `/`); lo comparten el almacén, el historial y las librerías.
 */
export const DOCUMENT_FILE_ID_RE = /^[a-z0-9][a-z0-9-]*$/;
/** Lo mismo con tope de longitud, para ids que llegan de un cliente. */
const DOCUMENT_ID = /^[a-z0-9][a-z0-9-]{0,127}$/;
// Controles, DEL y separadores de línea/párrafo Unicode: el nombre se pinta en una línea (menús, títulos, avisos).
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/;
const COPY_SUFFIX = " (copia)";

export const NAME_EMPTY = "Escribe un nombre.";
export const NAME_CONTROL = "El nombre debe ir en una sola línea, sin caracteres de control.";
export const nameTooLong = (max = DOCUMENT_NAME_MAX) => `Máximo ${max} caracteres.`;

export function isDocumentId(raw: unknown): raw is string {
  return typeof raw === "string" && DOCUMENT_ID.test(raw);
}

/** Motivo por el que `raw` no vale como nombre de documento, o `null` si vale (tras quitar espacios de los extremos). */
export function documentNameProblem(raw: unknown): string | null {
  if (typeof raw !== "string") return NAME_EMPTY;
  const name = raw.trim();
  if (!name) return NAME_EMPTY;
  if (CONTROL.test(name)) return NAME_CONTROL;
  if (name.length > DOCUMENT_NAME_MAX) return nameTooLong();
  return null;
}

/** Nombre de la copia: «Nombre (copia)», recortando el original si hace falta para no pasar del tope. */
export function copyName(name: string): string {
  const base = name.trim() || "Documento";
  return `${base.slice(0, DOCUMENT_NAME_MAX - COPY_SUFFIX.length).trimEnd()}${COPY_SUFFIX}`;
}
