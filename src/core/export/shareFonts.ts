// Sprint 7 · fuentes de un snapshot compartido: qué caras de Google hacen falta para lo que pinta el documento y
// cómo se escriben en `data:`. Puro: el servidor lee la hoja reconstruida de su caché (`GoogleFontCache.css`) y los
// woff2 (`GoogleFontCache.file`); aquí solo se parsea esa hoja con reglas estrictas y se elige qué caras incrustar.
import type { JavDocument, JavNode, ThemeModes } from "../model/types.ts";
import { googleFont, type GoogleFont } from "../render/googleFonts.ts";
import { DEFAULT_FONT } from "../render/style.ts";
import { fontUsage, isDocumentFamily, type StyleUsage } from "./fonts.ts";

/** Una cara de la hoja reconstruida por la caché (`rebuildGoogleCss`), ya validada. */
export interface CachedFace {
  family: string;
  style: "normal" | "italic";
  /** Peso fijo (`[w, w]`) o rango de una variable (`[100, 900]`). */
  weight: [number, number];
  stretch?: string;
  unicodeRange?: string;
  /** Id de 32 hex del woff2 en la caché. */
  fileId: string;
}

/** Familia de Google que hay que incrustar, con los estilos y pesos que pintan los textos. */
export interface GoogleNeed {
  font: GoogleFont;
  usage: StyleUsage;
}

const sameFamily = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * Familias del catálogo de Google que usan los textos de `roots` (las del documento tapan a Google, como en el
 * canvas). Una familia que no está en ninguno de los dos se queda con la reserva del navegador, igual que en el editor.
 */
export function googleNeeds(doc: JavDocument, roots: { node: JavNode; modes: ThemeModes }[]): GoogleNeed[] {
  const out: GoogleNeed[] = [];
  for (const [family, usage] of fontUsage(doc, roots)) {
    if (isDocumentFamily(doc, family)) continue;
    const font = googleFont(family);
    if (!font) continue;
    if (!usage.normal.size && !usage.italic.size) usage.normal.add(400);
    out.push({ font, usage });
  }
  // Inter es la familia del cuerpo: los textos sin familia la usan (ya entra por `fontUsage`).
  return out.sort((a, b) => a.font.family.localeCompare(b.font.family));
}

const FACE_RE = /@font-face\s*\{([^{}]*)\}/g;
const DECL: Record<string, RegExp> = {
  "font-family": /^"([A-Za-z0-9 ._-]{1,64})"$/,
  "font-style": /^(normal|italic)$/,
  "font-weight": /^(\d{1,4})(?: (\d{1,4}))?$/,
  "font-stretch": /^(\d{1,3}(?:\.\d{1,3})?%)$/,
  "font-display": /^(swap)$/,
  src: /^url\(\/api\/fonts\/google\/files\/([a-f0-9]{32})\.woff2\) format\("woff2"\)$/,
  "unicode-range": /^(U\+[0-9A-Fa-f?]{1,6}(?:-[0-9A-Fa-f]{1,6})?(?:,\s*U\+[0-9A-Fa-f?]{1,6}(?:-[0-9A-Fa-f]{1,6})?)*)$/,
};

/**
 * Caras de la hoja de la caché local (la que escribe `rebuildGoogleCss`). Se vuelve a validar todo con reglas
 * estrictas: un bloque con una propiedad desconocida, repetida o un valor que no cuadra se descarta entero.
 */
export function parseCachedFaces(css: string, family: string): CachedFace[] {
  const faces: CachedFace[] = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, body] of text.matchAll(FACE_RE)) {
    const decl = new Map<string, RegExpExecArray>();
    let bad = false;
    for (const part of body.split(";")) {
      const t = part.trim();
      if (!t) continue;
      const colon = t.indexOf(":");
      const prop = colon < 0 ? "" : t.slice(0, colon).trim().toLowerCase();
      const rule = Object.hasOwn(DECL, prop) ? DECL[prop] : undefined;
      const m = rule?.exec(t.slice(colon + 1).trim());
      if (!m || decl.has(prop)) {
        bad = true;
        break;
      }
      decl.set(prop, m);
    }
    if (bad) continue;
    const fam = decl.get("font-family")?.[1];
    const style = decl.get("font-style")?.[1];
    const weight = decl.get("font-weight");
    const src = decl.get("src")?.[1];
    if (!fam || !sameFamily(fam, family) || (style !== "normal" && style !== "italic") || !weight || !src) continue;
    const lo = Number(weight[1]);
    const hi = weight[2] ? Number(weight[2]) : lo;
    if (!(lo >= 1 && hi <= 1000 && lo <= hi)) continue;
    faces.push({
      family,
      style,
      weight: [lo, hi],
      ...(decl.has("font-stretch") ? { stretch: decl.get("font-stretch")![1] } : {}),
      ...(decl.has("unicode-range") ? { unicodeRange: decl.get("unicode-range")![1] } : {}),
      fileId: src,
    });
  }
  return faces;
}

/** Rangos `[desde, hasta]` de un `unicode-range` (`U+0-FF, U+131, U+4??`). */
export function unicodeRanges(range: string): [number, number][] {
  return range.split(",").map((part) => {
    const p = part.trim().slice(2);
    if (p.includes("?")) return [parseInt(p.replace(/\?/g, "0"), 16), parseInt(p.replace(/\?/g, "F"), 16)];
    const [a, b] = p.split("-");
    const lo = parseInt(a!, 16);
    return [lo, b ? parseInt(b, 16) : lo];
  });
}

/** ¿La cara cubre algún carácter de `chars`? Sin `unicode-range` cubre todo. */
export function coversAny(face: CachedFace, chars: ReadonlySet<number>): boolean {
  if (!face.unicodeRange) return true;
  const ranges = unicodeRanges(face.unicodeRange);
  for (const c of chars) if (ranges.some(([lo, hi]) => c >= lo && c <= hi)) return true;
  return false;
}

/**
 * Peso de la cara que elegiría el navegador (CSS Fonts 4, § Font matching) para `wanted` entre los disponibles:
 * dentro de un rango, ese; si no, 400 → 500 → más finos → más gruesos; 500 → 400…; < 400 más finos primero; > 500
 * más gruesos primero.
 */
export function matchWeight(available: readonly [number, number][], wanted: number): [number, number] | null {
  if (!available.length) return null;
  const hit = available.find(([lo, hi]) => wanted >= lo && wanted <= hi);
  if (hit) return hit;
  const lighter = available.filter(([, hi]) => hi < wanted).sort((a, b) => b[1] - a[1]);
  const heavier = available.filter(([lo]) => lo > wanted).sort((a, b) => a[0] - b[0]);
  if (wanted >= 400 && wanted <= 500) {
    const upTo500 = heavier.filter(([lo]) => lo <= 500);
    return upTo500[0] ?? lighter[0] ?? heavier[0] ?? null;
  }
  return wanted < 400 ? (lighter[0] ?? heavier[0] ?? null) : (heavier[0] ?? lighter[0] ?? null);
}

/**
 * Caras que hay que incrustar para una familia: por cada (estilo, peso) usado, las de ese peso según `matchWeight`
 * (una cursiva que la familia no tiene se sintetiza de la normal, como en el canvas) y solo los subconjuntos
 * (`unicode-range`) que cubren algún carácter de los textos.
 */
export function selectFaces(faces: readonly CachedFace[], usage: StyleUsage, chars: ReadonlySet<number>): CachedFace[] {
  const picked = new Set<CachedFace>();
  const pick = (style: "normal" | "italic", weight: number) => {
    let pool = faces.filter((f) => f.style === style);
    if (!pool.length) pool = faces.filter((f) => f.style !== style);
    const keys = [...new Map(pool.map((f) => [`${f.weight[0]}-${f.weight[1]}`, f.weight])).values()];
    const w = matchWeight(keys, weight);
    if (!w) return;
    for (const f of pool) if (f.weight[0] === w[0] && f.weight[1] === w[1] && coversAny(f, chars)) picked.add(f);
  };
  for (const w of usage.normal) pick("normal", w);
  for (const w of usage.italic) pick("italic", w);
  return faces.filter((f) => picked.has(f));
}

/** `@font-face` con el woff2 en `data:` (la familia ya validada; el base64 solo trae `[A-Za-z0-9+/=]`). */
export function embeddedFaceCss(face: CachedFace, base64: string): string {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new Error("woff2 en base64 inválido");
  const weight = face.weight[0] === face.weight[1] ? String(face.weight[0]) : `${face.weight[0]} ${face.weight[1]}`;
  return [
    `@font-face { font-family: "${face.family}"; font-style: ${face.style}; font-weight: ${weight};`,
    face.stretch ? ` font-stretch: ${face.stretch};` : "",
    ` font-display: block; src: url(data:font/woff2;base64,${base64}) format("woff2");`,
    face.unicodeRange ? ` unicode-range: ${face.unicodeRange};` : "",
    " }",
  ].join("");
}

/** Familia del cuerpo (textos sin familia). */
export const SHARE_BODY_FONT = DEFAULT_FONT;
