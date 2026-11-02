/**
 * Lector ZIP mínimo, solo de lectura y en memoria (spec 026 · D3).
 *
 * Busca el registro final (EOCD) en los últimos 64 KB + 22 bytes, lee el directorio central (≤ 10 000
 * entradas, nombres ≤ 512 bytes) y, por cada entrada **pedida**, su cabecera local para saber dónde empiezan
 * los datos. Los tamaños salen del directorio central y siempre se comprueban contra el buffer. Métodos 0
 * (stored, devuelve una vista sin copia) y 8 (deflate con `inflateRaw`); otro método → `null`. ZIP64,
 * multivolumen o cifrado → `ZipError`. El tamaño declarado debe coincidir con el obtenido y se comprueba el
 * CRC-32. Ningún nombre se usa como ruta: no hay disco.
 */
import { DecompressError, inflateRaw, tooLargeMessage } from "../compress/inflate.ts";
import { decodeUtf8 } from "./kiwi.ts";

export const ZIP_LIMITS = {
  maxEntries: 10_000,
  maxNameBytes: 512,
  /** Comentario máximo (64 KB) + el propio registro final. */
  eocdSearch: 0xffff + 22,
} as const;

/** ZIP roto o con un formato que no se admite. Mensaje técnico; `figArchive` da el motivo de cara a la persona. */
export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZipError";
  }
}

export interface ZipEntry {
  name: string;
  method: number;
  flags: number;
  crc32: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

const SIG_EOCD = 0x06054b50;
const SIG_EOCD64_LOCATOR = 0x07064b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;
const MAX32 = 0xffffffff;

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 (IEEE, el de ZIP y PNG). `crc` permite encadenar trozos. */
export function crc32(data: Uint8Array, crc = 0): number {
  let c = ~crc >>> 0;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

function findEocd(b: Uint8Array): number {
  const last = b.length - 22;
  const first = Math.max(0, b.length - ZIP_LIMITS.eocdSearch);
  for (let p = last; p >= first; p--) {
    // El comentario tiene que acabar justo al final del archivo: así un EOCD falso a mitad no cuela.
    if (b[p] === 0x50 && u32(b, p) === SIG_EOCD && p + 22 + u16(b, p + 20) === b.length) return p;
  }
  return -1;
}

/** Directorio central. Lanza `ZipError`. */
export function readZipDirectory(bytes: Uint8Array, maxEntries: number = ZIP_LIMITS.maxEntries): ZipEntry[] {
  const p = findEocd(bytes);
  if (p < 0) throw new ZipError("no se encontró el registro final del ZIP");
  const disk = u16(bytes, p + 4), cdDisk = u16(bytes, p + 6);
  const entriesHere = u16(bytes, p + 8), entries = u16(bytes, p + 10);
  const cdSize = u32(bytes, p + 12), cdOffset = u32(bytes, p + 16);
  if (entries === 0xffff || entriesHere === 0xffff || cdSize === MAX32 || cdOffset === MAX32 || (p >= 20 && u32(bytes, p - 20) === SIG_EOCD64_LOCATOR))
    throw new ZipError("ZIP64 no se admite");
  if (disk !== 0 || cdDisk !== 0 || entriesHere !== entries) throw new ZipError("ZIP multivolumen no se admite");
  if (entries > maxEntries) throw new ZipError(`el ZIP tiene ${entries} entradas (máx. ${maxEntries})`);
  const cdEnd = cdOffset + cdSize;
  if (cdEnd > p) throw new ZipError("directorio central fuera del archivo");

  const out: ZipEntry[] = [];
  let q = cdOffset;
  for (let i = 0; i < entries; i++) {
    if (q + 46 > cdEnd || u32(bytes, q) !== SIG_CENTRAL) throw new ZipError("entrada del directorio central no válida");
    const nameLen = u16(bytes, q + 28), extraLen = u16(bytes, q + 30), commentLen = u16(bytes, q + 32);
    if (nameLen > ZIP_LIMITS.maxNameBytes) throw new ZipError("nombre de entrada demasiado largo");
    const next = q + 46 + nameLen + extraLen + commentLen;
    if (next > cdEnd) throw new ZipError("entrada del directorio central fuera de rango");
    out.push({
      name: decodeUtf8(bytes, q + 46, q + 46 + nameLen),
      flags: u16(bytes, q + 8),
      method: u16(bytes, q + 10),
      crc32: u32(bytes, q + 16),
      compressedSize: u32(bytes, q + 20),
      size: u32(bytes, q + 24),
      localOffset: u32(bytes, q + 42),
    });
    q = next;
  }
  return out;
}

/**
 * Datos de una entrada (stored → vista sin copia; deflate → nuevo buffer). `null` si el método no se admite.
 * Lanza `ZipError` (cifrado, ZIP64, fuera de rango, tamaño o CRC) o `DecompressError` (deflate dañado o
 * tamaño declarado mayor que `maxOutput`, con el mensaje de `tooLargeMessage(maxOutput)`).
 */
export function readZipEntry(bytes: Uint8Array, entry: ZipEntry, maxOutput: number): Uint8Array | null {
  if (entry.flags & 1) throw new ZipError("entrada cifrada");
  if (entry.compressedSize === MAX32 || entry.size === MAX32 || entry.localOffset === MAX32) throw new ZipError("ZIP64 no se admite");
  if (entry.method !== 0 && entry.method !== 8) return null;
  const off = entry.localOffset;
  if (off + 30 > bytes.length || u32(bytes, off) !== SIG_LOCAL) throw new ZipError("cabecera local no válida");
  if (u16(bytes, off + 6) & 1) throw new ZipError("entrada cifrada");
  const start = off + 30 + u16(bytes, off + 26) + u16(bytes, off + 28);
  const end = start + entry.compressedSize;
  if (end > bytes.length) throw new ZipError("datos de la entrada fuera del archivo");
  if (entry.size > maxOutput) throw new DecompressError(tooLargeMessage(maxOutput));

  let data: Uint8Array;
  if (entry.method === 0) {
    if (entry.compressedSize !== entry.size) throw new ZipError("tamaños distintos en una entrada sin compresión");
    data = bytes.subarray(start, end);
  } else {
    try {
      // Tope = tamaño declarado: si el flujo quiere escribir más, el ZIP miente.
      data = inflateRaw(bytes.subarray(start, end), entry.size);
    } catch (e) {
      if (e instanceof DecompressError && e.message === tooLargeMessage(entry.size)) throw new ZipError("el tamaño descomprimido no coincide");
      throw e;
    }
    if (data.length !== entry.size) throw new ZipError("el tamaño descomprimido no coincide");
  }
  if (crc32(data) !== entry.crc32) throw new ZipError("CRC-32 no coincide");
  return data;
}
