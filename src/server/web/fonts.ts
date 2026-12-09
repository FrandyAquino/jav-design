// Fuentes propias de una página importada (spec 025): reglas `@font-face` (las que leyó la extracción y las de
// las hojas que cargó el servidor) emparejadas con los archivos que la página ya descargó. Nunca pide nada: una
// regla cuyo archivo no se cargó (o no es una fuente) se queda fuera y su familia pasa a Inter con aviso.
import { fontFaceKey, MAX_FONT_BYTES, MAX_FONTS, MAX_FONTS_TOTAL_BYTES, sniffFont } from "../../core/model/fontInfo.ts";
import { parseFontFaces, type WebFontFace } from "../../core/web/webFonts.ts";
import type { CapturedFont } from "./types.ts";

export const FONT_CAPTURE_LIMITS = {
  maxFiles: 40,
  maxFileBytes: MAX_FONT_BYTES,
  maxTotalBytes: MAX_FONTS_TOTAL_BYTES,
  maxCssChars: 2_000_000,
  maxFaces: MAX_FONTS,
  /** Reglas y caracteres que la extracción lee de `document.styleSheets` (una fuente `data:` mayor no entra). */
  maxPageRules: 200,
  maxPageRuleChars: 1_000_000,
} as const;

export interface FaceSource {
  css: string;
  /** URL de la hoja (o de la página para las en línea): contra ella se resuelven las URLs relativas. */
  base: string;
}

const HTTP = /^https?:\/\//i;

function dataFont(url: string): Uint8Array | null {
  const comma = url.indexOf(",");
  if (comma === -1 || !/;base64$/i.test(url.slice(0, comma))) return null;
  const b64 = url.slice(comma + 1).replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || Math.floor((b64.length * 3) / 4) > FONT_CAPTURE_LIMITS.maxFileBytes + 3) return null;
  const bytes = new Uint8Array(Buffer.from(b64, "base64"));
  return bytes.length > 0 && bytes.length <= FONT_CAPTURE_LIMITS.maxFileBytes ? bytes : null;
}

/** Fuentes para el documento: una por descriptor de cara, la primera URL que la página cargó, con topes. */
export function resolveFonts(
  sources: readonly FaceSource[],
  files: ReadonlyMap<string, Uint8Array>,
  options: { observedOnly?: boolean; families?: ReadonlySet<string> | undefined } = {},
): CapturedFont[] {
  const faces: WebFontFace[] = [];
  for (const s of sources) {
    if (typeof s.css !== "string" || typeof s.base !== "string" || !HTTP.test(s.base)) continue;
    faces.push(...parseFontFaces(s.css, s.base));
  }
  const out: CapturedFont[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const face of faces) {
    if (out.length >= FONT_CAPTURE_LIMITS.maxFaces) break;
    if (options.families && !options.families.has(face.family.toLowerCase())) continue;
    const key = fontFaceKey(face);
    if (seen.has(key)) continue;
    for (const url of face.urls) {
      const bytes = files.get(url) ?? (!options.observedOnly && /^data:/i.test(url) ? dataFont(url) : null);
      if (!bytes || bytes.byteLength > FONT_CAPTURE_LIMITS.maxFileBytes || total + bytes.byteLength > FONT_CAPTURE_LIMITS.maxTotalBytes) continue;
      const info = sniffFont(bytes);
      if (info === "invalid" || info === "collection") continue;
      seen.add(key);
      total += bytes.byteLength;
      out.push({ family: face.family, weight: face.weight, ...(face.weightRange ? { weightRange: face.weightRange } : {}), style: face.style, bytes });
      break;
    }
  }
  return out;
}
