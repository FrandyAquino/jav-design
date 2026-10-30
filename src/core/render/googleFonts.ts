// Catálogo de Google Fonts embebido (googleFonts.gen.ts): búsqueda sin red, slugs y URL de css2.
// Solo lo importan el servidor y el chunk diferido del selector; style.ts no (pesa ~70 KB).
import { GOOGLE_FONT_ROWS } from "./googleFonts.gen.ts";

export type FontCategory = "sans-serif" | "serif" | "display" | "handwriting" | "monospace";

/** Orden de las categorías en las filas generadas (índice → categoría). */
export const CATEGORY_CODES: readonly FontCategory[] = ["sans-serif", "serif", "display", "handwriting", "monospace"];

export interface GoogleFont {
  family: string;
  slug: string;
  category: FontCategory;
  /** Pesos disponibles (normal ∪ cursiva), ascendentes, múltiplos de 100. */
  weights: number[];
  italic: boolean;
  /** Eje `wght` variable: cualquier peso entre el primero y el último de su estilo. */
  variable: boolean;
  /** Posición por popularidad (0 = la más usada). */
  rank: number;
  /** Pesos con estilo normal (vacío si la familia solo tiene cursiva). */
  normalWeights: number[];
  /** Pesos con cursiva (vacío si no tiene). */
  italicWeights: number[];
}

function maskWeights(mask: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < 9; i++) if (mask & (1 << i)) out.push((i + 1) * 100);
  return out;
}

/** "Noto Sans JP" → "noto-sans-jp". */
export function fontSlug(family: string): string {
  return family
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export const GOOGLE_FONTS: readonly GoogleFont[] = GOOGLE_FONT_ROWS.map(([family, cat, normal, italic, flags], rank) => ({
  family,
  slug: fontSlug(family),
  category: CATEGORY_CODES[cat] ?? "sans-serif",
  weights: maskWeights(normal | italic),
  italic: italic !== 0,
  variable: (flags & 1) === 1,
  rank,
  normalWeights: maskWeights(normal),
  italicWeights: maskWeights(italic),
}));

export const GOOGLE_FONT_COUNT: number = GOOGLE_FONTS.length;

const byFamily = new Map(GOOGLE_FONTS.map((f) => [f.family.toLowerCase(), f]));
const bySlug = new Map(GOOGLE_FONTS.map((f) => [f.slug, f]));

/** Familia exacta, sin distinguir mayúsculas. */
export function googleFont(family: string): GoogleFont | undefined {
  return byFamily.get(family.trim().toLowerCase());
}

export function googleFontBySlug(slug: string): GoogleFont | undefined {
  return bySlug.get(slug);
}

function fold(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}
const folded = GOOGLE_FONTS.map((f) => fold(f.family));

/** Prefijo de la familia → prefijo de una palabra → subcadena; empate por popularidad. Consulta vacía = todas por popularidad. */
export function searchGoogleFonts(query: string, category?: FontCategory, limit = Infinity): GoogleFont[] {
  const q = fold(query);
  const tiers: GoogleFont[][] = [[], [], []];
  GOOGLE_FONTS.forEach((f, i) => {
    if (category && f.category !== category) return;
    const name = folded[i];
    if (!q || name.startsWith(q)) tiers[0].push(f);
    else if (name.split(/[\s._-]+/).some((w) => w.startsWith(q))) tiers[1].push(f);
    else if (name.includes(q)) tiers[2].push(f);
  });
  return tiers.flat().slice(0, Math.max(0, limit));
}

export interface Css2Entry {
  font: GoogleFont;
  /** Pesos pedidos (por defecto, todos los de la familia; en variables, el rango completo). */
  weights?: number[];
  /** Incluir cursiva (solo si la familia la tiene). Por defecto, no. */
  italic?: boolean;
  /** Incluir el estilo normal. Por defecto, sí (si la familia lo tiene). */
  normal?: boolean;
}

/** Tuplas de un estilo: rango `min..max` en variables sin pesos pedidos; si no, los pedidos que existan (o el más cercano). */
function styleTuples(font: GoogleFont, available: number[], requested: number[] | undefined): string[] {
  if (!available.length) return [];
  const min = available[0];
  const max = available[available.length - 1];
  if (!requested) return font.variable && min !== max ? [`${min}..${max}`] : available.map(String);
  const picked = new Set<number>();
  for (const w of requested) {
    if (!Number.isFinite(w)) continue;
    const r = Math.round(w);
    if (font.variable ? r >= min && r <= max : available.includes(r)) picked.add(r);
    else picked.add(available.reduce((best, a) => (Math.abs(a - r) < Math.abs(best - r) ? a : best), available[0]));
  }
  return [...picked].sort((a, b) => a - b).map(String);
}

/** Espacios → `+`; el resto con encodeURIComponent (la API acepta `+` en `family` y `text`). */
function plus(s: string): string {
  return encodeURIComponent(s).replace(/%20/g, "+");
}

/**
 * URL de la API css2 (https://developers.google.com/fonts/docs/css2): ejes en orden alfabético (`ital,wght`),
 * tuplas ordenadas numéricamente y sin solaparse, `display=swap`. `text` limita la hoja a esos caracteres.
 */
export function css2Url(entries: Css2Entry[], opts: { text?: string } = {}): string {
  const families = entries.flatMap(({ font, weights, italic = false, normal = true }) => {
    const normalTuples = normal ? styleTuples(font, font.normalWeights, weights) : [];
    const italicTuples = italic ? styleTuples(font, font.italicWeights, weights) : [];
    if (!normalTuples.length && !italicTuples.length) {
      // Pidió solo un estilo que no existe: el otro, para no generar una URL inválida.
      const fallback = styleTuples(font, font.normalWeights, weights);
      if (fallback.length) return [`family=${plus(font.family)}:wght@${fallback.join(";")}`];
      return [`family=${plus(font.family)}:ital,wght@${styleTuples(font, font.italicWeights, weights).map((t) => `1,${t}`).join(";")}`];
    }
    if (!italicTuples.length) return [`family=${plus(font.family)}:wght@${normalTuples.join(";")}`];
    const tuples = [...normalTuples.map((t) => `0,${t}`), ...italicTuples.map((t) => `1,${t}`)];
    return [`family=${plus(font.family)}:ital,wght@${tuples.join(";")}`];
  });
  const query = [...families, "display=swap"];
  if (opts.text) query.push(`text=${plus(opts.text)}`);
  return `https://fonts.googleapis.com/css2?${query.join("&")}`;
}

function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, row[j]);
    }
    if (best > max) return max + 1;
    prev = row;
  }
  return prev[b.length];
}

/** Familia de Google más parecida (distancia de edición ≤ 2, sin mayúsculas); empate por popularidad. */
export function closestFamily(family: string): string | undefined {
  const q = family.trim().toLowerCase();
  if (!q) return undefined;
  let best: GoogleFont | undefined;
  let bestD = 3;
  for (const f of GOOGLE_FONTS) {
    const d = distance(q, f.family.toLowerCase(), 2);
    if (d < bestD) {
      best = f;
      bestD = d;
      if (d === 0) break;
    }
  }
  return best?.family;
}
