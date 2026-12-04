/**
 * PNG mínimo para la medida de fidelidad (spec 066 · D14): decodifica y codifica PNG de 8 bits RGB/RGBA
 * sin entrelazado con `node:zlib` y nada más.
 *
 * Las capturas vienen de Chrome y de la exportación del editor, pero se tratan como dato no confiable:
 * se comprueban firma, CRC, cabecera, orden de bloques y tamaño descomprimido exacto **antes** de
 * reservar memoria, con topes de bytes, dimensiones y píxeles. Un error nunca devuelve una imagen parcial.
 */
import { deflateSync, inflateSync } from "node:zlib";

/** Imagen en memoria: siempre RGBA de 8 bits, filas de arriba abajo, sin relleno entre filas. */
export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface PngLimits {
  /** Bytes del archivo PNG. */
  maxBytes?: number;
  /** Ancho o alto máximo. */
  maxDimension?: number;
  /** Ancho × alto máximo (la salida ocupa 4 bytes por píxel). */
  maxPixels?: number;
}

/** Tipos de filtro de fila del estándar PNG: 0 None, 1 Sub, 2 Up, 3 Average, 4 Paeth. */
export type PngFilter = 0 | 1 | 2 | 3 | 4;

export interface EncodeOptions {
  /** Filtros por fila, aplicados en ciclo (fila i usa `filters[i % n]`). Por defecto, siempre 0. */
  filters?: readonly PngFilter[];
  /** Escribe RGB (tipo 2) en vez de RGBA; solo si todos los píxeles son opacos. */
  rgb?: boolean;
  /** Nivel de deflate (0–9). */
  level?: number;
}

/** Error de dato PNG inválido o fuera de topes: el mensaje dice qué falló, nunca devuelve una imagen a medias. */
export class PngError extends Error {
  override name = "PngError";
}

// Topes por defecto: Chrome no captura más de 16 384 px por lado y una página de 1440 × 16 384 son ~24 M
// píxeles; el doble deja margen sin permitir que un archivo pequeño pida gigas al descomprimir.
export const DEFAULT_PNG_LIMITS: Required<PngLimits> = {
  maxBytes: 128 * 1024 * 1024,
  maxDimension: 32_768,
  maxPixels: 48 * 1024 * 1024,
};

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 del estándar PNG (el mismo que zlib); propio para no depender de la versión de Node. */
export function crc32(bytes: Uint8Array, start = 0, end = bytes.length, seed = 0): number {
  let c = ~seed >>> 0;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

function readU32(bytes: Uint8Array, at: number): number {
  return ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
}

function writeU32(bytes: Uint8Array, at: number, value: number): void {
  bytes[at] = value >>> 24;
  bytes[at + 1] = (value >>> 16) & 0xff;
  bytes[at + 2] = (value >>> 8) & 0xff;
  bytes[at + 3] = value & 0xff;
}

function chunkType(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
}

function checkDimensions(width: number, height: number, limits: Required<PngLimits>): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new PngError(`dimensiones inválidas: ${width} × ${height}`);
  }
  if (width > limits.maxDimension || height > limits.maxDimension) {
    throw new PngError(`dimensiones ${width} × ${height} por encima del tope de ${limits.maxDimension} px por lado`);
  }
  if (width * height > limits.maxPixels) {
    throw new PngError(`${width * height} píxeles por encima del tope de ${limits.maxPixels}`);
  }
}

/** Valida que una imagen RGBA en memoria sea coherente (longitud = ancho × alto × 4). */
export function assertRgbaImage(image: RgbaImage, label = "imagen"): void {
  const { width, height, data } = image;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new PngError(`${label}: dimensiones inválidas ${width} × ${height}`);
  }
  if (!(data instanceof Uint8Array) || data.length !== width * height * 4) {
    throw new PngError(`${label}: se esperaban ${width * height * 4} bytes RGBA y hay ${data?.length ?? 0}`);
  }
}

/** Decodifica un PNG de 8 bits RGB (tipo 2) o RGBA (tipo 6) sin entrelazado. Siempre devuelve RGBA. */
export function decodePng(input: Uint8Array, limits: PngLimits = {}): RgbaImage {
  const lim = { ...DEFAULT_PNG_LIMITS, ...limits };
  if (input.length > lim.maxBytes) throw new PngError(`archivo de ${input.length} bytes por encima del tope de ${lim.maxBytes}`);
  if (input.length < SIGNATURE.length + 12 + 13) throw new PngError("archivo demasiado corto para ser un PNG");
  for (let i = 0; i < SIGNATURE.length; i++) {
    if (input[i] !== SIGNATURE[i]) throw new PngError("firma PNG inválida");
  }

  let width = 0;
  let height = 0;
  let channels = 0;
  let sawHeader = false;
  let sawEnd = false;
  let idatDone = false;
  const idat: Uint8Array[] = [];
  let idatBytes = 0;
  let at = SIGNATURE.length;

  while (at < input.length) {
    if (at + 12 > input.length) throw new PngError(`bloque truncado en el byte ${at}`);
    const length = readU32(input, at);
    const type = chunkType(input, at + 4);
    if (!/^[A-Za-z]{4}$/.test(type)) throw new PngError(`tipo de bloque inválido en el byte ${at}`);
    // La longitud declarada se compara con lo que queda: un valor enorme nunca llega a reservar memoria.
    if (length > input.length - at - 12) throw new PngError(`bloque ${type} declara ${length} bytes y el archivo se acaba antes`);
    const dataStart = at + 8;
    const dataEnd = dataStart + length;
    const expected = readU32(input, dataEnd);
    if (crc32(input, at + 4, dataEnd) !== expected) throw new PngError(`CRC incorrecto en el bloque ${type}`);

    if (!sawHeader && type !== "IHDR") throw new PngError(`el primer bloque debe ser IHDR y es ${type}`);
    if (type === "IHDR") {
      if (sawHeader) throw new PngError("IHDR repetido");
      if (length !== 13) throw new PngError(`IHDR de ${length} bytes (deben ser 13)`);
      width = readU32(input, dataStart);
      height = readU32(input, dataStart + 4);
      const depth = input[dataStart + 8];
      const color = input[dataStart + 9];
      const compression = input[dataStart + 10];
      const filter = input[dataStart + 11];
      const interlace = input[dataStart + 12];
      checkDimensions(width, height, lim);
      if (depth !== 8) throw new PngError(`profundidad de ${depth} bits no soportada (solo 8)`);
      if (color === 2) channels = 3;
      else if (color === 6) channels = 4;
      else throw new PngError(`tipo de color ${color} no soportado (solo RGB 2 y RGBA 6)`);
      if (compression !== 0) throw new PngError(`método de compresión ${compression} desconocido`);
      if (filter !== 0) throw new PngError(`método de filtro ${filter} desconocido`);
      if (interlace !== 0) throw new PngError("PNG entrelazado (Adam7) no soportado");
      sawHeader = true;
    } else if (type === "IDAT") {
      if (idatDone) throw new PngError("bloques IDAT no consecutivos");
      idat.push(input.subarray(dataStart, dataEnd));
      idatBytes += length;
    } else if (type === "IEND") {
      sawEnd = true;
      break;
    } else {
      if (idat.length > 0) idatDone = true;
      // Bit de «crítico» = mayúscula en la primera letra: uno desconocido cambia el significado de la imagen.
      if (type !== "PLTE" && (type.charCodeAt(0) & 0x20) === 0) throw new PngError(`bloque crítico desconocido ${type}`);
    }
    at = dataEnd + 4;
  }

  if (!sawHeader) throw new PngError("falta IHDR");
  if (!sawEnd) throw new PngError("falta IEND: archivo truncado");
  if (idat.length === 0) throw new PngError("falta IDAT");

  const stride = width * channels;
  const rawLength = height * (stride + 1);
  let raw: Buffer;
  try {
    // `maxOutputLength` corta la descompresión en el tamaño exacto esperado: una bomba de deflate falla aquí.
    raw = inflateSync(Buffer.concat(idat, idatBytes), { maxOutputLength: rawLength });
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (code === "ERR_BUFFER_TOO_LARGE" || error instanceof RangeError) {
      throw new PngError(`los datos descomprimidos superan los ${rawLength} bytes que pide la cabecera`);
    }
    throw new PngError(`datos de imagen corruptos: ${(error as Error).message}`);
  }
  if (raw.length !== rawLength) {
    throw new PngError(`datos de imagen truncados: ${raw.length} de ${rawLength} bytes`);
  }

  return { width, height, data: unfilter(raw, width, height, channels) };
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** Deshace los filtros fila a fila sobre dos filas en curso y escribe directamente la salida RGBA. */
function unfilter(raw: Uint8Array, width: number, height: number, channels: number): Uint8Array {
  const stride = width * channels;
  const out = new Uint8Array(width * height * 4);
  let prev = new Uint8Array(stride);
  let cur = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart];
    const src = rowStart + 1;
    switch (filter) {
      case 0:
        for (let i = 0; i < stride; i++) cur[i] = raw[src + i];
        break;
      case 1:
        for (let i = 0; i < stride; i++) cur[i] = (raw[src + i] + (i >= channels ? cur[i - channels] : 0)) & 0xff;
        break;
      case 2:
        for (let i = 0; i < stride; i++) cur[i] = (raw[src + i] + prev[i]) & 0xff;
        break;
      case 3:
        for (let i = 0; i < stride; i++) {
          const left = i >= channels ? cur[i - channels] : 0;
          cur[i] = (raw[src + i] + ((left + prev[i]) >> 1)) & 0xff;
        }
        break;
      case 4:
        for (let i = 0; i < stride; i++) {
          const left = i >= channels ? cur[i - channels] : 0;
          const upLeft = i >= channels ? prev[i - channels] : 0;
          cur[i] = (raw[src + i] + paeth(left, prev[i], upLeft)) & 0xff;
        }
        break;
      default:
        throw new PngError(`filtro de fila ${filter} desconocido en la fila ${y}`);
    }
    let o = y * width * 4;
    if (channels === 4) {
      out.set(cur, o);
    } else {
      for (let i = 0; i < stride; i += 3) {
        out[o] = cur[i];
        out[o + 1] = cur[i + 1];
        out[o + 2] = cur[i + 2];
        out[o + 3] = 255;
        o += 4;
      }
    }
    const swap = prev;
    prev = cur;
    cur = swap;
  }
  return out;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  writeU32(out, 0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  writeU32(out, 8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

/** Codifica RGBA (o RGB si `rgb` y todo es opaco) de 8 bits sin entrelazado. */
export function encodePng(image: RgbaImage, options: EncodeOptions = {}): Uint8Array {
  assertRgbaImage(image);
  const { width, height, data } = image;
  checkDimensions(width, height, DEFAULT_PNG_LIMITS);
  const filters = options.filters && options.filters.length > 0 ? options.filters : [0 as PngFilter];
  for (const f of filters) {
    if (!Number.isInteger(f) || f < 0 || f > 4) throw new PngError(`filtro ${f} inválido`);
  }
  const channels = options.rgb ? 3 : 4;
  if (options.rgb) {
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] !== 255) throw new PngError("no se puede escribir RGB: la imagen tiene píxeles con transparencia");
    }
  }

  const stride = width * channels;
  const raw = new Uint8Array(height * (stride + 1));
  let prev = new Uint8Array(stride);
  let cur = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    if (channels === 4) cur.set(data.subarray(row, row + width * 4));
    else for (let x = 0, i = 0; x < width; x++, i += 3) {
      cur[i] = data[row + x * 4];
      cur[i + 1] = data[row + x * 4 + 1];
      cur[i + 2] = data[row + x * 4 + 2];
    }
    const filter = filters[y % filters.length];
    const dst = y * (stride + 1);
    raw[dst] = filter;
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? cur[i - channels] : 0;
      const up = prev[i];
      const upLeft = i >= channels ? prev[i - channels] : 0;
      let predicted = 0;
      if (filter === 1) predicted = left;
      else if (filter === 2) predicted = up;
      else if (filter === 3) predicted = (left + up) >> 1;
      else if (filter === 4) predicted = paeth(left, up, upLeft);
      raw[dst + 1 + i] = (cur[i] - predicted) & 0xff;
    }
    const swap = prev;
    prev = cur;
    cur = swap;
  }

  const header = new Uint8Array(13);
  writeU32(header, 0, width);
  writeU32(header, 4, height);
  header[8] = 8;
  header[9] = channels === 4 ? 6 : 2;
  const idat = deflateSync(raw, { level: options.level ?? 6 });
  const parts = [SIGNATURE, chunk("IHDR", header), chunk("IDAT", idat), chunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
