// Genera src/core/render/googleFonts.gen.ts con el catálogo público de Google Fonts.
// Uso: npx tsx scripts/gen-google-fonts.ts [ruta/a/metadata.json]
// Sin argumento descarga https://fonts.google.com/metadata/fonts (JSON público, sin clave).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CATEGORY_CODES, fontSlug, type FontCategory } from "../src/core/render/googleFonts.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const METADATA_URL = "https://fonts.google.com/metadata/fonts";
export const OUTPUT_PATH = resolve(ROOT, "src/core/render/googleFonts.gen.ts");

/** Mismo patrón que `isSafeFont` (core/model/safe.ts): la familia acaba dentro de CSS. */
const SAFE_FAMILY = /^[A-Za-z0-9 ._-]{1,64}$/;

const CATEGORY_BY_LABEL: Record<string, FontCategory> = {
  "Sans Serif": "sans-serif",
  Serif: "serif",
  Display: "display",
  Handwriting: "handwriting",
  Monospace: "monospace",
};

interface RawFamily {
  family: string;
  category: string;
  popularity?: number;
  fonts: Record<string, unknown>;
  axes?: { tag: string; min: number; max: number }[];
}

/** `[familia, categoría, máscara de pesos normales, máscara de pesos cursivos, flags]` (bit 0: wght variable). */
export type CatalogRow = [string, number, number, number, number];

/** Bit i = peso (i + 1) · 100. Los pesos de ejes variables fuera de 100–900 (1, 1000) se ignoran. */
function weightBit(key: string): number {
  const w = Number(key);
  return Number.isInteger(w) && w >= 100 && w <= 900 && w % 100 === 0 ? 1 << (w / 100 - 1) : 0;
}

export function parseMetadata(text: string, warn: (msg: string) => void = console.warn): CatalogRow[] {
  // El endpoint antiguo anteponía `)]}'` contra JSON hijacking.
  const json = JSON.parse(text.replace(/^\)\]\}'\s*/, "")) as { familyMetadataList?: RawFamily[] };
  const list = json.familyMetadataList;
  if (!Array.isArray(list) || list.length < 1000) throw new Error("Metadatos de Google Fonts inesperados: falta familyMetadataList o tiene muy pocas familias.");
  const sorted = [...list].sort((a, b) => (a.popularity ?? Infinity) - (b.popularity ?? Infinity) || a.family.localeCompare(b.family));
  const rows: CatalogRow[] = [];
  const slugs = new Map<string, string>();
  for (const f of sorted) {
    if (!SAFE_FAMILY.test(f.family)) {
      warn(`Familia omitida (caracteres no permitidos): ${JSON.stringify(f.family)}`);
      continue;
    }
    const category = CATEGORY_BY_LABEL[f.category];
    if (!category) throw new Error(`Categoría desconocida «${f.category}» en ${f.family}.`);
    let normal = 0;
    let italic = 0;
    for (const key of Object.keys(f.fonts ?? {})) {
      if (key.endsWith("i")) italic |= weightBit(key.slice(0, -1));
      else normal |= weightBit(key);
    }
    if (!normal && !italic) continue;
    const slug = fontSlug(f.family);
    const other = slugs.get(slug);
    if (other) throw new Error(`Slug repetido «${slug}»: ${other} y ${f.family}.`);
    slugs.set(slug, f.family);
    const variable = (f.axes ?? []).some((a) => a.tag === "wght") ? 1 : 0;
    rows.push([f.family, CATEGORY_CODES.indexOf(category), normal, italic, variable]);
  }
  return rows;
}

export function renderModule(rows: CatalogRow[], date: string): string {
  return [
    `// Generado por scripts/gen-google-fonts.ts desde ${METADATA_URL} (${date}). No editar a mano.`,
    "// Filas: [familia, categoría (índice de CATEGORY_CODES), pesos normales, pesos cursivos, flags].",
    "// Máscaras: bit i = peso (i + 1) · 100. Flags: bit 0 = eje wght variable. Orden: popularidad.",
    "",
    "export const GOOGLE_FONT_ROWS: readonly (readonly [string, number, number, number, number])[] = [",
    ...rows.map((r) => `${JSON.stringify(r)},`),
    "];",
    "",
  ].join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const source = process.argv[2];
  const text = source
    ? readFileSync(source, "utf8")
    : await (async () => {
        const res = await fetch(METADATA_URL, { redirect: "error", signal: AbortSignal.timeout(30_000) });
        if (!res.ok) throw new Error(`${METADATA_URL} respondió ${res.status}`);
        return res.text();
      })();
  const rows = parseMetadata(text);
  writeFileSync(OUTPUT_PATH, renderModule(rows, new Date().toISOString().slice(0, 10)));
  console.log(`googleFonts.gen.ts: ${rows.length} familias.`);
}
