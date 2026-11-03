// Spec 033 · D6: familias de iconos (Lucide, Material Symbols Outlined, Phosphor Regular). Pura: sin DOM, Node ni React.
// Catálogos de nombres (Lucide estático; Material y Phosphor por import()), glifos por fragmento con caché y un
// resolutor síncrono para los exportadores tras precargar. Solo importa estáticamente `iconsets/index.gen.ts`.
import type { IconSetId } from "../model/types.ts";
import { ICON_NAMES, ICON_SHARDS } from "./iconsets/index.gen.ts";
import { LUCIDE_ALIASES, LUCIDE_ICONS, LUCIDE_VERSION } from "./lucideIcons.gen.ts";

export type { IconSetId };

export const ICON_SETS: readonly IconSetId[] = ["lucide", "material", "phosphor"];

export interface IconSetInfo {
  id: IconSetId;
  name: string;
  short: string;
  style: string;
  package: string;
  version: string;
  license: "ISC" | "Apache-2.0" | "MIT";
  viewBox: string;
  mode: "stroke" | "fill";
  naming: "kebab-case" | "snake_case";
  example: string;
  fallback: string;
  url: string;
}

export const ICON_SET_INFO: Readonly<Record<IconSetId, IconSetInfo>> = {
  lucide: {
    id: "lucide",
    name: "Lucide",
    short: "Lucide",
    style: "Trazo 2",
    package: "lucide-react",
    version: LUCIDE_VERSION,
    license: "ISC",
    viewBox: "0 0 24 24",
    mode: "stroke",
    naming: "kebab-case",
    example: "arrow-right",
    fallback: "circle-question-mark",
    url: "https://lucide.dev/icons",
  },
  material: {
    id: "material",
    name: "Material Symbols",
    short: "Material",
    style: "Outlined 400",
    package: "@material-symbols/svg-400",
    version: ICON_SHARDS.material.version,
    license: "Apache-2.0",
    viewBox: "0 -960 960 960",
    mode: "fill",
    naming: "snake_case",
    example: "arrow_forward",
    fallback: "help",
    url: "https://fonts.google.com/icons",
  },
  phosphor: {
    id: "phosphor",
    name: "Phosphor",
    short: "Phosphor",
    style: "Regular",
    package: "@phosphor-icons/core",
    version: ICON_SHARDS.phosphor.version,
    license: "MIT",
    viewBox: "0 0 256 256",
    mode: "fill",
    naming: "kebab-case",
    example: "arrow-right",
    fallback: "question",
    url: "https://phosphoricons.com",
  },
};

export function isIconSet(value: unknown): value is IconSetId {
  return value === "lucide" || value === "material" || value === "phosphor";
}

/** Familia efectiva de un nodo: ausente (o nula) = "lucide". */
export function iconSetOf(node: { iconSet?: IconSetId | null }): IconSetId {
  return isIconSet(node.iconSet) ? node.iconSet : "lucide";
}

/** Un `d` admitido: comandos, números y separadores (nada que pueda salir de un atributo). */
export const ICON_PATH_PATTERN = /^[MmZzLlHhVvCcSsQqTtAa0-9eE.,+\- ]{1,20000}$/;

export interface IconGlyph {
  viewBox: string;
  mode: "stroke" | "fill";
  paths: readonly string[];
}

export interface IconCatalog {
  set: IconSetId;
  version: string;
  /** Canónicos, ordenados. */
  names: readonly string[];
  /** Canónico de un nombre: alias, PascalCase y separadores mezclados. null si no existe. */
  canonical(name: string): string | null;
  /** Parecidos (Levenshtein), del más cercano al más lejano. */
  suggest(name: string, max?: number): string[];
  /** Exacto > prefijo > contiene (alfabético dentro de cada grupo); `total` cuenta todas las coincidencias. */
  search(query: string, limit: number): { names: string[]; total: number };
}

// ---------- Normalización de nombres ----------

/** "arrow-right", "arrowRight", "Arrow_Right" → "ArrowRight" (la regla histórica de Lucide). */
export function toPascal(name: string): string {
  return name
    .replace(/[^A-Za-z0-9\s_-]/g, "")
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((p) => p[0].toUpperCase() + p.slice(1))
    .join("");
}

/** "ArrowRight" → "arrow-right"; `sep` = "_" para Material. */
function toSeparated(name: string, sep: "-" | "_"): string {
  return name
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[\s_-]+/g, sep)
    .toLowerCase();
}

/** Clave sin separadores ni mayúsculas, para comparar nombres de cualquier forma. */
export function compactIconKey(name: string): string {
  return name.replace(/[\s_-]+/g, "").toLowerCase();
}

function levenshtein(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > limit) return limit + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** Candidatos `[nombre, canónico]` → hasta `max` parecidos, sin repetir canónico (distancia ≤ max(2, ⌊len/3⌋)). */
function suggestFrom(query: string, candidates: Iterable<readonly [string, string]>, max: number): string[] {
  if (!query || max <= 0) return [];
  const limit = Math.max(2, Math.floor(query.length / 3));
  const best = new Map<string, { name: string; dist: number }>();
  for (const [candidate, canonical] of candidates) {
    const dist = levenshtein(query, candidate, limit);
    if (dist > limit) continue;
    const prev = best.get(canonical);
    if (!prev || dist < prev.dist || (dist === prev.dist && candidate === canonical)) best.set(canonical, { name: candidate, dist });
  }
  return [...best.values()]
    .sort((a, b) => a.dist - b.dist || a.name.localeCompare(b.name))
    .slice(0, max)
    .map((s) => s.name);
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const words = (s: string) => fold(s).split(/[\s\-_/]+/).filter(Boolean);

function searchNames(names: readonly string[], query: string, limit: number): { names: string[]; total: number } {
  const q = words(query);
  const max = Math.max(0, Math.floor(limit));
  if (q.length === 0) return { names: names.slice(0, max), total: names.length };
  const phrase = q.join(" ");
  const exact: string[] = [];
  const prefix: string[] = [];
  const contains: string[] = [];
  for (const name of names) {
    const spaced = words(name).join(" ");
    if (spaced === phrase) exact.push(name);
    else if (spaced.startsWith(phrase)) prefix.push(name);
    else if (q.every((w) => spaced.includes(w))) contains.push(name);
  }
  const all = [...exact, ...prefix, ...contains];
  return { names: all.slice(0, max), total: all.length };
}

// ---------- Catálogos ----------

function lucideCatalog(): IconCatalog {
  const set = new Set(LUCIDE_ICONS);
  const byPascal = new Map<string, string>();
  for (const name of LUCIDE_ICONS) byPascal.set(toPascal(name), name);
  for (const [alias, target] of Object.entries(LUCIDE_ALIASES)) {
    const key = toPascal(alias);
    if (!byPascal.has(key)) byPascal.set(key, target);
  }
  const candidates: (readonly [string, string])[] = [
    ...LUCIDE_ICONS.map((n) => [n, n] as const),
    ...Object.entries(LUCIDE_ALIASES).map(([a, t]) => [a, t] as const),
  ];
  return {
    set: "lucide",
    version: LUCIDE_VERSION,
    names: LUCIDE_ICONS,
    canonical(name) {
      const trimmed = name.trim();
      if (!trimmed) return null;
      if (set.has(trimmed)) return trimmed;
      const alias = LUCIDE_ALIASES[trimmed];
      if (alias) return alias;
      return byPascal.get(toPascal(trimmed)) ?? null;
    },
    suggest: (name, max = 3) => suggestFrom(toSeparated(name, "-"), candidates, max),
    search: (query, limit) => searchNames(LUCIDE_ICONS, query, limit),
  };
}

/** Catálogo de Material (snake_case) o Phosphor (kebab-case) desde su lista de canónicos ordenada. */
export function namedCatalog(setId: "material" | "phosphor", version: string, names: readonly string[]): IconCatalog {
  const sep = setId === "material" ? "_" : "-";
  const set = new Set(names);
  const byKey = new Map<string, string>();
  for (const n of names) {
    const key = compactIconKey(n);
    if (!byKey.has(key)) byKey.set(key, n);
  }
  const candidates = names.map((n) => [n, n] as const);
  const lookup = (raw: string): string | null => {
    if (set.has(raw)) return raw;
    const separated = toSeparated(raw, sep);
    if (set.has(separated)) return separated;
    return byKey.get(compactIconKey(raw)) ?? null;
  };
  return {
    set: setId,
    version,
    names,
    canonical(name) {
      const trimmed = name.trim();
      if (!trimmed) return null;
      const hit = lookup(trimmed);
      if (hit) return hit;
      // Componentes de @phosphor-icons/react 2.1: `ArrowRightIcon` → `arrow-right`.
      if (setId === "phosphor" && /Icon$/.test(trimmed) && trimmed.length > 4) return lookup(trimmed.slice(0, -4));
      return null;
    },
    suggest: (name, max = 3) => suggestFrom(toSeparated(name, sep), candidates, max),
    search: (query, limit) => searchNames(names, query, limit),
  };
}

const LUCIDE_CATALOG = lucideCatalog();
const catalogs = new Map<IconSetId, IconCatalog>([["lucide", LUCIDE_CATALOG]]);
const catalogLoads = new Map<IconSetId, Promise<IconCatalog>>();

export function loadIconCatalog(set: IconSetId): Promise<IconCatalog> {
  const ready = catalogs.get(set);
  if (ready) return Promise.resolve(ready);
  if (set === "lucide") return Promise.resolve(LUCIDE_CATALOG);
  let pending = catalogLoads.get(set);
  if (!pending) {
    pending = ICON_NAMES[set]().then(
      (mod) => {
        const catalog = namedCatalog(set, ICON_SHARDS[set].version, mod.NAMES.split("\n").filter(Boolean));
        catalogs.set(set, catalog);
        return catalog;
      },
      (err: unknown) => {
        // Sin caché del fallo: el siguiente intento vuelve a pedirlo.
        catalogLoads.delete(set);
        throw err;
      },
    );
    catalogLoads.set(set, pending);
  }
  return pending;
}

export function iconCatalogIfLoaded(set: IconSetId): IconCatalog | null {
  return catalogs.get(set) ?? null;
}

/** Carga los catálogos de las tres familias (idempotente). Servidor, scripts y pruebas antes de validar. */
export async function ensureIconCatalogs(): Promise<void> {
  await Promise.all(ICON_SETS.map((s) => loadIconCatalog(s)));
}

// ---------- Glifos ----------

/** Índice del fragmento que contiene `name` (último `first` ≤ name, con `<` de JS); -1 si va antes del primero. */
export function shardIndexOf(first: readonly string[], name: string): number {
  let lo = 0;
  let hi = first.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (first[mid] <= name) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/** Parsea un fragmento: `nombre\td1\td2\n…`; los `d` que no casan ICON_PATH_PATTERN se descartan (defensa en profundidad). */
export function parseShard(data: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const line of data.split("\n")) {
    if (!line) continue;
    const [name, ...paths] = line.split("\t");
    const valid = paths.filter((d) => ICON_PATH_PATTERN.test(d));
    if (name && valid.length > 0) out.set(name, valid);
  }
  return out;
}

const glyphs = new Map<IconSetId, Map<string, IconGlyph>>(ICON_SETS.map((s) => [s, new Map()]));
const shardLoads = new Map<string, Promise<void>>();
const loadedShards = new Set<string>();

function loadShard(set: IconSetId, index: number): Promise<void> {
  const key = `${set}:${index}`;
  if (loadedShards.has(key)) return Promise.resolve();
  let pending = shardLoads.get(key);
  if (!pending) {
    const loader = ICON_SHARDS[set].load[index];
    if (!loader) return Promise.resolve();
    const info = ICON_SET_INFO[set];
    pending = loader().then(
      (mod) => {
        const cache = glyphs.get(set)!;
        for (const [name, paths] of parseShard(mod.DATA)) cache.set(name, { viewBox: info.viewBox, mode: info.mode, paths });
        loadedShards.add(key);
        shardLoads.delete(key);
      },
      (err: unknown) => {
        shardLoads.delete(key);
        throw err;
      },
    );
    shardLoads.set(key, pending);
  }
  return pending;
}

async function glyphOfCanonical(set: IconSetId, canonical: string): Promise<IconGlyph | null> {
  const cached = glyphs.get(set)!.get(canonical);
  if (cached) return cached;
  const index = shardIndexOf(ICON_SHARDS[set].first, canonical);
  if (index < 0) return null;
  await loadShard(set, index);
  return glyphs.get(set)!.get(canonical) ?? null;
}

/** Glifo de un icono (acepta alias y otras formas del nombre). null = no existe en la familia. */
export async function loadIconGlyph(set: IconSetId, name: string): Promise<IconGlyph | null> {
  const catalog = await loadIconCatalog(set);
  const canonical = catalog.canonical(name);
  if (!canonical) return null;
  return glyphOfCanonical(set, canonical);
}

/** Síncrono: el glifo si ya está en caché, null si no existe, undefined si aún no se sabe (sin cargar). */
export function cachedIconGlyph(set: IconSetId, name: string): IconGlyph | null | undefined {
  const catalog = iconCatalogIfLoaded(set);
  if (!catalog) return undefined;
  const canonical = catalog.canonical(name);
  if (!canonical) return null;
  const glyph = glyphs.get(set)!.get(canonical);
  if (glyph) return glyph;
  const index = shardIndexOf(ICON_SHARDS[set].first, canonical);
  return index >= 0 && loadedShards.has(`${set}:${index}`) ? null : undefined;
}

export interface IconRef {
  set: IconSetId;
  name: string;
}

/** Glifo del icono (canónico) o el de reserva de su familia; null = no precargado. */
export type IconResolver = (set: IconSetId, name: string) => IconGlyph | null;

/**
 * Precarga los glifos de `refs` (y la reserva de cada familia vista, también la de un ref sin nombre) y devuelve un
 * resolutor síncrono.
 */
export async function preloadIconGlyphs(refs: readonly IconRef[]): Promise<IconResolver> {
  const used = new Set<IconSetId>(refs.map((r) => r.set));
  await Promise.all([
    ...refs.filter((r) => r.name.trim()).map((r) => loadIconGlyph(r.set, r.name)),
    ...[...used].map((s) => loadIconGlyph(s, ICON_SET_INFO[s].fallback)),
  ]);
  return (set, name) => {
    const catalog = iconCatalogIfLoaded(set);
    if (!catalog) return null;
    const canonical = catalog.canonical(name) ?? ICON_SET_INFO[set].fallback;
    return glyphs.get(set)!.get(canonical) ?? null;
  };
}
