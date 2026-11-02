/**
 * `@font-face` de una hoja de estilos de la web (spec 025 · fuentes propias). Puro.
 *
 * La hoja es dato hostil: lectura lineal con topes (caracteres, reglas, URLs por regla), sin evaluar nada. Solo
 * salen familia, peso, estilo y URLs absolutas http(s) (o `data:` de fuente) resueltas contra `base`; quien lo
 * use empareja esas URLs con lo que la página ya cargó (nunca pide nada nuevo).
 */
import { isSafeFont } from "../model/safe.ts";

export const WEB_FONT_LIMITS = {
  /** Caracteres de CSS que se leen por hoja. */
  maxCssChars: 2_000_000,
  /** Reglas `@font-face` por hoja. */
  maxFaces: 200,
  /** URLs por regla (las de `src`, en orden de preferencia de la página). */
  maxUrls: 6,
  maxUrlChars: 2048,
} as const;

export interface WebFontFace {
  family: string; // isSafeFont, sin «$»
  weight: number; // 1–1000 (de un rango variable, el inicio si 400 no cae dentro)
  style: "normal" | "italic";
  urls: string[];
}

const FAMILY_MAX = 64;

/** Familia sin comillas ni escapes; `null` si no pasa `isSafeFont`. */
export function cleanFontFamily(raw: string): string | null {
  const v = raw.trim().replace(/^["']|["']$/g, "").replace(/\\/g, "").replace(/\s+/g, " ").trim();
  if (!v || v.length > FAMILY_MAX || v.startsWith("$") || !isSafeFont(v)) return null;
  return v;
}

function weightOf(raw: string | undefined): number {
  const v = (raw ?? "").trim().toLowerCase();
  if (!v || v === "normal") return 400;
  if (v === "bold") return 700;
  const nums = v.split(/\s+/).map(Number).filter((n) => Number.isFinite(n) && n >= 1 && n <= 1000);
  if (nums.length === 0) return 400;
  // Fuente variable («100 900»): 400 si cae dentro (el peso que más se usa), si no el inicio.
  if (nums.length >= 2) return nums[0]! <= 400 && nums[1]! >= 400 ? 400 : Math.round(nums[0]!);
  return Math.round(nums[0]!);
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

function urlsOf(src: string, base: string): string[] {
  const out: string[] = [];
  const re = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) && out.length < WEB_FONT_LIMITS.maxUrls) {
    const raw = (m[1] ?? m[2] ?? m[3] ?? "").trim();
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
    } catch {
      /* URL inválida */
    }
  }
  return out;
}

/** Reglas `@font-face` de `css` con URLs resueltas contra `base` (la URL de la hoja o de la página). */
export function parseFontFaces(css: string, base: string): WebFontFace[] {
  if (typeof css !== "string" || typeof base !== "string") return [];
  // Comentarios fuera: pueden esconder llaves.
  const text = css.slice(0, WEB_FONT_LIMITS.maxCssChars).replace(/\/\*[\s\S]*?\*\//g, " ");
  const out: WebFontFace[] = [];
  const re = /@font-face\s*\{([^}]*)\}/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) && out.length < WEB_FONT_LIMITS.maxFaces) {
    const body = m[1]!;
    const family = cleanFontFamily(prop(body, "font-family") ?? "");
    const src = prop(body, "src");
    if (!family || !src) continue;
    const urls = urlsOf(src, base);
    if (urls.length === 0) continue;
    const style = /^\s*(?:italic|oblique)/i.test(prop(body, "font-style") ?? "") ? "italic" : "normal";
    out.push({ family, weight: weightOf(prop(body, "font-weight")), style, urls });
  }
  return out;
}
