/**
 * Detección de archivos de fuente por magic bytes y lectura de familia/peso/cursiva (puro; servidor y editor).
 * TTF/OTF: tablas `name` y `OS/2`. WOFF/WOFF2 llevan las tablas comprimidas: solo se detecta el formato.
 * Entradas truncadas o manipuladas devuelven "invalid": nunca lanza ni entra en bucle.
 */
import { isSafeFont } from "./safe.ts";
import type { DocumentFont, FontFormat, FontWeightRange } from "./types.ts";

export const MAX_FONT_BYTES = 4 * 1024 * 1024,
  MAX_FONTS = 16,
  MAX_FONTS_TOTAL_BYTES = 24 * 1024 * 1024;

export const FONT_WEIGHT_RANGE_MESSAGE = "el rango de pesos debe tener dos números crecientes entre 1 y 1000";

export function isFontWeightRange(value: unknown): value is FontWeightRange {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const [min, max] = value;
  return typeof min === "number" && typeof max === "number" && min >= 1 && max <= 1000 && min < max;
}

type FaceWeight = Pick<DocumentFont, "weight" | "weightRange">;

export const fontWeightBounds = (face: FaceWeight): FontWeightRange => face.weightRange ?? [face.weight, face.weight];

/** Descriptor CSS de una cara validada. */
export const fontWeightDescriptor = (face: FaceWeight): string => face.weightRange?.join(" ") ?? String(face.weight);

export const fontFaceKey = (face: FaceWeight & Pick<DocumentFont, "family" | "style">): string =>
  `${face.family.toLowerCase()}|${fontWeightDescriptor(face)}|${face.style}`;

export interface FontInfo {
  format: FontFormat;
  family?: string;
  weight?: number;
  italic?: boolean;
}
export type FontSniffError = "invalid" | "collection";

export const FONT_MIME: Record<FontFormat, string> = {
  ttf: "font/ttf",
  otf: "font/otf",
  woff: "font/woff",
  woff2: "font/woff2",
};

const MAX_TABLES = 64;
const MAX_NAME_RECORDS = 1024;

const u16 = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const tag = (b: Uint8Array, i: number) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);

/** Formato por los 4 primeros bytes, sin mirar nada más. */
function magic(b: Uint8Array): FontFormat | FontSniffError {
  if (b.length < 4) return "invalid";
  if (b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0) return "ttf";
  switch (tag(b, 0)) {
    case "true":
      return "ttf";
    case "OTTO":
      return "otf";
    case "wOFF":
      return "woff";
    case "wOF2":
      return "woff2";
    case "ttcf":
      return "collection";
    default:
      return "invalid";
  }
}

interface Table {
  offset: number;
  length: number;
}

/** Directorio de tablas de un sfnt; `null` si el número de tablas o algún offset no cuadra con el buffer. */
function tables(b: Uint8Array): Map<string, Table> | null {
  if (b.length < 12) return null;
  const count = u16(b, 4);
  if (count === 0 || count > MAX_TABLES || 12 + count * 16 > b.length) return null;
  const out = new Map<string, Table>();
  for (let i = 0; i < count; i++) {
    const at = 12 + i * 16;
    const offset = u32(b, at + 8);
    const length = u32(b, at + 12);
    if (offset > b.length || length > b.length - offset) return null;
    out.set(tag(b, at), { offset, length });
  }
  return out;
}

function utf16be(b: Uint8Array, start: number, length: number): string {
  let s = "";
  for (let i = 0; i + 1 < length; i += 2) s += String.fromCharCode(u16(b, start + i));
  return s;
}

function latin1(b: Uint8Array, start: number, length: number): string {
  let s = "";
  for (let i = 0; i < length; i++) s += String.fromCharCode(b[start + i]);
  return s;
}

/** Familia propuesta saneada a lo que admite `isSafeFont` (sin `$`); `undefined` si no queda nada. */
function cleanFamily(raw: string): string | undefined {
  const v = raw
    .replace(/[^A-Za-z0-9 ._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64)
    .trim();
  return v && isSafeFont(v) ? v : undefined;
}

/** Familia de la tabla `name`: nameID 16 (tipográfica) si existe; si no, 1. Prefiere Windows/inglés. */
function nameFamily(b: Uint8Array, t: Table): string | undefined {
  if (t.length < 6) return undefined;
  const count = Math.min(u16(b, t.offset + 2), MAX_NAME_RECORDS);
  const strings = t.offset + u16(b, t.offset + 4);
  const end = t.offset + t.length;
  let best: { score: number; value: string } | undefined;
  for (let i = 0; i < count; i++) {
    const at = t.offset + 6 + i * 12;
    if (at + 12 > end) break;
    const platform = u16(b, at);
    const nameId = u16(b, at + 6);
    if (nameId !== 16 && nameId !== 1) continue;
    const length = u16(b, at + 8);
    const start = strings + u16(b, at + 10);
    if (start > end || length > end - start) continue;
    let value: string;
    if (platform === 3 || platform === 0) value = utf16be(b, start, length);
    else if (platform === 1) value = latin1(b, start, length);
    else continue;
    const family = cleanFamily(value);
    if (!family) continue;
    const english = platform === 3 ? u16(b, at + 4) === 0x409 : true;
    const score = (nameId === 16 ? 4 : 0) + (platform === 3 ? 2 : 0) + (english ? 1 : 0);
    if (!best || score > best.score) best = { score, value: family };
  }
  return best?.value;
}

/** Lee formato y, en TTF/OTF, familia (`name`), peso y cursiva (`OS/2`). Nunca lanza. */
export function sniffFont(bytes: Uint8Array): FontInfo | FontSniffError {
  try {
    const format = magic(bytes);
    if (format === "invalid" || format === "collection") return format;
    if (format === "woff" || format === "woff2") {
      // Cabecera mínima (44 / 48 bytes) y el tamaño declarado no puede pasar del archivo (truncado).
      const header = format === "woff" ? 44 : 48;
      if (bytes.length < header || u32(bytes, 8) > bytes.length) return "invalid";
      return { format };
    }
    const dir = tables(bytes);
    if (!dir) return "invalid";
    const info: FontInfo = { format };
    const name = dir.get("name");
    if (name) {
      const family = nameFamily(bytes, name);
      if (family) info.family = family;
    }
    const os2 = dir.get("OS/2");
    if (os2 && os2.length >= 64) {
      const weight = u16(bytes, os2.offset + 4);
      if (weight >= 1 && weight <= 1000) info.weight = weight;
      info.italic = (u16(bytes, os2.offset + 62) & 1) === 1;
    }
    return info;
  } catch {
    return "invalid";
  }
}

/** Solo magic bytes a partir de los primeros caracteres de un base64 (validación barata del documento). */
export function sniffFontHead(base64: string): FontFormat | FontSniffError {
  const head = decodeBase64(base64.slice(0, 16), 12);
  return head ? magic(head) : "invalid";
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const LOOKUP = (() => {
  const t = new Int16Array(128).fill(-1);
  for (let i = 0; i < ALPHABET.length; i++) t[ALPHABET.charCodeAt(i)] = i;
  return t;
})();

/**
 * Base64 estándar (relleno `=` opcional) a bytes, sin `atob` ni `Buffer` (el núcleo corre en los dos lados).
 * `null` si el texto no es base64 o el resultado pasaría de `maxBytes` (se comprueba antes de reservar memoria).
 */
export function decodeBase64(b64: string, maxBytes: number): Uint8Array | null {
  let len = b64.length;
  if (len % 4 === 0 && len > 0) {
    if (b64[len - 1] === "=") len--;
    if (b64[len - 1] === "=") len--;
  }
  if (len % 4 === 1) return null;
  const size = Math.floor((len * 3) / 4);
  if (size > maxBytes) return null;
  const out = new Uint8Array(size);
  let o = 0;
  for (let i = 0; i < len; i += 4) {
    let n = 0;
    const chunk = Math.min(4, len - i);
    for (let j = 0; j < 4; j++) {
      let v = 0;
      if (j < chunk) {
        const code = b64.charCodeAt(i + j);
        v = code < 128 ? LOOKUP[code] : -1;
        if (v < 0) return null;
      }
      n = (n << 6) | v;
    }
    out[o++] = (n >> 16) & 0xff;
    if (chunk > 2) out[o++] = (n >> 8) & 0xff;
    if (chunk > 3) out[o++] = n & 0xff;
  }
  return out;
}

export function encodeBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  let line = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    line +=
      ALPHABET[(n >> 18) & 63] +
      ALPHABET[(n >> 12) & 63] +
      (i + 1 < bytes.length ? ALPHABET[(n >> 6) & 63] : "=") +
      (i + 2 < bytes.length ? ALPHABET[n & 63] : "=");
    // Trozos para no concatenar una sola cadena de millones de caracteres carácter a carácter.
    if (line.length >= 8192) {
      parts.push(line);
      line = "";
    }
  }
  parts.push(line);
  return parts.join("");
}

const WEIGHT_WORDS: [string, number][] = [
  ["hairline", 100],
  ["thin", 100],
  ["extralight", 200],
  ["ultralight", 200],
  ["semibold", 600],
  ["demibold", 600],
  ["extrabold", 800],
  ["ultrabold", 800],
  ["light", 300],
  ["regular", 400],
  ["normal", 400],
  ["book", 400],
  ["medium", 500],
  ["bold", 700],
  ["black", 900],
  ["heavy", 900],
];

/** Sufijos de archivos de fuentes variables que no son parte del nombre. */
const NOISE = new Set(["variablefont", "variable", "vf", "wght", "opsz", "wdth", "slnt", "ital", "webfont", "web"]);

/** Peso y cursiva de un token de estilo (`BoldItalic`, `Italic`, `700`); `null` si no es de estilo. */
function styleToken(token: string): { weight?: number; italic?: boolean } | null {
  let t = token.toLowerCase();
  let italic = false;
  for (const word of ["italic", "oblique", "it"]) {
    if (t.endsWith(word) && (t.length > word.length || word !== "it")) {
      italic = true;
      t = t.slice(0, -word.length);
      break;
    }
  }
  if (t === "") return italic ? { italic } : null;
  if (/^[1-9]00$/.test(t)) return { weight: Number(t), ...(italic ? { italic } : {}) };
  const hit = WEIGHT_WORDS.find(([w]) => w === t);
  return hit ? { weight: hit[1], ...(italic ? { italic } : {}) } : null;
}

/** «AcmeSans-BoldItalic.woff2» → `{ family: "Acme Sans", weight: 700, italic: true }`. */
export function familyFromFileName(name: string): { family: string; weight?: number; italic?: boolean } {
  const base = (name.split(/[/\\]/).pop() ?? "").replace(/\.(?:ttf|otf|woff2?|ttc|otc)$/i, "");
  const tokens = base.split(/[-_\s,]+/).filter(Boolean);
  let weight: number | undefined;
  let italic: boolean | undefined;
  const familyTokens: string[] = [];
  for (const token of tokens) {
    if (NOISE.has(token.toLowerCase()) || /^\[.*\]$/.test(token)) continue;
    // Los tokens de estilo solo cuentan tras el primero (una familia puede llamarse «Black Ops One»).
    const style = familyTokens.length > 0 ? styleToken(token) : null;
    if (style) {
      weight = style.weight ?? weight;
      italic = style.italic || italic;
      continue;
    }
    familyTokens.push(token.replace(/([a-z])([A-Z])/g, "$1 $2"));
  }
  const family = cleanFamily(familyTokens.join(" ")) ?? "Fuente";
  return { family, ...(weight !== undefined ? { weight } : {}), ...(italic ? { italic } : {}) };
}
