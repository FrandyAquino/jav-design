/**
 * Detección de imágenes por magic bytes y lectura de medidas (puro; servidor y editor).
 * PNG (IHDR), JPEG (SOFn), GIF (87a/89a) y WebP (VP8 / VP8L / VP8X).
 * Cualquier otra cosa, o una entrada truncada o corrupta, devuelve `null`: nunca lanza ni entra en bucle.
 */
import type { AttachmentType } from "../agents/chat.ts";

export interface ImageInfo {
  type: AttachmentType;
  width: number;
  height: number;
}

const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u16le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u24le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const u32be = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;

function startsWith(b: Uint8Array, sig: readonly number[], at = 0): boolean {
  if (b.length < at + sig.length) return false;
  for (let i = 0; i < sig.length; i++) if (b[at + i] !== sig[i]) return false;
  return true;
}

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR = ascii("IHDR");
const GIF87 = ascii("GIF87a");
const GIF89 = ascii("GIF89a");
const RIFF = ascii("RIFF");
const WEBP = ascii("WEBP");
const VP8 = ascii("VP8 ");
const VP8L = ascii("VP8L");
const VP8X = ascii("VP8X");

function result(type: AttachmentType, width: number, height: number): ImageInfo | null {
  return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 ? { type, width, height } : null;
}

function png(b: Uint8Array): ImageInfo | null {
  // firma (8) + longitud (4) + "IHDR" (4) + ancho (4) + alto (4)
  if (b.length < 24 || u32be(b, 8) !== 13 || !startsWith(b, IHDR, 12)) return null;
  const w = u32be(b, 16);
  const h = u32be(b, 20);
  // La especificación limita a 2^31 - 1.
  if (w > 0x7fffffff || h > 0x7fffffff) return null;
  return result("png", w, h);
}

/** SOF0–SOF15 salvo DHT (C4), JPG (C8) y DAC (CC). */
const isSof = (m: number) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;

function jpeg(b: Uint8Array): ImageInfo | null {
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) return null;
    // Bytes de relleno 0xFF antes del marcador.
    while (i < b.length && b[i] === 0xff) i++;
    if (i >= b.length) return null;
    const m = b[i];
    i++;
    if (m === 0x00) return null;
    // Marcadores sin longitud: TEM, RSTn, SOI.
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) continue;
    // Fin de imagen o inicio de datos sin haber visto SOF.
    if (m === 0xd9 || m === 0xda) return null;
    if (i + 2 > b.length) return null;
    const len = u16be(b, i);
    if (len < 2) return null;
    if (isSof(m)) {
      // longitud (2) + precisión (1) + alto (2) + ancho (2)
      if (len < 7 || i + 7 > b.length) return null;
      return result("jpeg", u16be(b, i + 5), u16be(b, i + 3));
    }
    i += len; // avanza siempre al menos 2
  }
  return null;
}

function gif(b: Uint8Array): ImageInfo | null {
  if (b.length < 10) return null;
  return result("gif", u16le(b, 6), u16le(b, 8));
}

function webp(b: Uint8Array): ImageInfo | null {
  if (b.length < 16) return null;
  if (startsWith(b, VP8, 12)) {
    // cabecera de chunk (8) + etiqueta de cuadro (3) + código de inicio 9D 01 2A + medidas
    if (b.length < 30 || b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return result("webp", u16le(b, 26) & 0x3fff, u16le(b, 28) & 0x3fff);
  }
  if (startsWith(b, VP8L, 12)) {
    if (b.length < 25 || b[20] !== 0x2f) return null;
    const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;
    return result("webp", (bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  if (startsWith(b, VP8X, 12)) {
    if (b.length < 30) return null;
    return result("webp", u24le(b, 24) + 1, u24le(b, 27) + 1);
  }
  return null;
}

/** Tipo y medidas de una imagen PNG, JPEG, GIF o WebP; `null` para todo lo demás. */
export function sniffImage(bytes: Uint8Array): ImageInfo | null {
  try {
    if (!(bytes instanceof Uint8Array)) return null;
    if (startsWith(bytes, PNG_SIG)) return png(bytes);
    if (startsWith(bytes, [0xff, 0xd8, 0xff])) return jpeg(bytes);
    if (startsWith(bytes, GIF87) || startsWith(bytes, GIF89)) return gif(bytes);
    if (startsWith(bytes, RIFF) && startsWith(bytes, WEBP, 8)) return webp(bytes);
    return null;
  } catch {
    return null;
  }
}
