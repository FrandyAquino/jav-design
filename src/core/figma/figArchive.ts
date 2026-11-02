/**
 * Contenedor de un `.fig` (spec 026 · D3): ZIP de «Guardar copia local» o binario `fig-kiwi` en bruto.
 *
 * `readFigFile` decide por los 8 primeros bytes (`sniffFig`), nunca por la extensión. Del ZIP solo se leen
 * `canvas.fig`, `images/<40 hex>` y `meta.json`. `readFigCanvas` lee el prelude, la versión y los trozos
 * `[longitud uint32 LE][datos]`: trozo 0 = esquema Kiwi, trozo 1 = mensaje; cada uno en zstd o deflate
 * (bruto o zlib). Todos los fallos salen como `FigImportError` con el motivo exacto de la spec («Copy
 * exacto»); el detalle técnico va en `cause`.
 */
import { DecompressError, inflate } from "../compress/inflate.ts";
import { isZstd, zstdDecompress } from "../compress/zstd.ts";
import { oneLine } from "../agents/variants.ts";
import { toFigMessage, type FigMessage } from "./figTypes.ts";
import { decodeKiwiMessage, decodeKiwiSchema, decodeUtf8, KiwiError } from "./kiwi.ts";
import { readZipDirectory, readZipEntry, ZipError, type ZipEntry } from "./zip.ts";

const MB = 1024 * 1024;

export const FIG_LIMITS = {
  maxFileBytes: 256 * MB,
  maxZipEntries: 10_000,
  /** `canvas.fig` descomprimido del ZIP. */
  maxCanvasBytes: 200 * MB,
  maxSchemaBytes: 2 * MB,
  maxMessageBytes: 200 * MB,
  maxImageBytes: 32 * MB,
  maxImages: 500,
  /** Suma de imágenes **descomprimidas** del ZIP (las stored son vistas y no cuentan). Añadido en T2: sin él, 500 × 32 MB. */
  maxImagesTotalBytes: 200 * MB,
  maxChunks: 8,
  maxMetaBytes: 64 * 1024,
  maxFileName: 120,
} as const;

/** Motivos (en minúscula) de «Copy exacto · Motivos del `.fig`». */
export const FIG_ERRORS = {
  tooBig: "pesa más de 256 MB",
  figjam: "es un archivo de FigJam; solo se importan archivos de diseño de Figma",
  figdeck: "es una presentación de Figma Slides; solo se importan archivos de diseño de Figma",
  notFig: "no es un archivo de Figma",
  noCanvas: "no es un archivo de Figma (falta canvas.fig)",
  zip: "el ZIP está dañado o usa un formato que no se admite (cifrado o ZIP64)",
  schema: "el archivo de Figma está dañado (esquema ilegible)",
  data: "el archivo de Figma está dañado (datos ilegibles)",
  compression: "el archivo de Figma está dañado (compresión dañada)",
} as const;

export type FigKind = "fig" | "zip" | "figjam" | "figdeck";

/** Error de importación: `message` = motivo en minúscula de «Copy exacto». */
export class FigImportError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "FigImportError";
  }
}

export interface FigArchive {
  version: number;
  message: FigMessage;
  /** sha1 hex minúscula → bytes (vacío si no es ZIP). */
  images: Map<string, Uint8Array>;
  /** `meta.json · file_name`, una línea, ≤ 120. */
  fileName?: string;
}

const PRELUDES: readonly [string, FigKind][] = [
  ["fig-kiwi", "fig"],
  ["fig-jam.", "figjam"],
  ["fig-deck", "figdeck"],
];

function startsWithAscii(b: Uint8Array, s: string): boolean {
  if (b.length < s.length) return false;
  for (let i = 0; i < s.length; i++) if (b[i] !== s.charCodeAt(i)) return false;
  return true;
}

/** Tipo por los 8 primeros bytes; `null` si no es nada de Figma ni un ZIP. */
export function sniffFig(head: Uint8Array): FigKind | null {
  for (const [prelude, kind] of PRELUDES) if (startsWithAscii(head, prelude)) return kind;
  if (head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) return "zip";
  return null;
}

const isTooLarge = (m: string) => m.startsWith("descomprimido ocupa más de");
const DICTIONARY = "usa una compresión que no se admite (diccionario zstd)";

/** zstd si empieza por su magic; si no, deflate (bruto o zlib). Lanza `DecompressError`. */
export function decompressChunk(bytes: Uint8Array, maxOutput: number): Uint8Array {
  return isZstd(bytes) ? zstdDecompress(bytes, maxOutput) : inflate(bytes, maxOutput);
}

function decompressed(bytes: Uint8Array, maxOutput: number): Uint8Array {
  try {
    return decompressChunk(bytes, maxOutput);
  } catch (e) {
    if (e instanceof DecompressError) {
      // El tope y el diccionario tienen su propio motivo; el resto es «compresión dañada».
      if (isTooLarge(e.message) || e.message === DICTIONARY) throw new FigImportError(e.message, { cause: e });
      throw new FigImportError(FIG_ERRORS.compression, { cause: e });
    }
    throw e;
  }
}

function kindError(kind: FigKind | null): FigImportError | null {
  if (kind === "figjam") return new FigImportError(FIG_ERRORS.figjam);
  if (kind === "figdeck") return new FigImportError(FIG_ERRORS.figdeck);
  return null;
}

const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;

/** Trozos `[longitud][datos]` tras prelude y versión. Los dos primeros son obligatorios; uno roto más allá se ignora. */
function readChunks(bytes: Uint8Array): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  let p = 12;
  while (chunks.length < FIG_LIMITS.maxChunks && p + 4 <= bytes.length) {
    const len = u32(bytes, p);
    if (len > bytes.length - p - 4) {
      if (chunks.length < 2) throw new FigImportError(FIG_ERRORS.data, { cause: new Error(`trozo ${chunks.length} de ${len} bytes fuera del archivo`) });
      break;
    }
    chunks.push(bytes.subarray(p + 4, p + 4 + len));
    p += 4 + len;
  }
  if (chunks.length < 2) throw new FigImportError(FIG_ERRORS.data, { cause: new Error("faltan el esquema o el mensaje") });
  return chunks;
}

/** Binario `fig-kiwi` (también el del portapapeles). Lanza `FigImportError`. */
export function readFigCanvas(bytes: Uint8Array): { version: number; message: FigMessage } {
  return guarded(() => readCanvas(bytes));
}

/** Cualquier excepción que no sea `FigImportError` (p. ej. sin memoria a mitad) sale como «datos ilegibles». */
function guarded<T>(run: () => T): T {
  try {
    return run();
  } catch (e) {
    if (e instanceof FigImportError) throw e;
    throw new FigImportError(FIG_ERRORS.data, { cause: e });
  }
}

function readCanvas(bytes: Uint8Array): { version: number; message: FigMessage } {
  const kind = sniffFig(bytes);
  const wrong = kindError(kind);
  if (wrong) throw wrong;
  if (kind !== "fig") throw new FigImportError(FIG_ERRORS.notFig);
  if (bytes.length < 12) throw new FigImportError(FIG_ERRORS.data, { cause: new Error("falta la versión") });
  const version = u32(bytes, 8);
  const [schemaChunk, messageChunk] = readChunks(bytes);

  const schemaBytes = decompressed(schemaChunk!, FIG_LIMITS.maxSchemaBytes);
  let schema;
  try {
    schema = decodeKiwiSchema(schemaBytes);
  } catch (e) {
    if (e instanceof KiwiError) throw new FigImportError(FIG_ERRORS.schema, { cause: e });
    throw e;
  }
  const messageBytes = decompressed(messageChunk!, FIG_LIMITS.maxMessageBytes);
  let value;
  try {
    value = decodeKiwiMessage(schema, "Message", messageBytes);
  } catch (e) {
    if (e instanceof KiwiError) throw new FigImportError(FIG_ERRORS.data, { cause: e });
    throw e;
  }
  return { version, message: toFigMessage(value) };
}

const IMAGE_RE = /^images\/[0-9a-fA-F]{40}$/;

function zipEntry(bytes: Uint8Array, entry: ZipEntry, max: number): Uint8Array | null {
  try {
    return readZipEntry(bytes, entry, max);
  } catch (e) {
    if (e instanceof DecompressError && isTooLarge(e.message)) throw new FigImportError(e.message, { cause: e });
    if (e instanceof ZipError || e instanceof DecompressError) throw new FigImportError(FIG_ERRORS.zip, { cause: e });
    throw e;
  }
}

function readMeta(bytes: Uint8Array, entry: ZipEntry | undefined): string | undefined {
  if (!entry || entry.size > FIG_LIMITS.maxMetaBytes) return undefined;
  try {
    const data = readZipEntry(bytes, entry, FIG_LIMITS.maxMetaBytes);
    if (!data) return undefined;
    const meta: unknown = JSON.parse(decodeUtf8(data));
    if (meta === null || typeof meta !== "object" || !Object.hasOwn(meta, "file_name")) return undefined;
    const name = (meta as { file_name: unknown }).file_name;
    if (typeof name !== "string") return undefined;
    return oneLine(name, FIG_LIMITS.maxFileName) || undefined;
  } catch {
    return undefined; // meta.json es opcional: roto = sin nombre de reserva.
  }
}

/** Imágenes del ZIP: las que fallan o pasan de los topes se omiten (la conversión pone un marcador). */
function readImages(bytes: Uint8Array, entries: ZipEntry[]): Map<string, Uint8Array> {
  const images = new Map<string, Uint8Array>();
  let inflated = 0;
  for (const entry of entries) {
    if (images.size >= FIG_LIMITS.maxImages) break;
    if (!IMAGE_RE.test(entry.name)) continue;
    const hash = entry.name.slice(7).toLowerCase();
    if (images.has(hash) || entry.size > FIG_LIMITS.maxImageBytes) continue;
    if (entry.method !== 0 && inflated + entry.size > FIG_LIMITS.maxImagesTotalBytes) continue;
    try {
      const data = readZipEntry(bytes, entry, FIG_LIMITS.maxImageBytes);
      if (!data) continue;
      if (entry.method !== 0) inflated += data.length;
      images.set(hash, data);
    } catch {
      // Imagen rota (CRC, cifrada, deflate dañado): marcador en vez de perder el archivo entero.
    }
  }
  return images;
}

function readZip(bytes: Uint8Array): FigArchive {
  let entries: ZipEntry[];
  try {
    entries = readZipDirectory(bytes, FIG_LIMITS.maxZipEntries);
  } catch (e) {
    if (e instanceof ZipError) throw new FigImportError(FIG_ERRORS.zip, { cause: e });
    throw e;
  }
  // Nombres repetidos: gana el primero.
  const canvasEntry = entries.find((e) => e.name === "canvas.fig");
  if (!canvasEntry) throw new FigImportError(FIG_ERRORS.noCanvas);
  const canvas = zipEntry(bytes, canvasEntry, FIG_LIMITS.maxCanvasBytes);
  if (!canvas) throw new FigImportError(FIG_ERRORS.zip, { cause: new Error(`método ${canvasEntry.method} no admitido`) });
  const { version, message } = readFigCanvas(canvas);
  const archive: FigArchive = { version, message, images: readImages(bytes, entries) };
  const fileName = readMeta(bytes, entries.find((e) => e.name === "meta.json"));
  if (fileName) archive.fileName = fileName;
  return archive;
}

/** ZIP o binario `fig-kiwi`. Lanza `FigImportError`. */
export function readFigFile(bytes: Uint8Array): FigArchive {
  if (bytes.length > FIG_LIMITS.maxFileBytes) throw new FigImportError(FIG_ERRORS.tooBig);
  const kind = sniffFig(bytes);
  const wrong = kindError(kind);
  if (wrong) throw wrong;
  if (kind === "zip") return guarded(() => readZip(bytes));
  if (kind === "fig") return { ...readFigCanvas(bytes), images: new Map() };
  throw new FigImportError(FIG_ERRORS.notFig);
}
