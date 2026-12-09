// CSS de las fuentes del documento y qué familias de Google hay que cargar (spec 011 · T10).
// Puro y sin el catálogo de Google: lo usa `services/fonts.ts`, que importa el catálogo solo si hace falta.
import { fontWeightDescriptor, isFontWeightRange } from "../../core/model/fontInfo.ts";
import { isSafeFont } from "../../core/model/safe.ts";
import type { DocumentFont, FontFormat, JavDocument, JavNode } from "../../core/model/types.ts";
import { DEFAULT_FONT } from "../../core/render/style.ts";

const CSS_FORMAT: Record<FontFormat, string> = { ttf: "truetype", otf: "opentype", woff: "woff", woff2: "woff2" };
const MIME: Record<FontFormat, string> = { ttf: "font/ttf", otf: "font/otf", woff: "font/woff", woff2: "font/woff2" };
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const sameFamily = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** ¿Una familia que puede ir entre comillas en CSS? Solo la lista blanca de `isSafeFont`, sin `$variable`. */
const plainFamily = (family: unknown): family is string => typeof family === "string" && !family.startsWith("$") && isSafeFont(family);

/**
 * Un `@font-face` por archivo propio del documento, con la fuente en `data:` (la CSP ya permite
 * `font-src data:`). Los archivos que no cuadran (familia, peso, estilo, formato o base64) se omiten:
 * nada del documento llega al CSS sin validar.
 */
export function documentFontFaceCss(fonts: Readonly<Record<string, DocumentFont>> | undefined): string {
  if (!fonts) return "";
  const rules: string[] = [];
  for (const id of Object.keys(fonts).sort()) {
    const f = fonts[id];
    if (!f || !plainFamily(f.family)) continue;
    if (!Number.isInteger(f.weight) || f.weight < 1 || f.weight > 1000) continue;
    if (f.weightRange !== undefined && !isFontWeightRange(f.weightRange)) continue;
    if (f.style !== "normal" && f.style !== "italic") continue;
    if (!Object.hasOwn(CSS_FORMAT, f.format)) continue;
    if (typeof f.data !== "string" || !BASE64.test(f.data)) continue;
    rules.push(
      `@font-face{font-family:"${f.family}";font-style:${f.style};font-weight:${fontWeightDescriptor(f)};font-display:swap;` +
        `src:url(data:${MIME[f.format]};base64,${f.data}) format("${CSS_FORMAT[f.format]}");}`,
    );
  }
  return rules.join("\n");
}

export function documentFamilies(doc: Pick<JavDocument, "fonts">): string[] {
  const out: string[] = [];
  for (const f of Object.values(doc.fonts ?? {})) if (plainFamily(f.family) && !out.some((x) => sameFamily(x, f.family))) out.push(f.family);
  return out;
}

/**
 * ¿Algún texto (o override de instancia) pide una familia que no es Inter ni propia del documento?
 * Las `$variables` cuentan como sí (resolverlas exige el catálogo de todos modos). Barato y sin el
 * catálogo: decide si `services/fonts.ts` tiene que importarlo.
 */
const rootNeeds = new WeakMap<JavNode, { key: string; value: boolean }>();
export function needsGoogleCatalog(doc: JavDocument): boolean {
  const own = documentFamilies(doc);
  const other = (family: unknown) =>
    typeof family === "string" && family !== "" && !sameFamily(family, DEFAULT_FONT) && !own.some((f) => sameFamily(f, family));
  const visit = (node: JavNode): boolean => {
    if (other(node.fontFamily)) return true;
    if (node.overrides) for (const o of Object.values(node.overrides)) if (o && other(o.fontFamily)) return true;
    return node.children?.some(visit) ?? false;
  };
  // Se pregunta en cada snapshot mientras el catálogo no está cargado: una raíz intacta (mismo objeto) con las mismas
  // fuentes propias no se vuelve a recorrer (docs/perf/HISTORY.md).
  const key = own.join("\n");
  return doc.pages.some((p) => p.children.some((root) => {
    const known = rootNeeds.get(root);
    if (known?.key === key) return known.value;
    const value = visit(root);
    rootNeeds.set(root, { key, value });
    return value;
  }));
}
/**
 * Slugs de Google que hay que cargar: familias usadas (`used`, de `usedFonts(doc)`) que son de Google,
 * sin Inter (va empaquetada) ni las que tapa una fuente propia del documento. `isGoogle` devuelve el
 * slug del catálogo o `undefined`. Sin repetidos y en orden estable.
 */
export function googleSlugsToLoad(
  doc: Pick<JavDocument, "fonts">,
  isGoogle: (family: string) => string | undefined,
  used: ReadonlyMap<string, unknown> | Iterable<string>,
): string[] {
  const own = documentFamilies(doc);
  const families = used instanceof Map ? [...used.keys()] : [...(used as Iterable<string>)];
  const out = new Set<string>();
  for (const family of families) {
    if (!plainFamily(family) || sameFamily(family, DEFAULT_FONT) || own.some((f) => sameFamily(f, family))) continue;
    const slug = isGoogle(family);
    if (slug && /^[a-z0-9-]{1,64}$/.test(slug)) out.add(slug);
  }
  return [...out].sort();
}

/** `unicode-range` con los caracteres de un texto (la vista previa del selector solo trae esos glifos). */
export function unicodeRangeOf(text: string): string {
  const cps = [...new Set([...text].map((c) => c.codePointAt(0)!))].sort((a, b) => a - b);
  return cps.map((cp) => `U+${cp.toString(16).toUpperCase()}`).join(", ");
}

/**
 * Hoja de vista previa (solo los glifos del nombre de la familia) acotada a esos caracteres: así nunca
 * tapa a la hoja completa de la misma familia ni deja huecos en un texto del canvas.
 */
export function scopePreviewCss(css: string, family: string): string {
  const range = unicodeRangeOf(family);
  if (!range) return css;
  return css.replace(/@font-face\s*\{([^}]*)\}/g, (_m, body: string) => `@font-face {${body.replace(/\s*$/, "")}\n  unicode-range: ${range};\n}`);
}

/** Primera `font-family` de una hoja `@font-face` (la que reconstruye el servidor). */
export function familyOfCss(css: string): string | undefined {
  const m = /font-family:\s*"([A-Za-z0-9 ._-]{1,64})"/.exec(css);
  return m?.[1];
}
