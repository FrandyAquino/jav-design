/**
 * Portapapeles de Figma (spec 026 · D10, extracción).
 *
 * Figma pone en `text/html` un `<span data-buffer="<!--(figma)…base64…(/figma)-->">` con un binario
 * `fig-kiwi` (y otro `(figmeta)` con JSON que **se ignora**: su `fileKey` nunca se usa, no se habla con
 * Figma). El HTML es dato hostil: solo se recorre con `indexOf` (sin expresiones regulares sobre el texto
 * entero, sin DOM ni `DOMParser`), con topes de longitud antes de decodificar.
 */
import { decodeBase64 } from "../model/fontInfo.ts";
import { FigImportError, readFigCanvas } from "./figArchive.ts";
import type { FigMessage } from "./figTypes.ts";

const MB = 1024 * 1024;

export const FIG_CLIPBOARD_LIMITS = {
  maxHtmlChars: 32 * MB,
  maxBufferBytes: 24 * MB,
} as const;

/** Motivos del pegado (van tras «No se pudo pegar desde Figma: »). */
export const FIG_PASTE_ERRORS = {
  unreadable: "el contenido copiado no se pudo leer. Guarda una copia .fig (Archivo › Guardar copia local) e impórtala.",
  tooBig: "el contenido copiado pesa más de 24 MB",
} as const;

const OPEN = "(figma)";
const CLOSE = "(/figma)";
const PRELUDE = "fig-kiwi";

/** ¿Parece un pegado de Figma? Barato: solo busca los marcadores (no decodifica nada). */
export function isFigmaClipboardHtml(html: string): boolean {
  const at = html.indexOf(OPEN);
  return at >= 0 && html.indexOf(CLOSE, at + OPEN.length) >= 0;
}

const isSpace = (c: number) => c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x0c;

/**
 * Binario `fig-kiwi` del `text/html` copiado en Figma, o `null` si no hay marcador `(figma)` (no es de Figma).
 * Lanza `FigImportError` con un motivo de `FIG_PASTE_ERRORS` si está pero no se puede usar.
 */
export function extractFigmaClipboard(html: string): Uint8Array | null {
  if (html.length > FIG_CLIPBOARD_LIMITS.maxHtmlChars) {
    if (!html.includes(OPEN)) return null;
    throw new FigImportError(FIG_PASTE_ERRORS.tooBig);
  }
  const open = html.indexOf(OPEN);
  if (open < 0) return null;
  const start = open + OPEN.length;
  const end = html.indexOf(CLOSE, start);
  if (end < 0) throw new FigImportError(FIG_PASTE_ERRORS.unreadable, { cause: new Error("falta (/figma)") });

  // Quita espacios y saltos (el base64 puede venir partido en líneas) sin regex sobre el texto entero.
  const parts: string[] = [];
  let run = start;
  for (let i = start; i <= end; i++) {
    if (i === end || isSpace(html.charCodeAt(i))) {
      if (i > run) parts.push(html.slice(run, i));
      run = i + 1;
    }
  }
  const b64 = parts.join("");
  let len = b64.length;
  if (len % 4 === 0 && b64.endsWith("=")) len -= b64.endsWith("==") ? 2 : 1;
  if (Math.floor((len * 3) / 4) > FIG_CLIPBOARD_LIMITS.maxBufferBytes) throw new FigImportError(FIG_PASTE_ERRORS.tooBig);
  const bytes = decodeBase64(b64, FIG_CLIPBOARD_LIMITS.maxBufferBytes);
  if (!bytes) throw new FigImportError(FIG_PASTE_ERRORS.unreadable, { cause: new Error("base64 no válido") });
  for (let i = 0; i < PRELUDE.length; i++)
    if (bytes[i] !== PRELUDE.charCodeAt(i)) throw new FigImportError(FIG_PASTE_ERRORS.unreadable, { cause: new Error("no empieza por fig-kiwi") });
  return bytes;
}

/**
 * Extrae y decodifica el pegado (`readFigCanvas`). `null` si no es de Figma. Cualquier fallo de lectura
 * (incluido un trozo 0 que no es un esquema, si el portapapeles no lo trae) → `FIG_PASTE_ERRORS.unreadable`.
 */
export function readFigmaClipboard(html: string): { version: number; message: FigMessage } | null {
  const bytes = extractFigmaClipboard(html);
  if (!bytes) return null;
  try {
    return readFigCanvas(bytes);
  } catch (e) {
    throw new FigImportError(FIG_PASTE_ERRORS.unreadable, { cause: e });
  }
}
