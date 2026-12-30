import { resolveResponsiveTree, responsiveRoot, RESPONSIVE_WIDTHS } from "../model/responsive.ts";
import { segmentCss, textSegments } from "../model/textRuns.ts";
import { walk } from "../model/tree.ts";
// Fuentes de la exportación (HTML y React): qué familias, pesos y estilos pintan los textos exportados,
// la URL css2 de Google para las del catálogo y los `@font-face` en `data:` de las propias del documento.
import { FONT_MIME, fontWeightDescriptor, isFontWeightRange } from "../model/fontInfo.ts";
import { isSafeFont } from "../model/safe.ts";
import type { DocumentFont, FontFormat, JavDocument, JavNode, ThemeModes } from "../model/types.ts";
import { css2Url, googleFont, type Css2Entry } from "../render/googleFonts.ts";
import { expandInstance, resolveNumber } from "../render/resolve.ts";
import { DEFAULT_FONT, safeFont } from "../render/style.ts";
import { applyTheme, defaultModes } from "../render/theme.ts";

export interface StyleUsage {
  normal: Set<number>;
  italic: Set<number>;
}

const sameFamily = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * Familias que pintan los textos de esos subárboles (instancias expandidas, `$variables` con los modos de
 * cada nodo), con los pesos usados por estilo. La clave es la primera grafía encontrada de la familia.
 */
export function fontUsage(doc: JavDocument, roots: { node: JavNode; modes: ThemeModes }[]): Map<string, StyleUsage> {
  const out = new Map<string, StyleUsage>();
  const visit = (node: JavNode, inherited: ThemeModes, depth: number) => {
    const modes = applyTheme(doc, inherited, node.theme);
    if (node.type === "instance") {
      const expanded = depth < 16 ? expandInstance(doc, node) : null;
      if (expanded) visit(expanded, inherited, depth + 1);
      return;
    }
    if (node.chart) visit({ id: node.id, type: "text", visible: node.visible, fontFamily: "Inter", fontWeight: 400 }, inherited, depth);
    if (node.pathText) visit({ ...node, type: "text", pathText: undefined, fontFamily: node.pathText.font }, inherited, depth);
    if ((node.type === "text" || node.type === "table") && node.visible !== false) {
      const family = safeFont(doc, node.fontFamily, modes);
      const weight = Math.round(resolveNumber(doc, node.fontWeight, 400, modes));
      const key = [...out.keys()].find((k) => sameFamily(k, family)) ?? family;
      const entry = out.get(key) ?? { normal: new Set<number>(), italic: new Set<number>() };
      if (Number.isFinite(weight) && weight >= 1 && weight <= 1000) (node.fontStyle === "italic" ? entry.italic : entry.normal).add(weight);
      if (node.table?.header) entry.normal.add(600);
      // U9: cada tramo pide su propia cara; lo que no marca lo hereda del nodo.
      for (const seg of node.type === "text" && !node.pathText ? textSegments(node.text ?? "", node.textRuns) : []) {
        const css = segmentCss(seg);
        const segWeight = css.fontWeight ?? weight;
        const italic = (css.fontStyle ?? node.fontStyle) === "italic";
        if (Number.isFinite(segWeight) && segWeight >= 1 && segWeight <= 1000) (italic ? entry.italic : entry.normal).add(segWeight);
      }
      out.set(key, entry);
    }
    node.children?.forEach((c) => visit(c, modes, depth));
  };
  for (const r of roots) {
    const web=responsiveRoot(doc,r.node.id);
    if(!web){visit(r.node,r.modes,0);continue;}
    for(const width of Object.values(RESPONSIVE_WIDTHS)){
      const projected=resolveResponsiveTree(doc,web,width);let selected:JavNode|undefined;
      walk([projected],node=>{if(node.id===r.node.id)selected=node;});if(selected)visit(selected,r.modes,0);
    }
  }
  return out;
}

/** Uso de todo el documento (todas las páginas, modos predeterminados en la raíz). */
export function documentFontUsage(doc: JavDocument): Map<string, StyleUsage> {
  const base = defaultModes(doc);
  return fontUsage(doc, doc.pages.flatMap((p) => p.children.map((node) => ({ node, modes: base }))));
}

/** Fuentes propias válidas (el documento ya se valida al cargar; aquí, por si acaso: van dentro de CSS). */
function safeFaces(doc: JavDocument): DocumentFont[] {
  return Object.values(doc.fonts ?? {}).filter(
    (f) =>
      typeof f.family === "string" &&
      isSafeFont(f.family) &&
      !f.family.startsWith("$") &&
      Number.isInteger(f.weight) &&
      f.weight >= 1 &&
      f.weight <= 1000 &&
      (f.weightRange === undefined || isFontWeightRange(f.weightRange)) &&
      (f.style === "normal" || f.style === "italic") &&
      Object.hasOwn(FONT_MIME, f.format) &&
      typeof f.data === "string" &&
      /^[A-Za-z0-9+/]+={0,2}$/.test(f.data),
  );
}

/** Familia que el documento tapa con archivos propios. */
export const isDocumentFamily = (doc: JavDocument, family: string) => safeFaces(doc).some((f) => sameFamily(f.family, family));

const CSS_FORMAT: Record<FontFormat, string> = { ttf: "truetype", otf: "opentype", woff: "woff", woff2: "woff2" };

/**
 * Un `@font-face` en `data:` por archivo propio de las familias pedidas (todas si `families` falta).
 * La familia va entre comillas solo tras pasar `isSafeFont`; el base64 solo tiene `[A-Za-z0-9+/=]`.
 */
export function fontFaceCss(doc: JavDocument, families?: Iterable<string>): string[] {
  const wanted = families ? [...families] : null;
  return safeFaces(doc)
    .filter((f) => !wanted || wanted.some((w) => sameFamily(w, f.family)))
    .map(
      (f) =>
        `@font-face { font-family: "${f.family}"; src: url(data:${FONT_MIME[f.format]};base64,${f.data}) format("${CSS_FORMAT[f.format]}"); font-weight: ${fontWeightDescriptor(f)}; font-style: ${f.style}; font-display: swap; }`,
    );
}

/**
 * Entradas css2 de las familias de Google usadas (las propias del documento tapan a las de Google).
 * Solo cursiva → `ital,wght@1,…`; los dos estilos → la unión de pesos en ambos.
 */
export function googleEntries(doc: JavDocument, usage: Map<string, StyleUsage>, opts: { skipDefault?: boolean } = {}): Css2Entry[] {
  const entries: Css2Entry[] = [];
  for (const [family, use] of usage) {
    if (opts.skipDefault && sameFamily(family, DEFAULT_FONT)) continue;
    if (isDocumentFamily(doc, family)) continue;
    const font = googleFont(family);
    if (!font) continue;
    const hasNormal = use.normal.size > 0;
    const hasItalic = use.italic.size > 0 && font.italic;
    const weights = [...new Set([...use.normal, ...use.italic])].sort((a, b) => a - b);
    if (!weights.length) continue;
    entries.push({ font, weights, italic: hasItalic, normal: hasNormal || !hasItalic });
  }
  return entries.sort((a, b) => a.font.family.localeCompare(b.font.family));
}

/** URL css2 de Google o `null` si no hay ninguna familia de Google. */
export function googleHref(entries: Css2Entry[]): string | null {
  return entries.length ? css2Url(entries) : null;
}
