/**
 * `@font-face` de una hoja de estilos de la web (spec 025 · fuentes propias). Puro.
 *
 * La hoja es dato hostil: lectura lineal con topes (caracteres, reglas, URLs por regla), sin evaluar nada. Solo
 * salen familia, peso, estilo y URLs absolutas http(s) (o `data:` de fuente) resueltas contra `base`; quien lo
 * use empareja esas URLs con lo que la página ya cargó (nunca pide nada nuevo).
 */
import { isFontWeightRange } from "../model/fontInfo.ts";
import { isSafeFont } from "../model/safe.ts";
import type { DocumentFont } from "../model/types.ts";

export const WEB_FONT_LIMITS = {
  maxCssChars: 2_000_000,
  maxFaces: 200,
  maxUrls: 6,
  maxUrlChars: 2048,
} as const;

export interface WebFontFace extends Pick<DocumentFont, "family" | "weight" | "weightRange" | "style"> {
  urls: string[];
}

const FAMILY_MAX = 64;

/** Familia sin comillas ni escapes; `null` si no pasa `isSafeFont`. */
export function cleanFontFamily(raw: string): string | null {
  const v = raw.trim().replace(/^["']|["']$/g, "").replace(/\\/g, "").replace(/\s+/g, " ").trim();
  if (!v || v.length > FAMILY_MAX || v.startsWith("$") || !isSafeFont(v)) return null;
  return v;
}

function weightOf(raw: string | undefined): Pick<WebFontFace, "weight" | "weightRange"> {
  const tokens = (raw ?? "normal").trim().toLowerCase().split(/\s+/, 3);
  const weights = tokens.map((token) => {
    if (token === "normal") return 400;
    if (token === "bold") return 700;
    return /^[+-]?(?:\d*\.)?\d+(?:e[+-]?\d+)?$/.test(token) ? Number(token) : NaN;
  });
  if (isFontWeightRange(weights)) {
    const [min, max] = weights;
    return { weight: min <= 400 && max >= 400 ? 400 : Math.round(min), weightRange: weights };
  }
  const [first = NaN, last = first] = weights;
  return { weight: weights.length <= 2 && first === last && first >= 1 && first <= 1000 ? Math.round(first) : 400 };
}

/** Valor de una propiedad dentro del cuerpo de la regla (la última gana, como en CSS). */
function prop(body: string, name: string): string | undefined {
  let found: string | undefined;
  const re = new RegExp(`(?:^|[;{\\s])${name}\\s*:`, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    // Hasta el «;» de fuera de paréntesis y comillas (un `url(data:…;base64,…)` lleva «;» dentro).
    let depth = 0, quote = "", i = re.lastIndex;
    for (; i < body.length; i++) {
      const ch = body[i]!;
      if (quote) {
        if (ch === quote) quote = "";
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === "(") depth++;
      else if (ch === ")") depth = Math.max(0, depth - 1);
      else if (ch === ";" && depth === 0) break;
    }
    found = body.slice(re.lastIndex, i).trim();
    re.lastIndex = i;
  }
  return found;
}

/** Valor de cada `url(…)` de `src`, en orden. Lectura lineal: una hoja hostil no puede forzar retrocesos. */
function urlTokens(src: string): string[] {
  const out: string[] = [];
  const lower = src.toLowerCase();
  let at = 0;
  while (out.length < WEB_FONT_LIMITS.maxUrls) {
    const open = lower.indexOf("url(", at);
    if (open === -1) break;
    let i = open + 4;
    while (i < src.length && /\s/.test(src[i]!)) i++;
    const quote = src[i] === '"' || src[i] === "'" ? src[i]! : "";
    let close: number;
    if (quote) {
      close = src.indexOf(quote, i + 1);
      if (close === -1) break;
      out.push(src.slice(i + 1, close));
      at = close + 1;
    } else {
      close = src.indexOf(")", i);
      if (close === -1) break;
      const raw = src.slice(i, close).trim();
      if (!/\s/.test(raw)) out.push(raw);
      at = close + 1;
    }
  }
  return out;
}

function urlsOf(src: string, base: string): string[] {
  const out: string[] = [];
  for (const token of urlTokens(src)) {
    const raw = token.trim();
    if (!raw) continue;
    if (/^data:/i.test(raw)) {
      // Una fuente en línea: el tope de bytes lo aplica quien la decodifica (4 MB ≈ 5,6 M caracteres).
      if (raw.length > 5_600_000) continue;
      if (/^data:(?:font\/[a-z0-9.+-]+|application\/(?:x-)?font-[a-z0-9.+-]+|application\/octet-stream);base64,/i.test(raw)) out.push(raw);
      continue;
    }
    if (raw.length > WEB_FONT_LIMITS.maxUrlChars) continue;
    try {
      const u = new URL(raw, base);
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      u.hash = "";
      out.push(u.href);
    } catch {}
  }
  return out;
}

/** CSS sin comentarios (pueden esconder llaves); un comentario sin cerrar corta el resto. */
function stripComments(css: string): string {
  let out = "";
  let at = 0;
  for (;;) {
    const open = css.indexOf("/*", at);
    if (open === -1) return out + css.slice(at);
    out += css.slice(at, open) + " ";
    const close = css.indexOf("*/", open + 2);
    if (close === -1) return out;
    at = close + 2;
  }
}

/**
 * Reglas `@font-face` de `css` con URLs resueltas contra `base` (la URL de la hoja o de la página). Todo con
 * `indexOf` hacia delante: el coste es lineal en el tamaño de la hoja (sin expresiones que retrocedan).
 */
export function parseFontFaces(css: string, base: string): WebFontFace[] {
  if (typeof css !== "string" || typeof base !== "string") return [];
  const text = stripComments(css.slice(0, WEB_FONT_LIMITS.maxCssChars));
  const lower = text.toLowerCase();
  const out: WebFontFace[] = [];
  let at = 0;
  while (out.length < WEB_FONT_LIMITS.maxFaces) {
    const rule = lower.indexOf("@font-face", at);
    if (rule === -1) break;
    let i = rule + 10;
    while (i < text.length && /\s/.test(text[i]!)) i++;
    if (text[i] !== "{") {
      at = i;
      continue;
    }
    const close = text.indexOf("}", i + 1);
    if (close === -1) break;
    at = close + 1;
    const body = text.slice(i + 1, close);
    const family = cleanFontFamily(prop(body, "font-family") ?? "");
    const src = prop(body, "src");
    if (!family || !src) continue;
    const urls = urlsOf(src, base);
    if (urls.length === 0) continue;
    const style = /^\s*(?:italic|oblique)/i.test(prop(body, "font-style") ?? "") ? "italic" : "normal";
    out.push({ family, ...weightOf(prop(body, "font-weight")), style, urls });
  }
  return out;
}
