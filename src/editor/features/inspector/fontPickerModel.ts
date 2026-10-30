// Lógica pura del selector de fuentes y de la subida (spec 011 · B y C). El catálogo llega como parámetro.
import { MAX_FONT_BYTES, MAX_FONTS, MAX_FONTS_TOTAL_BYTES, familyFromFileName, type FontInfo, type FontSniffError } from "../../../core/model/fontInfo.ts";
import { isSafeFont } from "../../../core/model/safe.ts";
import type { DocumentFont, FontFormat } from "../../../core/model/types.ts";
import type { FontCategory, GoogleFont } from "../../../core/render/googleFonts.ts";

export type FontOrigin = "all" | "document" | "google";
export type FontRowSource = "default" | "document" | "google" | "system";
export type FontGroupId = "used" | "custom" | "google";

export interface FontOption {
  kind: "font";
  /** Único en la lista (grupo + familia): una familia puede salir en dos grupos. */
  key: string;
  group: FontGroupId;
  family: string;
  source: FontRowSource;
  category?: FontCategory;
  /** Slug de Google para la vista previa (solo si la familia es del catálogo y no la tapa una propia). */
  slug?: string;
  /** Ids de archivos propios de la familia (grupo «Fuentes propias»). */
  fontIds?: string[];
}

export interface FontHeader {
  kind: "header";
  key: string;
  group: FontGroupId;
  label: string;
}

export type FontListRow = FontHeader | FontOption;

export interface FontList {
  /** Cabeceras y opciones aplanadas en orden (la lista virtual las pinta con el mismo alto). */
  rows: FontListRow[];
  /** Solo las opciones, en el mismo orden (índices de teclado). */
  options: FontOption[];
  googleCount: number;
}

export const CATEGORY_LABEL: Record<FontCategory, string> = {
  "sans-serif": "Sans serif",
  serif: "Serif",
  display: "Display",
  handwriting: "Manuscrita",
  monospace: "Monoespaciada",
};

export const CATEGORY_SHORT: Record<FontCategory, string> = {
  "sans-serif": "Sans",
  serif: "Serif",
  display: "Display",
  handwriting: "Manuscrita",
  monospace: "Mono",
};

/** Sin acentos ni mayúsculas. */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/** 0 prefijo de la familia · 1 prefijo de una palabra · 2 subcadena · -1 no coincide. Consulta vacía = 0. */
export function rankMatch(family: string, query: string): number {
  const q = fold(query);
  if (!q) return 0;
  const name = fold(family);
  if (name.startsWith(q)) return 0;
  if (name.split(/[\s._-]+/).some((w) => w.startsWith(q))) return 1;
  return name.includes(q) ? 2 : -1;
}

const sameFamily = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export interface FontListInput {
  /** Familias que pintan los textos del documento (resueltas). */
  used: readonly string[];
  /** Archivos propios del documento por id. */
  documentFonts: Readonly<Record<string, DocumentFont>>;
  /** Catálogo de Google en orden de popularidad. */
  catalog: readonly GoogleFont[];
  /** Busca una familia en el catálogo (sin distinguir mayúsculas). */
  lookup: (family: string) => GoogleFont | undefined;
  query: string;
  origin: FontOrigin;
  category?: FontCategory;
  /** Familia por defecto (Inter): en el grupo del documento cuenta como Google. */
  defaultFamily?: string;
}

/**
 * Grupos del selector: «En este documento» (usadas por textos y propias), «Fuentes propias» y
 * «Google Fonts · N». Dentro de cada grupo: prefijo → palabra → subcadena; en Google, el desempate es la popularidad.
 */
export function buildFontList(input: FontListInput): FontList {
  const { documentFonts, catalog, lookup, query, origin, category, defaultFamily = "Inter" } = input;
  const customByFamily = new Map<string, { family: string; ids: string[] }>();
  for (const [id, f] of Object.entries(documentFonts)) {
    const key = f.family.toLowerCase();
    const entry = customByFamily.get(key) ?? { family: f.family, ids: [] };
    entry.ids.push(id);
    customByFamily.set(key, entry);
  }
  const describe = (family: string, group: FontGroupId): FontOption | null => {
    const custom = customByFamily.get(family.toLowerCase());
    const google = custom ? undefined : lookup(family);
    const source: FontRowSource = custom ? "document" : sameFamily(family, defaultFamily) ? "default" : google ? "google" : "system";
    const cat = custom ? undefined : google?.category;
    if (category && cat !== category) return null;
    return {
      kind: "font",
      key: `${group}:${family.toLowerCase()}`,
      group,
      family: custom?.family ?? google?.family ?? family,
      source,
      ...(cat ? { category: cat } : {}),
      ...(google ? { slug: google.slug } : {}),
      ...(custom ? { fontIds: custom.ids } : {}),
    };
  };
  const ranked = (families: string[], group: FontGroupId) =>
    families
      .map((family) => ({ family, rank: rankMatch(family, query) }))
      .filter((x) => x.rank >= 0)
      .sort((a, b) => a.rank - b.rank || a.family.localeCompare(b.family, "es"))
      .map((x) => describe(x.family, group))
      .filter((x): x is FontOption => x !== null);

  const rows: FontListRow[] = [];
  const options: FontOption[] = [];
  const push = (group: FontGroupId, label: string, items: FontOption[], always = false) => {
    if (items.length === 0 && !always) return;
    rows.push({ kind: "header", key: `h:${group}`, group, label });
    rows.push(...items);
    options.push(...items);
  };

  if (origin !== "google") {
    const docFamilies: string[] = [];
    for (const f of [...input.used, ...[...customByFamily.values()].map((c) => c.family)]) {
      if (!docFamilies.some((x) => sameFamily(x, f))) docFamilies.push(f);
    }
    push("used", "En este documento", ranked(docFamilies, "used"));
    push("custom", "Fuentes propias", ranked([...customByFamily.values()].map((c) => c.family), "custom"));
  }

  let googleCount = 0;
  if (origin !== "document") {
    const tiers: GoogleFont[][] = [[], [], []];
    for (const f of catalog) {
      if (category && f.category !== category) continue;
      const r = rankMatch(f.family, query);
      if (r >= 0) tiers[r].push(f);
    }
    const google = tiers.flat().map(
      (f): FontOption => ({ kind: "font", key: `google:${f.family.toLowerCase()}`, group: "google", family: f.family, source: "google", category: f.category, slug: f.slug }),
    );
    googleCount = google.length;
    // La cabecera queda aunque no haya coincidencias: dice «· 0» y aloja la nota de sin conexión.
    push("google", `Google Fonts · ${thousands(googleCount)}`, google, options.length > 0 || google.length > 0);
  }
  return { rows, options, googleCount };
}

/** «1.959»: separador de miles siempre (es-ES no agrupa números de cuatro cifras). */
export function thousands(n: number): string {
  return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/**
 * Sin conexión en el selector: el navegador lo dice o fallan varias vistas previas y casi ninguna carga.
 * Un fallo suelto (una familia que el servidor no consigue) no basta para avisar.
 */
export function previewsOffline(failed: number, loaded: number, online = true): boolean {
  return !online || (failed >= 3 && failed >= loaded);
}

/** Filas montadas de una lista virtual: las visibles ± `overscan`. `end` excluido. */
export function windowRows(scrollTop: number, rowH: number, viewH: number, total: number, overscan: number): { start: number; end: number } {
  if (total <= 0 || rowH <= 0) return { start: 0, end: 0 };
  const first = Math.floor(Math.max(0, scrollTop) / rowH);
  const last = Math.ceil((Math.max(0, scrollTop) + Math.max(0, viewH)) / rowH);
  return { start: Math.max(0, Math.min(total, first - overscan)), end: Math.min(total, Math.max(0, last + overscan)) };
}

// ── Subida ──────────────────────────────────────────────────────────

export interface UploadProposal {
  family: string;
  weight: number;
  italic: boolean;
}

/** Peso de la escala 100–900 más cercano. */
const toScale = (w: number) => Math.min(900, Math.max(100, Math.round(w / 100) * 100));

/** Familia, peso y cursiva propuestos: lo que digan las tablas `name`/`OS/2` y, si falta, el nombre del archivo. */
export function proposeUpload(fileName: string, info: FontInfo | FontSniffError): UploadProposal {
  const fromName = familyFromFileName(fileName);
  const sniffed = typeof info === "object" ? info : undefined;
  const family = (sniffed?.family && isSafeFont(sniffed.family) && !sniffed.family.startsWith("$") ? sniffed.family : fromName.family).slice(0, 64);
  const weight = toScale(sniffed?.weight ?? fromName.weight ?? 400);
  const italic = sniffed?.italic ?? fromName.italic ?? false;
  return { family, weight, italic };
}

const EXTENSIONS: Record<string, FontFormat> = { ttf: "ttf", otf: "otf", woff: "woff", woff2: "woff2" };

export const UPLOAD_ERRORS = {
  invalid: "El archivo no es una fuente válida (TTF, OTF, WOFF o WOFF2).",
  collection: "Las colecciones (.ttc) no se admiten: exporta cada estilo por separado.",
  extension: "La extensión no coincide con el contenido del archivo.",
  size: "La fuente pesa más de 4 MB.",
  family: "Familia: solo letras, números, espacios, puntos, _ y - (máx. 64).",
} as const;

/** Error que impide leer el archivo (antes de proponer nada) o `null`. */
export function fileError(fileName: string, size: number, info: FontInfo | FontSniffError): string | null {
  if (size > MAX_FONT_BYTES) return UPLOAD_ERRORS.size;
  if (info === "collection" || /\.(ttc|otc)$/i.test(fileName)) return UPLOAD_ERRORS.collection;
  if (info === "invalid") return UPLOAD_ERRORS.invalid;
  const ext = /\.([A-Za-z0-9]+)$/.exec(fileName)?.[1]?.toLowerCase() ?? "";
  if (EXTENSIONS[ext] !== info.format) return UPLOAD_ERRORS.extension;
  return null;
}

export interface UploadEntry {
  family: string;
  weight: number;
  italic: boolean;
  /** Error de lectura (`fileError`); si lo hay, la entrada no cuenta. */
  error: string | null;
  bytes: number;
}

/**
 * Error de una entrada ya leída: el de lectura, la familia inválida o un `(familia, peso, estilo)` que ya
 * existe en el documento o en una entrada anterior del mismo envío.
 */
export function uploadError(entries: readonly UploadEntry[], index: number, existing: readonly DocumentFont[]): string | null {
  const e = entries[index];
  if (!e) return null;
  if (e.error) return e.error;
  const family = e.family.trim();
  if (!isSafeFont(family) || family.startsWith("$")) return UPLOAD_ERRORS.family;
  const style = e.italic ? "italic" : "normal";
  const same = (f: { family: string; weight: number; style: string }) => sameFamily(f.family.trim(), family) && f.weight === e.weight && f.style === style;
  const earlier = entries.slice(0, index).some((o, i) => !uploadEntryBlocked(entries, i, existing) && same({ family: o.family, weight: o.weight, style: o.italic ? "italic" : "normal" }));
  if (earlier || existing.some(same)) return `Ya existe «${family}» ${e.weight} ${style} en este documento.`;
  return null;
}

/** Solo el error propio, sin duplicados (evita recursión en `uploadError`). */
function uploadEntryBlocked(entries: readonly UploadEntry[], index: number, existing: readonly DocumentFont[]): boolean {
  const e = entries[index];
  if (!e || e.error) return true;
  const family = e.family.trim();
  if (!isSafeFont(family) || family.startsWith("$")) return true;
  const style = e.italic ? "italic" : "normal";
  return existing.some((f) => sameFamily(f.family, family) && f.weight === e.weight && f.style === style);
}

/** Error global sobre los botones (límite de archivos o de tamaño total) o `null`. */
export function uploadLimitError(existing: readonly DocumentFont[], validBytes: readonly number[]): string | null {
  if (validBytes.length === 0) return null;
  if (existing.length + validBytes.length > MAX_FONTS) return `Este documento ya tiene ${MAX_FONTS} archivos de fuente; quita alguno antes.`;
  const current = existing.reduce((sum, f) => sum + Math.floor((f.data.length * 3) / 4), 0);
  const added = validBytes.reduce((sum, b) => sum + b, 0);
  return current + added > MAX_FONTS_TOTAL_BYTES ? "Las fuentes del documento superarían 24 MB." : null;
}

/** «Añadir fuente» · «Añadir 3 fuentes». */
export function addButtonLabel(valid: number): string {
  return valid > 1 ? `Añadir ${valid} fuentes` : "Añadir fuente";
}
