/**
 * Portapapeles de Pen (pen.dev).
 *
 * Pen pone en `text/html` un `<span data-pen-node-clipboard="…base64…">` con un JSON
 * `{ source, localData, remoteData: { nodes: [...] } }`: el árbol de capas copiado, con las instancias ya expandidas.
 * El HTML es dato hostil: solo se recorre con `indexOf` (sin expresiones regulares sobre el texto entero, sin DOM),
 * con topes de longitud antes de decodificar. `source` y `localData` se ignoran: no se habla con Pen.
 */
import { decodeBase64 } from "../model/fontInfo.ts";
import { readPenVariables } from "./penShared.ts";

const MB = 1024 * 1024;

export const PEN_CLIPBOARD_LIMITS = {
  maxHtmlChars: 32 * MB,
  maxJsonBytes: 24 * MB,
} as const;

/** Motivos del pegado (van tras «No se pudo pegar desde Pen: »). */
export const PEN_PASTE_ERRORS = {
  unreadable: "el contenido copiado no se pudo leer. Copia el frame otra vez en Pen.",
  tooBig: "el contenido copiado pesa más de 24 MB",
  empty: "lo copiado no tiene capas",
} as const;

export class PenImportError extends Error {}

const MARK = 'data-pen-node-clipboard="';

/** ¿Parece un pegado de Pen? Barato: solo busca el atributo (no decodifica nada). */
export function isPenClipboardHtml(html: string): boolean {
  const at = html.indexOf(MARK);
  return at >= 0 && html.indexOf('"', at + MARK.length) >= 0;
}

/**
 * Nodos raíz copiados en Pen (JSON sin validar: lo valida `penToPasteNode`), o `null` si el HTML no es de Pen.
 * Lanza `PenImportError` con un motivo de `PEN_PASTE_ERRORS` si está pero no se puede usar.
 */
export function readPenClipboard(html: string): unknown[] | null {
  return readPenPayload(html)?.nodes ?? null;
}

/** Las versiones recientes incluyen las variables usadas en el frame. Se resuelven solo dentro de la copia. */
export function readPenPayload(html: string) {
  const open = html.indexOf(MARK);
  if (open < 0) return null;
  if (html.length > PEN_CLIPBOARD_LIMITS.maxHtmlChars) throw new PenImportError(PEN_PASTE_ERRORS.tooBig);
  const start = open + MARK.length;
  const end = html.indexOf('"', start);
  if (end < 0) throw new PenImportError(PEN_PASTE_ERRORS.unreadable);
  const b64 = html.slice(start, end);
  if (Math.floor((b64.length * 3) / 4) > PEN_CLIPBOARD_LIMITS.maxJsonBytes) throw new PenImportError(PEN_PASTE_ERRORS.tooBig);
  const bytes = decodeBase64(b64, PEN_CLIPBOARD_LIMITS.maxJsonBytes);
  if (!bytes) throw new PenImportError(PEN_PASTE_ERRORS.unreadable);
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new PenImportError(PEN_PASTE_ERRORS.unreadable);
  }
  const remote = typeof data === "object" && data !== null ? (data as { remoteData?: unknown }).remoteData : undefined;
  if (!remote || typeof remote !== "object") throw new PenImportError(PEN_PASTE_ERRORS.unreadable);
  const { nodes, variables, themes } = remote as Record<string, unknown>;
  if (!Array.isArray(nodes)) throw new PenImportError(PEN_PASTE_ERRORS.unreadable);
  if (nodes.length === 0) throw new PenImportError(PEN_PASTE_ERRORS.empty);
  return { nodes, vars: readPenVariables(variables, themes) };
}
