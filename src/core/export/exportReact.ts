import { remapRuns, textSegments, type TextRun } from "../model/textRuns.ts";
import { emittedFontFamilies, mapThemeImage, withSrcLayer } from "../render/srcMapper.ts";
import { tableMarkup } from "./table.ts";
import { pathTextHtml, PATH_TEXT_COMPONENT } from "./pathText.ts";
import { projectChart, chartSvg } from "../render/chart.ts";
import { projectTable } from "../render/table.ts";
import { prepareResponsiveExport, responsiveClass } from "./responsive.ts";
import { responsiveRoot } from "../model/responsive.ts";
import { blendOf, isInset, legacyEdges, px, simpleFill } from "../render/cssPrimitives.ts";
import { createSwapCycleCheck } from "../model/componentProps.ts";
import { expandInstance, MISSING_COLOR, resolveColor, resolveNumber, resolveVariable, resolveValue } from "../render/resolve.ts";
import { commentSafe, cssSafe, isSafeFont, isSafeHref, isSafeThemeId } from "../model/safe.ts";
import { ownRecord } from "../model/componentVariants.ts";
import { aliasTarget, isDarkMode } from "../model/themes.ts";
import { applyTheme, defaultModes, modesAt } from "../render/theme.ts";
import { iconComponent } from "../render/icons.ts";
import { cssText, DEFAULT_FONT, defaultSize, insetClipCss, parentLayoutOf, safeFont, safeSrc, SIDE_OFFSET, strokeShadows, textClampStyle } from "../render/style.ts";
import { blurPx, boxEdgeCss, boxShadows, fillCss, gradientCss, imagePositionCss, outlineCss, type ColorFormat } from "../render/paint.ts";
import { isCssGradient, paintsOf, strokesOf } from "../model/paints.ts";
import { fontSlug } from "../render/googleFonts.ts";
import { codeRoots, DEFAULT_PAGE_BACKGROUND, escapeHtml, EXTERNAL_LINK_ATTRS, externalizeImages, fontHead, htmlComment, htmlDocument, isExternalHref, layerAttr, linkOf, OMITTED_LINK_NOTE, usesBlend } from "./exportHtml.ts";
import { hasExplicitSemantics, staticSemantics, type ExportSemantics } from "./semantics.ts";
import { canonicalIcon, FALLBACK_ICON } from "../render/icons.ts";
import { assertIconGlyphs, iconAttribution, iconGlyphOf, iconUse, inlineIconSvg, type IconUse } from "./exportHtml.ts";
import { ICON_PATH_PATTERN, ICON_SET_INFO, iconCatalogIfLoaded, iconSetOf, type IconGlyph, type IconResolver } from "../render/iconSets.ts";
import { documentFontUsage, fontFaceCss, googleEntries, googleHref } from "./fonts.ts";
import { locate, walk } from "../model/tree.ts";
import { effectiveParentLayout, sizeLimits } from "../model/layout.ts";
import { overflowOf } from "../model/overflow.ts";
import { fmt as fmtNumber, PATH_D_SAFE } from "../model/path.ts";
import { isVector } from "../model/vector.ts";
import { vectorRender, vectorShadowFilter, type VectorRender } from "../render/vector.ts";
import { isMaskChild, maskGroupCss } from "../render/mask.ts";
import { cropImgBox, isValidCrop } from "../model/crop.ts";
import { slotContent, slotHostId } from "../model/slots.ts";
import { pathToSlot, slotSite } from "./reactSlots.ts";
import { propAttrs, swapMetadata, unsafeSwaps, propModel, propParams, reactTypeImport, swapAlias, swapDefault, variantCondition, type PropModel } from "./reactProps.ts";
import { pascal, reactBindings, reactCallable } from "./reactContract.ts";
import { codeConnectOf, type CodeConnectDef } from "../model/codeConnect.ts";
import { connectedImport, connectedSource } from "./reactCodeConnect.ts";
import type { CodeOptions, CodeTarget, LayerAttrs } from "./code.ts";
import type {
  GradientPaint,
  ImageCrop,
  JavDocument,
  JavNode,
  NodeProps,
  NumValue,
  Overflow,
  PaintProps,
  ParentLayout,
  Size,
  Stroke,
  ThemeAxis,
  ThemeMode,
  ThemeModes,
  Variable,
  VariableValue,
} from "../model/types.ts";

/**
 * Exporta un nodo como componente React + Tailwind v4. Los componentes Jav usados
 * se convierten en funciones con props para sus textos; los tokens van a `@theme`.
 */
export interface ReactExport {
  name: string;
  tsx: string;
  css: string;
  warnings: string[];
  /** Nombre sugerido para el tema; es el mismo para todo el documento, así exportar varias pantallas no lo pisa. */
  themeFile: string;
  /**
   * Fuentes del documento. `googleHref`: hoja css2 de las familias de Google usadas (sin Inter), para un
   * `<link rel="stylesheet">` en index.html (un `@import` tras `tailwindcss` se descartaría); `null` si no hay.
   */
  fonts: { googleHref: string | null };
}

type Context = ParentLayout | "standalone";

const slug = (name: string) => name.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();

type TokenKind = "color" | "radius" | "spacing" | "fontSize" | "fontWeight" | "lineHeight" | "letterSpacing" | "raw";

/**
 * Namespace del tema de Tailwind v4 para cada tipo de token (`--text-*` da `text-*`, `--font-weight-*` da `font-*`,
 * `--leading-*` da `leading-*`, `--tracking-*` da `tracking-*`).
 */
const NAMESPACE: Record<Exclude<TokenKind, "raw">, string> = {
  color: "color",
  radius: "radius",
  spacing: "spacing",
  fontSize: "text",
  fontWeight: "font-weight",
  lineHeight: "leading",
  letterSpacing: "tracking",
};

const FONT_SIZE_NAME = /(^|-)(text|font)-size(-|$)/;
const FONT_WEIGHT_NAME = /(^|-)(text|font)-weight(-|$)/;
// Exigen prefijo tipográfico (`text.leading.*`, `font.tracking.*`) o el nombre CSS completo (`line-height`):
// "leading" a secas es palabra común (`pad.leading`, `icon.leading.gap`) y no debe salir sin unidad.
const LINE_HEIGHT_NAME = /(^|-)((text|font)-leading|line-height)(-|$)/;
const LETTER_SPACING_NAME = /(^|-)((text|font)-tracking|letter-spacing)(-|$)/;

function tokenKind(doc: JavDocument, name: string): TokenKind {
  const v = Object.hasOwn(doc.variables, name) ? doc.variables[name] : undefined;
  if (!v) return "raw";
  if (v.type === "color") return "color";
  if (v.type !== "number") return "raw";
  // Los tipográficos van antes que `size → spacing`: `jav.text.size.h2` es un tamaño de letra, no un espacio.
  const s = slug(name);
  if (FONT_SIZE_NAME.test(s)) return "fontSize";
  if (FONT_WEIGHT_NAME.test(s)) return "fontWeight";
  if (LINE_HEIGHT_NAME.test(s)) return "lineHeight";
  if (LETTER_SPACING_NAME.test(s)) return "letterSpacing";
  if (/radius|round/i.test(name)) return "radius";
  if (/space|spacing|gap|pad|size/i.test(name)) return "spacing";
  return "raw";
}

/**
 * Nombre de partida de una utilidad dentro de su namespace: `jav.radius.md` → `jav-md` (rounded-jav-md),
 * `jav.text.size.h2` → `jav-h2` (text-jav-h2), `text.weight.semibold` → `semibold` (font-semibold),
 * `jav.text.leading.tight` → `jav-tight` (leading-jav-tight), `text.tracking.h2` → `h2` (tracking-h2).
 */
function baseSlug(name: string, kind: TokenKind): string {
  const s = slug(name);
  const strip = (re: RegExp) => s.replace(re, "-").replace(/^-|-$/g, "") || s;
  if (kind === "radius") return strip(/-?(radius|round)-?/);
  if (kind === "spacing") return strip(/-?(spacing|space)-?/);
  if (kind === "fontSize") return strip(/-?(text|font)-size-?/);
  if (kind === "fontWeight") return strip(/-?(text|font)-weight-?/);
  if (kind === "lineHeight") return strip(/-?((text|font)-leading|line-height)-?/);
  if (kind === "letterSpacing") return strip(/-?((text|font)-tracking|letter-spacing)-?/);
  return s;
}

const propName = (utility: string, kind: TokenKind) => (kind === "raw" ? `--${utility}` : `--${NAMESPACE[kind]}-${utility}`);

const tokenSlugCache = new WeakMap<JavDocument, Map<string, string>>();

/**
 * Nombre de utilidad de cada variable del documento, con una custom property distinta para cada una: `color.brand`
 * y `color-brand` parten del mismo nombre. Lo conserva la primera por orden de código (no el de inserción ni el del
 * idioma) y las demás llevan `-v2`, `-v3`… saltando los nombres de partida de otras variables, que no cambian.
 * El sufijo no es un número suelto porque Tailwind lo leería como escala: `gap-x-2` también es `column-gap`.
 */
function tokenSlugs(doc: JavDocument): Map<string, string> {
  const cached = tokenSlugCache.get(doc);
  if (cached) return cached;
  const tokens = Object.keys(doc.variables).sort().map((name) => {
    const kind = tokenKind(doc, name);
    const base = baseSlug(name, kind);
    return { name, kind, base, prop: propName(base, kind) };
  });
  const reserved = new Set(tokens.map((t) => t.prop));
  const used = new Set<string>();
  const out = new Map<string, string>();
  for (const { name, kind, base, prop } of tokens) {
    let utility = base;
    if (used.has(prop)) {
      for (let i = 2; reserved.has(propName(utility, kind)); i++) utility = `${base}-v${i}`;
      reserved.add(propName(utility, kind));
    }
    used.add(prop);
    out.set(name, utility);
  }
  tokenSlugCache.set(doc, out);
  return out;
}

/** Nombre de utilidad de una variable, único en el documento (`bg-<nombre>`, `rounded-<nombre>`…). */
const tokenSlug = (doc: JavDocument, name: string, kind: TokenKind): string => tokenSlugs(doc).get(name) ?? baseSlug(name, kind);

/** Nombre de la custom property de un token (`--color-jav-ink`, `--jav-x` si es raw). */
const tokenProp = (doc: JavDocument, name: string, kind: TokenKind) => propName(tokenSlug(doc, name, kind), kind);

/** `var(--…)` de cualquier token, con el nombre que tiene en el tema (o en :root si es raw). */
const tokenVar = (doc: JavDocument, name: string, kind: TokenKind) => `var(${tokenProp(doc, name, kind)})`;

/** Keep document tokens live in responsive Tailwind rules, including ancestor theme changes. */
function responsiveTailwind(doc: JavDocument, targets?: string[]): ReturnType<typeof prepareResponsiveExport> {
  return prepareResponsiveExport(doc, targets, (node, css) => {
    const token = (value: unknown, numeric: boolean, noUnit = false): string | null => {
      if (typeof value !== "string" || !value.startsWith("$")) return null;
      const name = value.slice(1), variable = doc.variables[name];
      if (!variable || (numeric ? variable.type !== "number" : variable.type !== "color")) return null;
      const kind = tokenKind(doc, name);
      if (numeric && noUnit !== (kind === "fontWeight" || kind === "lineHeight")) return null;
      return tokenVar(doc, name, kind);
    };
    const mappings = [["gap", "gap"], ["fontSize", "fontSize"], ["fontWeight", "fontWeight"], ["lineHeight", "lineHeight"], ["letterSpacing", "letterSpacing"]] as const;
    for (const [property, field] of mappings) {
      const value = token(node[property], true, property === "fontWeight" || property === "lineHeight");
      if (value && css[field] !== undefined) css[field] = value;
    }
    for (const [property, field] of [["padding", "padding"], ["radius", "borderRadius"]] as const) {
      const value = node[property];
      if (value === undefined || css[field] === undefined) continue;
      const parts = Array.isArray(value) ? value : [value];
      if (parts.some(v => token(v, true))) css[field] = parts.map(v => token(v, true) ?? `${resolveNumber(doc,v)}px`).join(" ");
    }
    if (node.fontFamily?.startsWith("$") && doc.variables[node.fontFamily.slice(1)]?.type === "string" && css.fontFamily !== undefined) css.fontFamily = `${tokenVar(doc, node.fontFamily.slice(1), "raw")}, "Inter Variable", system-ui, sans-serif`;
    const color = token(node.color ?? node.fill, false);
    if (color && css.color !== undefined) css.color = color;
    const fill = token(node.fill, false);
    if (fill && css.background !== undefined) css.background = fill;
    return css;
  });
}

/** Pesos e interlineados son números sin unidad (600, 1.5); el resto de números son píxeles. */
const unitless = (kind: TokenKind) => kind === "fontWeight" || kind === "lineHeight";

/** Literal CSS de un valor ya resuelto (sin alias). */
function literalCss(v: Variable, kind: TokenKind, value: VariableValue | undefined): string {
  if (v.type === "color") return cssSafe(typeof value === "string" ? value : MISSING_COLOR) || MISSING_COLOR;
  if (v.type === "number") {
    const n = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
    const safe = Number.isFinite(n) ? n : 0;
    return unitless(kind) ? `${safe}` : `${safe}px`;
  }
  const text = String(value ?? "");
  return kind === "raw" ? JSON.stringify(text) : cssSafe(text);
}

/**
 * Valor CSS de la variable `name` cuando vale `raw` con los modos `modes`. Un alias sano se emite como
 * `var(--destino)` (así sigue al tema del subárbol); uno roto, con ciclo, de otro tipo o con unidades
 * distintas se emite resuelto (o como falta), nunca como una referencia que el navegador no resolvería.
 */
function cssValue(doc: JavDocument, name: string, v: Variable, raw: VariableValue, modes: ThemeModes): string {
  const kind = tokenKind(doc, name);
  const target = aliasTarget(raw);
  // Paquete React (U1): el colector decide qué texto de variable emite el tema (sin colector, el mismo valor).
  if (target === null) return literalCss(v, kind, v.type === "string" && typeof raw === "string" ? mapThemeImage(name, raw) : raw);
  const dest = Object.hasOwn(doc.variables, target) ? doc.variables[target] : undefined;
  const resolved = resolveVariable(doc, target, modes);
  if (!dest || dest.type !== v.type || resolved.problem) return literalCss(v, kind, undefined);
  const destKind = tokenKind(doc, target);
  if (v.type === "number" && unitless(kind) !== unitless(destKind)) return literalCss(v, kind, resolved.value);
  return `var(${tokenProp(doc, target, destKind)})`;
}

/** Valor crudo de una variable en el modo `mode` del eje `axis` (sin valor propio, hereda `value`). */
function rawIn(v: Variable, axis: string, mode: string): VariableValue {
  return v.axis === axis && v.values && Object.hasOwn(v.values, mode) ? v.values[mode] : v.value;
}

/** Eje y modo oscuro detectados: el primer eje con un modo (que no sea el predeterminado) oscuro. */
function darkModeOf(axes: ThemeAxis[]): { axis: ThemeAxis; mode: ThemeMode } | null {
  for (const axis of axes) {
    const mode = axis.modes.slice(1).find(isDarkMode);
    if (mode) return { axis, mode };
  }
  return null;
}

/** Ejes con ids seguros para selectores y atributos (el documento ya los valida; aquí, por si acaso). */
const safeAxes = (doc: JavDocument): ThemeAxis[] =>
  (doc.themes ?? []).filter((a) => isSafeThemeId(a.id) && a.modes.length > 0 && a.modes.every((m) => isSafeThemeId(m.id)));

/**
 * Declaraciones del bloque del modo `mode` del eje `axis`: las variables del eje con valor propio en ese
 * modo (en el predeterminado, las que tienen algún valor por modo) y todos los alias cuya cadena pasa
 * por ellas, redeclarados: una custom property con `var()` se calcula donde se declara, así que sin
 * redeclararla un alias de `:root` no vería el cambio del subárbol.
 */
function modeBlock(doc: JavDocument, axis: ThemeAxis, mode: string): string[] {
  const modes: ThemeModes = { ...defaultModes(doc), [axis.id]: mode };
  return [...modeDeclarations(doc, axis, mode)]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, raw]) => `  ${tokenProp(doc, name, tokenKind(doc, name))}: ${cssValue(doc, name, doc.variables[name], raw, modes)};`);
}

/** Variables (y alias encadenados) que el bloque del modo `mode` del eje `axis` redeclara, con su valor crudo. */
function modeDeclarations(doc: JavDocument, axis: ThemeAxis, mode: string): Map<string, VariableValue> {
  const isDefault = axis.modes[0].id === mode;
  const declared = new Map<string, VariableValue>();
  for (const [name, v] of Object.entries(doc.variables)) {
    if (v.axis !== axis.id || !v.values) continue;
    if (isDefault ? Object.keys(v.values).length > 0 : Object.hasOwn(v.values, mode)) declared.set(name, rawIn(v, axis.id, mode));
  }
  if (declared.size === 0) return declared;
  // Cierre de alias: hasta que no entre ninguna nueva (como mucho una pasada por variable).
  for (let grew = true; grew; ) {
    grew = false;
    for (const [name, v] of Object.entries(doc.variables)) {
      if (declared.has(name)) continue;
      const raw = rawIn(v, axis.id, mode);
      const target = aliasTarget(raw);
      if (target !== null && declared.has(target)) {
        declared.set(name, raw);
        grew = true;
      }
    }
  }
  return declared;
}

/**
 * Alias de otro eje que el bloque de `axis`/`mode` redeclara con el valor del modo predeterminado de su
 * propio eje (Arc: `arc.accent`, en «modo», apunta a `arc.claro.accent`, que cambia con «acento»). Si ese
 * otro eje está en otro modo en el mismo elemento o en un antecesor, el bloque de un solo eje ganaría con el
 * valor equivocado: estas reglas, con dos atributos (más específicas), lo redeclaran con el valor correcto.
 */
function crossAxisRules(doc: JavDocument, axes: ThemeAxis[], axis: ThemeAxis, mode: string, dark: { axis: ThemeAxis; mode: ThemeMode } | null): string {
  const declared = modeDeclarations(doc, axis, mode);
  let css = "";
  for (const other of axes) {
    if (other === axis) continue;
    const names = [...declared.keys()].filter((name) => doc.variables[name].axis === other.id).sort();
    if (!names.length) continue;
    for (const m of other.modes.slice(1)) {
      const modes: ThemeModes = { ...defaultModes(doc), [axis.id]: mode, [other.id]: m.id };
      const lines = names.map((name) => `  ${tokenProp(doc, name, tokenKind(doc, name))}: ${cssValue(doc, name, doc.variables[name], rawIn(doc.variables[name], other.id, m.id), modes)};`);
      const here = attrSelector(axis.id, mode);
      const owners = [attrSelector(other.id, m.id), ...(dark && dark.axis === other && dark.mode === m ? [".dark"] : [])];
      const selectors = owners.flatMap((o) => [`${o}${here}`, `${o} ${here}`]);
      css += `\n${selectors.join(", ")} {\n${lines.join("\n")}\n}\n`;
      if (dark && dark.axis === other && dark.mode === m) {
        const auto = attrSelector(other.id, "auto");
        css += `\n@media (prefers-color-scheme: dark) {\n  ${auto}${here}, ${auto} ${here} {\n${lines.map((l) => `  ${l}`).join("\n")}\n  }\n}\n`;
      }
    }
  }
  return css;
}

const attrSelector = (axis: string, mode: string) => `[data-theme-${axis}="${mode}"]`;

/** Slugs que ya son utilidades `font-*` de Tailwind (familias y pesos por defecto). */
const RESERVED_FONT_SLUGS = new Set(["sans", "serif", "mono", "thin", "extralight", "light", "normal", "medium", "semibold", "bold", "extrabold", "black"]);

const fontTokenCache = new WeakMap<JavDocument, Map<string, { family: string; slug: string }>>();

/**
 * Token `--font-<slug>` de cada familia del documento (usada por algún texto o subida como propia), salvo
 * Inter (la de por defecto). Clave: familia en minúsculas. Un slug que choque con una utilidad `font-*`
 * existente, con un peso del tema o con otra variable gana el sufijo `-font`; dos familias con el mismo
 * slug, `-2`, `-3`…
 */
export function fontTokens(doc: JavDocument): Map<string, { family: string; slug: string }> {
  const cached = fontTokenCache.get(doc);
  if (cached) return cached;
  const families = new Map<string, string>();
  for (const family of documentFontUsage(doc).keys()) families.set(family.toLowerCase(), family);
  for (const f of Object.values(doc.fonts ?? {})) {
    if (typeof f.family === "string" && isSafeFont(f.family) && !f.family.startsWith("$") && !families.has(f.family.toLowerCase())) {
      families.set(f.family.toLowerCase(), f.family);
    }
  }
  families.delete(DEFAULT_FONT.toLowerCase());
  // Custom properties que ya emite el tema (`--font-weight-semibold`, `--font-x` de una variable raw…).
  const taken = new Set(Object.keys(doc.variables).map((name) => tokenProp(doc, name, tokenKind(doc, name))));
  const out = new Map<string, { family: string; slug: string }>();
  for (const [key, family] of [...families].sort(([a], [b]) => a.localeCompare(b))) {
    const base = fontSlug(family) || "font";
    const clash = (s: string) => RESERVED_FONT_SLUGS.has(s) || /^\d/.test(s) || taken.has(`--font-${s}`) || taken.has(`--font-weight-${s}`);
    let slug = clash(base) ? `${base}-font` : base;
    for (let i = 2; taken.has(`--font-${slug}`); i++) slug = `${base}${clash(base) ? "-font" : ""}-${i}`;
    taken.add(`--font-${slug}`);
    out.set(key, { family, slug });
  }
  fontTokenCache.set(doc, out);
  return out;
}

/** Hoja css2 de las familias de Google que usa el documento (sin Inter); `null` si no hay. */
export function documentGoogleHref(doc: JavDocument): string | null {
  return googleHref(googleEntries(doc, documentFontUsage(doc), { skipDefault: true }));
}

export function themeCss(doc: JavDocument): string {
  const theme: string[] = [];
  const root: string[] = [];
  const defaults = defaultModes(doc);
  for (const [name, v] of Object.entries(doc.variables).sort(([a], [b]) => a.localeCompare(b))) {
    const kind = tokenKind(doc, name);
    const line = `  ${tokenProp(doc, name, kind)}: ${cssValue(doc, name, v, v.value, defaults)};`;
    (kind === "raw" ? root : theme).push(line);
  }
  for (const { family, slug: fontToken } of [...fontTokens(doc).values()].sort((a, b) => a.slug.localeCompare(b.slug))) {
    theme.push(`  --font-${fontToken}: "${family}", ui-sans-serif, system-ui, sans-serif;`);
  }
  const axes = safeAxes(doc);
  const dark = darkModeOf(axes);
  let header = `/* Tokens de ${commentSafe(doc.name)} · generado por Jav Design`;
  const example = axes.find((a) => a.modes.length > 1);
  if (example) {
    const list = axes.map((a) => `${commentSafe(a.name)} (${a.modes.map((m) => commentSafe(m.name)).join(", ")})`).join(", ");
    const sample = dark ?? { axis: example, mode: example.modes[1] };
    header += `. Temas: ${list}. Aplica un tema con data-theme-${sample.axis.id}="${sample.mode.id}"`;
    header += dark ? ` o la clase .dark; "auto" sigue al sistema.` : ".";
  }
  const google = documentGoogleHref(doc);
  if (google) header += `${header.endsWith(".") ? "" : "."} Fuentes de Google: añade <link rel="stylesheet" href="${google}"> en index.html`;
  // Fuentes propias en `data:` (un @font-face vale en cualquier posición de la hoja).
  // Paquete React (U1): solo las caras de las familias emitidas; sin colector, todas (el .tsx suelto no cambia).
  const faces = fontFaceCss(doc, emittedFontFamilies());
  let css = `${header} */\n${faces.length ? `${faces.join("\n")}\n` : ""}@theme {\n${theme.join("\n")}\n}\n`;
  if (root.length) css += `\n:root {\n${root.join("\n")}\n}\n`;

  for (const axis of axes) {
    if (axis.modes.length < 2) continue;
    for (const mode of axis.modes) {
      const lines = modeBlock(doc, axis, mode.id);
      if (!lines.length) continue;
      const selectors = [attrSelector(axis.id, mode.id)];
      // "auto" vale el predeterminado salvo que el sistema pida oscuro (bloque @media de abajo).
      if (dark && dark.axis === axis && mode === axis.modes[0]) selectors.push(attrSelector(axis.id, "auto"));
      if (dark && dark.mode === mode) selectors.push(".dark");
      css += `\n${selectors.join(", ")} {\n${lines.join("\n")}\n}\n`;
      css += crossAxisRules(doc, axes, axis, mode.id, dark);
    }
  }
  if (dark) {
    const lines = modeBlock(doc, dark.axis, dark.mode.id);
    if (lines.length) {
      const nested = lines.map((l) => `  ${l}`).join("\n");
      css += `\n@media (prefers-color-scheme: dark) {\n  ${attrSelector(dark.axis.id, "auto")} {\n${nested}\n  }\n}\n`;
    }
  }
  return css;
}

// ── Utilidades de clases ───────────────────────────────────────────────

/** Valor arbitrario de Tailwind (`bg-[…]`): sin caracteres que escapen del className ni del template literal. */
const arb = (v: string) => cssSafe(v).trim().replace(/,\s+/g, ",").replace(/\s+/g, "_");

/** Forma ancha de las props de pintura (`NodeProps` aún las declara con su tipo heredado). */
const paintProps = (node: JavNode) => node as unknown as PaintProps;

/**
 * Rotación y volteo como clases de Tailwind v4 (spec 013 · D4). `rotate-*` escribe la propiedad `rotate` y
 * `-scale-*` la propiedad `scale`; el navegador las compone como `rotate · scale`, igual que el
 * `transform: rotate(R) scale(sx, sy)` del HTML. Mismos casos neutros que `transformCss`.
 */
function transformClasses(node: Pick<NodeProps, "rotation" | "flipX" | "flipY">): string[] {
  const c: string[] = [];
  const raw = typeof node.rotation === "number" && Number.isFinite(node.rotation) ? node.rotation : 0;
  const r = Math.round(raw * 10000) / 10000 || 0;
  if (r % 360 !== 0) {
    const abs = Math.abs(r);
    const value = Number.isInteger(abs) ? String(abs) : `[${arb(`${abs}deg`)}]`;
    c.push(`${r < 0 ? "-" : ""}rotate-${value}`);
  }
  if (node.flipX && node.flipY) c.push("-scale-100");
  else if (node.flipX) c.push("-scale-x-100");
  else if (node.flipY) c.push("-scale-y-100");
  return c;
}



/** Estilo en línea del TSX: `style={{…}}` con `JSON.stringify` (los valores son datos; nunca van a una clase). */
export type InlineStyle = Record<string, string | number>;
const styleAttr = (style: InlineStyle | null) => (style && Object.keys(style).length ? ` style={${JSON.stringify(style)}}` : "");

/** Rellenos de un nodo en el TSX: clases, estilo en línea y capas `div` (modo capas, de abajo arriba). */
interface FillParts {
  classes: string[];
  style: InlineStyle | null;
  layers: InlineStyle[] | null;
}

const NO_FILL: FillParts = { classes: [], style: null, layers: null };

/** Clases fijas de una capa de relleno: debajo de los hijos (la raíz del nodo lleva `isolate`) y sin puntero. */
const LAYER_CLASSES = "pointer-events-none absolute inset-0 -z-10 rounded-[inherit]";

class Builder {
  icons = new Set<string>();
  /**
   * Modos efectivos del nodo que se está generando. Los tokens van como clases (el tema lo resuelve el
   * CSS); solo los valores que se escriben resueltos (variables de otro tipo, fuentes, imágenes) los usan.
   */
  modes: ThemeModes;
  fonts: Map<string, { family: string; slug: string }>;
  constructor(public doc: JavDocument) {
    this.modes = defaultModes(doc);
    this.fonts = fontTokens(doc);
  }

  varName(v: unknown): string | null {
    return typeof v === "string" && v.startsWith("$") && Object.hasOwn(this.doc.variables, v.slice(1)) ? v.slice(1) : null;
  }

  /** Utilidad de espaciado (p, gap…) con escala de Tailwind o token. */
  space(prefix: string, v: NumValue): string {
    const name = this.varName(v);
    if (name) {
      const kind = tokenKind(this.doc, name);
      return kind === "spacing" ? `${prefix}-${tokenSlug(this.doc, name, kind)}` : `${prefix}-[${tokenVar(this.doc, name, kind)}]`;
    }
    const n = resolveNumber(this.doc, v, 0, this.modes);
    return Number.isInteger(n) && n >= 0 && n <= 384 ? `${prefix}-${n / 4}` : `${prefix}-[${px(n)}]`;
  }

  color(prefix: string, v: string): string {
    const name = this.varName(v);
    if (name) {
      const kind = tokenKind(this.doc, name);
      return kind === "color" ? `${prefix}-${tokenSlug(this.doc, name, kind)}` : `${prefix}-[${tokenVar(this.doc, name, kind)}]`;
    }
    const resolved = resolveColor(this.doc, v, this.modes) ?? MISSING_COLOR;
    return `${prefix}-[${arb(resolved)}]`;
  }

  /** Color dentro de un valor arbitrario (sombras): `var(--color-…)` si es token, literal si no. */
  colorValue(v: string): string {
    const name = this.varName(v);
    if (name) return tokenVar(this.doc, name, tokenKind(this.doc, name));
    return arb(resolveColor(this.doc, v, this.modes) ?? MISSING_COLOR);
  }

  /**
   * Color para CSS en línea y geometría de `paint.ts`: `var(--…)` si es token (sigue al tema del subárbol),
   * literal saneado si no. Una variable que vale un degradado se escribe resuelta: `paint.ts` tiene que verla.
   */
  cssColor: ColorFormat = (v) => {
    const resolved = resolveColor(this.doc, v, this.modes) ?? MISSING_COLOR;
    const name = this.varName(v);
    if (name && !isCssGradient(resolved)) return tokenVar(this.doc, name, tokenKind(this.doc, name));
    return cssSafe(resolved) || MISSING_COLOR;
  };

  /**
   * Rellenos con capas (D3). Un solo color sólido limpio → `bg-…`; un solo degradado sin opacidad ni fusión →
   * `bg-[…]`; cualquier otro caso → `style` (las imágenes nunca van en una clase: `cssSafe` borra `url(`);
   * modo capas → `div` por capa e `isolate`. En una imagen su `src` lo pinta el `<img>` (salvo en modo capas).
   */
  fill(node: JavNode): FillParts {
    const raw = paintProps(node).fill;
    // Los vectores pintan su relleno en un `div` recortado (`vectorFill`), nunca en la caja.
    if (node.type === "text" || node.type === "icon" || node.type === "group" || isVector(node)) return NO_FILL;
    const edge = boxEdgeCss(this.doc, node, this.modes, this.cssColor);
    if (!edge && (raw === undefined || raw === null || typeof raw === "string")) return NO_FILL;
    const layered = fillCss(this.doc, node, this.modes, this.cssColor);
    if (layered.layers) {
      const layers = layered.layers.map((l) => {
        const out: InlineStyle = { background: String(l.background) };
        if (l.opacity !== undefined) out.opacity = l.opacity;
        if (l.mixBlendMode !== undefined) out.mixBlendMode = l.mixBlendMode;
        return out;
      });
      // Las capas van debajo (-z-10) pero encima del `box-shadow` del nodo: lo interior va en una capa arriba.
      const inset = this.edgeShadows(node).filter(isInset);
      if (inset.length) layers.push({ boxShadow: inset.join(", ") });
      if (edge) layers.push(edge);
      return { classes: ["isolate"], style: null, layers };
    }
    if (edge) {
      const style: InlineStyle = {};
      if (layered.background) style.background = layered.background;
      if (layered.backgroundBlendMode) style.backgroundBlendMode = layered.backgroundBlendMode;
      return { classes: ["isolate"], style, layers: [edge] };
    }
    const own = node.type === "image" ? fillCss(this.doc, { ...node, src: undefined }, this.modes, this.cssColor) : layered;
    return raw === undefined || raw === null ? NO_FILL : this.paintParts(raw, own);
  }

  /** Un solo sólido o degradado limpio → clase; si no, `background` en línea (lo comparten `fill` y `vectorFill`). */
  private paintParts(raw: NonNullable<PaintProps["fill"]>, own: { background?: string; backgroundBlendMode?: string }): FillParts {
    if (!own.background) return NO_FILL;
    const visible = paintsOf(raw).filter((p) => p.visible !== false);
    const single = visible.length === 1 ? visible[0] : null;
    const plain = single && (single.opacity === undefined || single.opacity >= 1) && !blendOf(single.blendMode);
    if (single && plain && single.type === "solid" && typeof single.color === "string" && !isCssGradient(this.cssColor(single.color))) {
      return { classes: [this.color("bg", single.color)], style: null, layers: null };
    }
    if (single && plain && (single.type === "linear" || single.type === "radial" || single.type === "angular") && !single.tile) {
      return { classes: [`bg-[${arb(gradientCss(single as GradientPaint, this.cssColor))}]`], style: null, layers: null };
    }
    const style: InlineStyle = { background: own.background };
    if (own.backgroundBlendMode) style.backgroundBlendMode = own.backgroundBlendMode;
    return { classes: [], style, layers: null };
  }

  /**
   * Bordes y sombras con las formas nuevas (D4–D5). Un único borde continuo interior visible → como siempre
   * (`inset-ring`/`inset-shadow-[…]`) y las sombras en `shadow-[…]`; si no, todo en una `shadow-[…]` con la
   * lista de `boxShadows`. El discontinuo va con `outline-*`.
   */
  /** Bordes sólidos y sombras como `box-shadow` (formas antiguas incluidas), en su orden. */
  edgeShadows(node: JavNode): string[] {
    if (!legacyEdges(node)) return boxShadows(this.doc, node, this.modes, this.cssColor);
    const out: string[] = [];
    const s = node.shadow;
    if (s) out.push(`${px(s.x)} ${px(s.y)} ${px(s.blur)} ${px(s.spread ?? 0)} ${this.colorValue(s.color)}`);
    if (node.stroke && node.type !== "text") out.push(...strokeShadows(this.doc, node.stroke, this.modes));
    return out;
  }

  /** Modo capas: en la raíz solo lo exterior (lo interior va en la capa de arriba, ver `fill`) y el `outline`. */
  layeredEdges(node: JavNode): string[] {
    const outer = this.edgeShadows(node).filter((sh) => !isInset(sh));
    const dashed = strokesOf(paintProps(node).stroke).filter((st) => st.style === "dashed" || st.style === "dotted");
    const c = outer.length ? [`shadow-[${arb(outer.join(", "))}]`] : [];
    if (!legacyEdges(node)) c.push(...this.edges({ ...node, stroke: dashed.length ? dashed : undefined, shadow: undefined } as JavNode));
    return c;
  }

  edges(node: JavNode): string[] {
    const c: string[] = [];
    const strokes = node.type === "text" ? [] : strokesOf(paintProps(node).stroke);
    const solid = strokes.filter((s) => {
      if (s.boxEdge && (s.align ?? "inside") === "inside") return false;
      if (s.visible === false || s.style === "dashed" || s.style === "dotted" || typeof s.color !== "string") return false;
      const w = resolveNumber(this.doc, s.width, 1, this.modes);
      return Number.isFinite(w) && w > 0;
    });
    if (solid.length === 1 && (solid[0].align ?? "inside") === "inside") {
      c.push(...this.stroke(solid[0]));
      const shadows = boxShadows(this.doc, { ...node, stroke: undefined }, this.modes, this.cssColor);
      if (shadows.length) c.push(`shadow-[${arb(shadows.join(", "))}]`);
    } else {
      const all = boxShadows(this.doc, node, this.modes, this.cssColor);
      if (all.length) c.push(`shadow-[${arb(all.join(", "))}]`);
    }
    const outline = outlineCss(this.doc, node, this.modes, this.cssColor);
    const dashed = strokes.find((s) => !(s.boxEdge && (s.align ?? "inside") === "inside") && s.visible !== false && (s.style === "dashed" || s.style === "dotted") && typeof s.color === "string");
    if (outline && dashed) {
      const w = resolveNumber(this.doc, dashed.width, 1, this.modes);
      const offset = Number.parseFloat(String(outline.outlineOffset));
      c.push(dashed.style === "dotted" ? "outline-dotted" : "outline-dashed");
      c.push(Number.isInteger(w) ? `outline-${w}` : `outline-[length:${px(w)}]`);
      c.push(offset === 0 ? "outline-offset-0" : `outline-offset-[${px(offset)}]`);
      c.push(this.color("outline", dashed.color));
    }
    return c;
  }

  /** Desenfoque de capa, de fondo y fusión del nodo (D5). */
  effects(node: JavNode): string[] {
    const c: string[] = [];
    const blur = blurPx(this.doc, node.blur, this.modes);
    if (blur > 0) c.push(`blur-[${blur}px]`);
    const backdrop = blurPx(this.doc, node.backdropBlur, this.modes);
    if (backdrop > 0) c.push(`backdrop-blur-[${backdrop}px]`);
    const blend = blendOf(node.blendMode);
    if (blend) c.push(`mix-blend-${blend}`);
    return c;
  }

  /**
   * Borde interior. Completo: `inset-ring`. Por lado: una sola `inset-shadow-[…]` con una sombra por
   * lado (Tailwind añade `inset` a cada una), igual que `strokeShadows` en el canvas y el HTML.
   */
  stroke(stroke: Stroke): string[] {
    const raw = resolveNumber(this.doc, stroke.width, 1, this.modes);
    const w = Number.isFinite(raw) ? Math.max(0, raw) : 1;
    const sides = [...new Set((stroke.sides ?? []).filter((side) => Object.hasOwn(SIDE_OFFSET, side)))];
    if (sides.length === 0 || sides.length === 4) {
      const width = w === 1 ? "inset-ring" : Number.isInteger(w) ? `inset-ring-${w}` : `inset-ring-[${px(w)}]`;
      return [width, this.color("inset-ring", stroke.color)];
    }
    const color = this.colorValue(stroke.color);
    const shadows = sides.map((side) => `${SIDE_OFFSET[side](px(w), px(-w)).join("_")}_0_0_${color}`);
    return [`inset-shadow-[${shadows.join(",")}]`];
  }

  /**
   * `leading-*` / `tracking-*`: token del tema (`leading-jav-tight`) si la variable es de ese tipo; si no, el
   * valor resuelto como valor arbitrario (otra variable numérica lleva `px` en el tema y el interlineado no).
   */
  typeToken(prefix: string, kind: "lineHeight" | "letterSpacing", v: NumValue, literal: (n: number) => string): string {
    const name = this.varName(v);
    if (name && tokenKind(this.doc, name) === kind) return `${prefix}-${tokenSlug(this.doc, name, kind)}`;
    const fallback = kind === "lineHeight" ? 1.4 : 0;
    const raw = resolveNumber(this.doc, v, fallback, this.modes);
    // Mismo criterio que `nodeStyle`: un interlineado ≤ 0 o no finito vuelve al de por defecto.
    const valid = Number.isFinite(raw) && (kind !== "lineHeight" || raw > 0);
    return `${prefix}-[${literal(valid ? raw : fallback)}]`;
  }

  /**
   * Relleno de un vector (spec 020 · D4): las mismas clases o el mismo `background` en línea que cualquier nodo,
   * para el `div` recortado a la forma. Modo capas: un estilo por capa, de abajo arriba (sin sombras interiores:
   * un vector no las pinta).
   */
  vectorFill(node: JavNode): FillParts {
    const raw = paintProps(node).fill;
    if (raw === undefined || raw === null || raw === "") return NO_FILL;
    if (typeof raw === "string") return { classes: [this.color("bg", raw)], style: null, layers: null };
    const layered = fillCss(this.doc, node, this.modes, this.cssColor);
    if (layered.layers) {
      const layers = layered.layers.map((l) => {
        const out: InlineStyle = { background: String(l.background) };
        if (l.opacity !== undefined) out.opacity = l.opacity;
        if (l.mixBlendMode !== undefined) out.mixBlendMode = l.mixBlendMode;
        return out;
      });
      return { classes: ["isolate"], style: null, layers };
    }
    return this.paintParts(raw, layered);
  }

  /**
   * Caja de un vector (D4): visibilidad, opacidad, `overflow-visible`, filtro, fusión y transformación; sin
   * `bg-`, `rounded-`, bordes ni `shadow-`. Las sombras exteriores van como `drop-shadow(…)` y el desenfoque
   * de capa detrás, en el mismo `filter` y en el orden del canvas (`blur-[…]` de Tailwind iría delante).
   */
  vectorIntrinsic(node: JavNode, contained: boolean): string[] {
    const c: string[] = [];
    if (node.visible === false) c.push("hidden");
    // Bloque contenedor del relleno y del `<svg>` (ambos `absolute inset-0`).
    if (!contained) c.push("relative");
    if (node.opacity !== undefined && node.opacity < 1) c.push(`opacity-[${node.opacity}]`);
    c.push("overflow-visible");
    if (this.vectorFill(node).layers) c.push("isolate");
    const shadows = vectorShadowFilter(this.doc, node, this.modes, this.cssColor);
    const blur = blurPx(this.doc, node.blur, this.modes);
    if (shadows) c.push(`[filter:${arb(blur > 0 ? `${shadows} blur(${blur}px)` : shadows)}]`);
    else if (blur > 0) c.push(`blur-[${blur}px]`);
    const blend = blendOf(node.blendMode);
    if (blend) c.push(`mix-blend-${blend}`);
    c.push(...transformClasses(node));
    return c;
  }

  /**
   * Clase de color de un borde o remate de vector (`stroke-…`/`fill-…`). `raw` es el valor del documento
   * (token → `stroke-jav-ink`, que sigue al tema); `resolved`, el de `vectorRender`, para los colores que
   * no caben en una clase de color (una variable que vale un degradado: su primer color).
   */
  vectorColor(prefix: "stroke" | "fill", raw: string | undefined, resolved: string): string {
    if (raw === undefined || isCssGradient(this.cssColor(raw))) return `${prefix}-[${arb(resolved)}]`;
    return this.color(prefix, raw);
  }

  /**
   * Colores crudos de los bordes visibles de un vector, en el orden del documento (el de ARRIBA primero), con
   * el mismo filtro que `vectorRender` (visible, color, ancho > 0): así se emparejan con sus `strokes`.
   */
  vectorStrokeColors(node: JavNode): string[] {
    return strokesOf(paintProps(node).stroke).flatMap((s) => {
      if (s.visible === false || typeof s.color !== "string") return [];
      const w = resolveNumber(this.doc, s.width, 1, this.modes);
      return Number.isFinite(w) && w > 0 ? [s.color] : [];
    });
  }

  radius(v: NonNullable<NodeProps["radius"]>): string[] {
    if (Array.isArray(v)) {
      return (["tl", "tr", "br", "bl"] as const).map((corner, i) => this.oneRadius(`rounded-${corner}`, v[i]));
    }
    return [this.oneRadius("rounded", v)];
  }

  private oneRadius(prefix: string, v: NumValue): string {
    const name = this.varName(v);
    if (name) {
      const kind = tokenKind(this.doc, name);
      return kind === "radius" ? `${prefix}-${tokenSlug(this.doc, name, kind)}` : `${prefix}-[${tokenVar(this.doc, name, kind)}]`;
    }
    const n = resolveNumber(this.doc, v, 0, this.modes);
    if (n === 0) return `${prefix}-none`;
    if (n >= 999) return `${prefix}-full`;
    return `${prefix}-[${px(n)}]`;
  }

  /** Clases que dependen del padre: posición, flex y tamaño. */
  box(node: JavNode, parentCtx: Context): string[] {
    const c: string[] = [];
    // Un hijo `absolute` de un auto layout se coloca como en un frame libre (spec 015 · D4); la raíz exportada
    // (`standalone`) lo ignora, como ignora x/y.
    const ctx: Context = parentCtx === "standalone" ? parentCtx : effectiveParentLayout(node, parentCtx);
    if (ctx === "root" || ctx === "none") c.push("absolute", `left-[${px(node.x ?? 0)}]`, `top-[${px(node.y ?? 0)}]`);
    else if (ctx === "group") {
      // Hijo de un grupo (spec 016 · D3): misma celda de la rejilla, colocado con márgenes.
      c.push("relative", "col-start-1", "row-start-1", "self-start", "justify-self-start");
      if (node.x) c.push(`ml-[${px(node.x)}]`);
      if (node.y) c.push(`mt-[${px(node.y)}]`);
    }
    // Dentro de un grupo no hay caja que llenar: `fill` se exporta como `hug`.
    const hug = (size: Size): Size => (ctx === "group" && size === "fill" ? "hug" : size);
    const width: Size = hug(node.width ?? defaultSize(node, "width"));
    const height: Size = hug(node.height ?? defaultSize(node, "height"));
    const fillsMain = (ctx === "horizontal" && width === "fill") || (ctx === "vertical" && height === "fill");
    if (ctx === "horizontal" || ctx === "vertical") {
      // Un grupo en flujo lleva `relative`, como en el HTML (su tamaño lo ponen sus clases propias).
      if (node.type === "group") c.push("relative");
      if (!fillsMain) c.push("shrink-0");
    } else if (ctx === "standalone") c.push("relative");
    if (node.type === "group") return c;
    // Límites (spec 015): solo si existen. Con `fill` en el eje principal, el mínimo sustituye a `min-w-0`/`min-h-0`
    // (dos `min-w-*` en la misma clase no tienen un ganador fiable).
    const lim = sizeLimits(node);
    const minW = lim.minW !== undefined ? `min-w-[${px(lim.minW)}]` : null;
    const minH = lim.minH !== undefined ? `min-h-[${px(lim.minH)}]` : null;
    const limits = (skipMinW: boolean, skipMinH: boolean) => [
      ...(minW && !skipMinW ? [minW] : []),
      ...(lim.maxW !== undefined ? [`max-w-[${px(lim.maxW)}]`] : []),
      ...(minH && !skipMinH ? [minH] : []),
      ...(lim.maxH !== undefined ? [`max-h-[${px(lim.maxH)}]`] : []),
    ];
    if (node.type === "icon" && typeof width === "number" && width === height) {
      c.push(`size-[${px(width)}]`, ...limits(false, false));
      return c;
    }
    if (typeof width === "number") c.push(`w-[${px(width)}]`);
    else if (width === "fill") c.push(...(ctx === "horizontal" ? ["flex-1", minW ?? "min-w-0"] : ctx === "vertical" ? ["self-stretch"] : ["w-full"]));
    else c.push(node.type === "text" ? "w-max" : "w-fit");
    if (typeof height === "number") c.push(`h-[${px(height)}]`);
    else if (height === "fill") c.push(...(ctx === "vertical" ? ["flex-1", minH ?? "min-h-0"] : ctx === "horizontal" ? ["self-stretch"] : ["h-full"]));
    c.push(...limits(ctx === "horizontal" && width === "fill", ctx === "vertical" && height === "fill"));
    return c;
  }

  /**
   * Clases propias del nodo, independientes del padre. `positioned`: `box` ya le dio `absolute` (un frame libre
   * dentro de otro libre o de la raíz); entonces no lleva `relative`, que en Tailwind v4 ganaría a `absolute`.
   * `contained`: `box` ya lo hace bloque contenedor (`absolute`, o `relative` en la raíz exportada).
   */
  intrinsic(node: JavNode, positioned = false, contained = positioned): string[] {
    if (node.type === "group") return this.group(node);
    if (isVector(node)) return this.vectorIntrinsic(node, contained);
    const c: string[] = [];
    if (node.visible === false) c.push("hidden");
    if (node.opacity !== undefined && node.opacity < 1) c.push(`opacity-[${node.opacity}]`);
    c.push(...overflowClasses(node));
    if (node.insetClip) c.push(`[clip-path:${insetClipCss(node.insetClip).replaceAll(" ", "_")}]`);

    if (node.type === "frame") {
      const layout = node.layout ?? "none";
      if (layout === "none") {
        if (!positioned) c.push("relative");
      }
      else {
        // Un auto layout con hijos `absolute` es su bloque contenedor (en HTML todo frame está posicionado).
        if (!contained && hasAbsoluteChild(node)) c.push("relative");
        c.push("flex", layout === "horizontal" ? "flex-row" : "flex-col");
        const align = node.align ?? "start";
        c.push(`items-${align}`);
        const justify = node.justify ?? "start";
        if (justify !== "start") c.push(`justify-${justify}`);
        if (node.wrap) c.push("flex-wrap");
        if (node.gap !== undefined) c.push(this.space("gap", node.gap));
      }
      if (node.padding !== undefined) c.push(...this.padding(node.padding));
    }

    const fill = simpleFill(node);
    if (fill && node.type !== "text" && node.type !== "icon" && node.type !== "image") c.push(this.color("bg", fill));
    c.push(...this.fill(node).classes);
    if (node.type === "image") c.push(node.fit === "contain" ? "object-contain" : node.fit === "stretch" ? "object-fill" : "object-cover");
    if (node.type === "ellipse") c.push("rounded-full");
    else if (node.radius !== undefined) c.push(...this.radius(node.radius));

    if (this.fill(node).layers) c.push(...this.layeredEdges(node));
    else if (legacyEdges(node)) {
      if (node.stroke && node.type !== "text") c.push(...this.stroke(node.stroke));
      if (node.shadow) {
        const s = node.shadow;
        // Color de token como `var(…)`: la sombra sigue al tema del subárbol, como el resto de colores.
        c.push(`shadow-[${arb(`${px(s.x)} ${px(s.y)} ${px(s.blur)} ${px(s.spread ?? 0)} ${this.colorValue(s.color)}`)}]`);
      }
    } else c.push(...this.edges(node));
    c.push(...this.effects(node));

    if (node.type === "text") {
      const size = node.fontSize ?? 16;
      const sizeVar = this.varName(size);
      if (sizeVar) {
        const kind = tokenKind(this.doc, sizeVar);
        // Token tipográfico → `text-jav-h2`; cualquier otro número → la variable con el nombre que tiene en el tema.
        c.push(kind === "fontSize" ? `text-${tokenSlug(this.doc, sizeVar, kind)}` : `text-[length:${tokenVar(this.doc, sizeVar, kind)}]`);
      } else c.push(`text-[${px(resolveNumber(this.doc, size, 16, this.modes))}]`);
      const weightVar = this.varName(node.fontWeight);
      if (weightVar && tokenKind(this.doc, weightVar) === "fontWeight") c.push(`font-${tokenSlug(this.doc, weightVar, "fontWeight")}`);
      else {
        const weight = resolveNumber(this.doc, node.fontWeight ?? 400, 400, this.modes);
        const named: Record<number, string> = { 100: "thin", 200: "extralight", 300: "light", 400: "normal", 500: "medium", 600: "semibold", 700: "bold", 800: "extrabold", 900: "black" };
        if (weight !== 400) c.push(named[weight] ? `font-${named[weight]}` : `font-[${weight}]`);
      }
      const font = safeFont(this.doc, node.fontFamily, this.modes);
      if (font.toLowerCase() !== DEFAULT_FONT.toLowerCase()) {
        const token = this.fonts.get(font.toLowerCase());
        c.push(token ? `font-${token.slug}` : `font-['${arb(font)}']`);
      }
      c.push(this.typeToken("leading", "lineHeight", node.lineHeight ?? 1.4, String));
      if (node.letterSpacing !== undefined && (this.varName(node.letterSpacing) || resolveNumber(this.doc, node.letterSpacing, 0, this.modes) !== 0)) {
        c.push(this.typeToken("tracking", "letterSpacing", node.letterSpacing, px));
      }
      c.push(this.color("text", node.color ?? simpleFill(node) ?? "#111111"));
      if (node.textAlign && node.textAlign !== "left") c.push(`text-${node.textAlign}`);
      // Texto hug con máximo: crece hasta `maxWidth` y luego salta de línea (spec 015 · D4).
      const nowrap = (node.width ?? "hug") === "hug" && node.maxWidth === undefined;
      c.push(nowrap ? "whitespace-pre" : "whitespace-pre-wrap", "wrap-anywhere");
      if (node.fontStyle === "italic") c.push("italic");
      if (node.textDecoration === "underline" || node.textDecoration === "line-through") c.push(node.textDecoration);
      if (node.textTransform === "uppercase" || node.textTransform === "lowercase" || node.textTransform === "capitalize") c.push(node.textTransform);
      // Igual que `nodeStyle`: con alto `hug` la alineación vertical no mueve nada.
      const height = node.height ?? "hug";
      const vertical = node.verticalAlign === "middle" ? "justify-center" : node.verticalAlign === "bottom" ? "justify-end" : null;
      if (height !== "hug" && vertical && node.visible !== false) c.push("flex", "flex-col", vertical);
      if (height !== "hug" && textClampStyle(node)) c.push("overflow-hidden");
    }
    if (node.type === "icon") c.push(this.color("text", node.color ?? simpleFill(node) ?? "currentColor"));
    c.push(...transformClasses(node));
    return c;
  }

  /**
   * Clases propias de un `group` (spec 016 · D3): rejilla de una celda que mide la unión de sus hijos. Sin
   * tamaño de modelo ni pintura; opacidad, fusión, rotación y volteo sí.
   */
  group(node: JavNode): string[] {
    const c = [node.visible === false ? "hidden" : "grid", "w-max", "h-max"];
    if (node.opacity !== undefined && node.opacity < 1) c.push(`opacity-[${node.opacity}]`);
    const blend = blendOf(node.blendMode);
    if (blend) c.push(`mix-blend-${blend}`);
    c.push(...transformClasses(node));
    return c;
  }

  padding(p: NonNullable<NodeProps["padding"]>): string[] {
    const v = Array.isArray(p) ? p : [p];
    const [t, r = t, b = t, l = r] = v.length === 2 ? [v[0], v[1], v[0], v[1]] : v;
    if (t === r && r === b && b === l) return [this.space("p", t)];
    if (t === b && l === r) return [this.space("py", t), this.space("px", l)];
    return [this.space("pt", t), this.space("pr", r), this.space("pb", b), this.space("pl", l)];
  }
}

// ── JSX ────────────────────────────────────────────────────────────────

const jsxText = (text: string) => (/[{}<>&\n]/.test(text) || text !== text.trim() ? `{${JSON.stringify(text)}}` : text);
/** Clase sin comillas, llaves, $ ni barras: va dentro de className="…" y de template literals. */
const cleanClass = (c: string) => c.replace(/["`$\\{}<>]/g, "");
const attr = (classes: string[]) => `className="${[...new Set(classes.filter(Boolean).map(cleanClass))].join(" ")}"`;
/**
 * Atributo JSX. JSX no admite escapes con \ dentro de "…": si el valor trae comillas, & o saltos
 * de línea se emite como expresión `{"…"}`; si no, como cadena normal (más legible).
 */
const jsxAttr = (name: string, value: string) => (/["&\\\n\r]/.test(value) ? `${name}={${JSON.stringify(value)}}` : `${name}="${value}"`);

/**
 * Clases de desbordamiento (spec 017 · D10), las mismas que `nodeStyle` en CSS (D3): `hidden` sale igual que
 * siempre; el scroll usa `auto` (la barra solo aparece si hay algo que desplazar) y barra fina.
 */
const OVERFLOW_CLASSES: Record<Overflow, readonly string[]> = {
  visible: [],
  hidden: ["overflow-hidden"],
  "scroll-y": ["overflow-x-hidden", "overflow-y-auto", "[scrollbar-width:thin]"],
  "scroll-x": ["overflow-x-auto", "overflow-y-hidden", "[scrollbar-width:thin]"],
  scroll: ["overflow-auto", "[scrollbar-width:thin]"],
};

const overflowClasses = (node: JavNode): readonly string[] => OVERFLOW_CLASSES[overflowOf(node)];

interface ComponentSpec {
  id: string;
  fn: string;
  textProps: Map<string, string>; // id del hijo de texto → nombre de prop
  /** Id del frame slot → prop `ReactNode` (spec 030 · D5): `children` con un slot; con varios, por nombre. */
  slotProps: Map<string, string>;
  /** Spec 031 · variantes y propiedades (ausente: el componente sale exactamente como antes). */
  model?: PropModel;
  /** Id del conjunto cuando la función es un conjunto de variantes (también es `id`). */
  setId?: string;
  /** Prop de intercambio → alias local (`IconSwap`) y → función de su componente por defecto. */
  swapAliases?: Map<string, string>;
  swapFns?: Map<string, string>;
}

interface ThemeMarks {
  /** Atributos JSX `data-theme-<eje>="<modo>"` ya formados (con espacio delante). */
  attrs: string;
  /** Clase `dark` si el modo oscuro detectado entra aquí. */
  dark: boolean;
}

const NO_MARKS: ThemeMarks = { attrs: "", dark: false };

/**
 * Cómo escribe el generador (spec 028 · D2–D3). `html`: HTML + Tailwind (`class`, atributos HTML, instancias
 * expandidas en línea, iconos `<i data-lucide>`); si no, JSX. `layers`: atributo de capa en cada elemento de nodo.
 */
interface GenMode {
  html: boolean;
  layers: LayerAttrs;
}

const JSX_MODE: GenMode = { html: false, layers: "none" };

/** Elementos HTML vacíos: sin etiqueta de cierre. */
const VOID_TAGS: ReadonlySet<string> = new Set(["img"]);


class Generator {
  hasPathText = false;
  private responsive: ReturnType<typeof prepareResponsiveExport>;
  swapCycle: (owner: string, target: string) => boolean;
  b: Builder;
  specs = new Map<string, ComponentSpec>();
  order: string[] = [];
  names = new Set<string>(["JavPathText"]);
  warnings = new Set<string>();
  repoImports = new Map<string, { connection: CodeConnectDef; alias: string }>();

  axes: ThemeAxis[];
  darkMode: { axis: ThemeAxis; mode: ThemeMode } | null;

  /** Spec 033 · D9: iconos Material y Phosphor (glifos precargados, familias usadas y los que faltan). */
  iconUse: IconUse;
  /** Phosphor: export de `@phosphor-icons/react` → nombre local (`HouseIcon` o `PhHouseIcon` si choca). */
  phosphor = new Map<string, string>();
  /** Material: canónico → función en línea del final del archivo y su glifo. */
  material = new Map<string, { fn: string; glyph: IconGlyph }>();

  constructor(
    public doc: JavDocument,
    public mode: GenMode = JSX_MODE,
    icons?: IconResolver,
    responsive?: ReturnType<typeof prepareResponsiveExport>,
  ) {
    this.responsive = responsive ?? responsiveTailwind(doc);
    this.swapCycle = createSwapCycleCheck(doc);
    this.iconUse = iconUse(icons);
    this.b = new Builder(doc);
    this.axes = safeAxes(doc);
    this.darkMode = darkModeOf(this.axes);
  }

  // Piezas de marcado que cambian entre JSX y HTML. En JSX dan exactamente lo de siempre.

  /** `className="…"` o `class="…"` (escapado: las clases arbitrarias pueden llevar `&`). */
  cls(classes: string[]): string {
    if (!this.mode.html) return attr(classes);
    return `class="${escapeHtml([...new Set(classes.filter(Boolean).map(cleanClass))].join(" "))}"`;
  }

  /** Atributo con valor de texto (dato del documento): `jsxAttr` o HTML escapado. */
  at(name: string, value: string): string {
    return this.mode.html ? `${name}="${escapeHtml(value)}"` : jsxAttr(name, value);
  }

  /**
   * U9 · texto con tramos: `<a>` > `<strong>` > `<em>` con clases de Tailwind (700, cursiva, subrayado del enlace con
   * el color del texto); quitar la marca del nodo es `font-normal`/`not-italic`. Sin tramos, el texto de siempre.
   */
  runsMarkup(text: string, runs: readonly TextRun[] | undefined, linksAllowed: boolean): { markup: string; omittedLink: boolean } {
    const plain = (t: string) => (this.mode.html ? escapeHtml(t) : jsxText(t));
    if (!runs?.length) return { markup: plain(text), omittedLink: false };
    let omittedLink = false;
    const markup = textSegments(text, runs).map((seg) => {
      let out = this.mode.html ? escapeHtml(seg.text) : seg.text && /[{}<>&\n]|^\s|\s$/.test(seg.text) ? `{${JSON.stringify(seg.text)}}` : seg.text;
      if (seg.italic === true) out = `<em ${this.cls(["italic"])}>${out}</em>`;
      else if (seg.italic === false) out = `<span ${this.cls(["not-italic"])}>${out}</span>`;
      if (seg.bold === true) out = `<strong ${this.cls(["font-bold"])}>${out}</strong>`;
      else if (seg.bold === false) out = `<span ${this.cls(["font-normal"])}>${out}</span>`;
      if (seg.href !== undefined) {
        if (linksAllowed && isSafeHref(seg.href)) out = `<a ${this.at("href", seg.href)}${isExternalHref(seg.href) ? EXTERNAL_LINK_ATTRS : ""} ${this.cls(["underline", "text-inherit"])}>${out}</a>`;
        else {
          if (!linksAllowed) omittedLink = true;
          out = `<span ${this.cls(["underline"])}>${out}</span>`;
        }
      }
      return out;
    }).join("");
    // Un solo contenedor en línea (como en HTML y en el lienzo): con alineación vertical el texto es `flex`.
    return { markup: `<span>${markup}</span>`, omittedLink };
  }

  /** Valor por defecto de una prop de texto mientras se escribe su componente: la del modelo o el texto de la capa. */
  textDefault(prop: string, node: JavNode): string | undefined {
    const def = this.propCtx?.model.props.find((p) => p.id === prop && p.type === "text");
    if (def && def.type === "text") return def.default;
    return node.text ?? "";
  }

  /**
   * U9 · ¿La llamada pintaría otras marcas que el lienzo? Se compara la salida real de la función (formato solo
   * cuando el valor es el por defecto de la prop, remapeado desde la capa) con las marcas efectivas de la instancia
   * (las propias del override o las de la capa remapeadas al valor). Si difieren, la instancia se expande.
   */
  richNeedsInline(inst: JavNode, comp: JavNode, model: PropModel | undefined): boolean {
    const layers = new Map<string, JavNode>();
    walk(comp.children ?? [], (n) => { if (n.type === "text") layers.set(n.id, n); });
    const same = (a: readonly TextRun[] | undefined, b: readonly TextRun[] | undefined) => JSON.stringify(a?.length ? a : null) === JSON.stringify(b?.length ? b : null);
    const defaultOf = (layer: JavNode): string => {
      const bound = model?.boundText.get(layer.id);
      const def = bound ? model!.props.find((p) => p.id === bound.prop) : undefined;
      return def && def.type === "text" ? def.default : layer.text ?? "";
    };
    /** Marcas que pinta la función con `value` en esa capa. */
    const called = (layer: JavNode, value: string) => (value === defaultOf(layer) ? remapRuns(layer.text ?? "", layer.textRuns, value) : undefined);
    const effective = (layer: JavNode, value: string, own?: TextRun[]) => (own !== undefined ? own : remapRuns(layer.text ?? "", layer.textRuns, value));
    for (const [key, patch] of Object.entries(inst.overrides ?? {})) {
      const layer = layers.get(key);
      const text = (patch as { text?: unknown }).text;
      if (!layer || typeof text !== "string") continue;
      if (!same(effective(layer, text, (patch as { textRuns?: TextRun[] }).textRuns), called(layer, text))) return true;
    }
    if (!model) return false;
    const values = ownRecord(inst.propValues);
    for (const [id, bound] of model.boundText) {
      const layer = locate(this.doc, id)?.node;
      const def = model.props.find((p) => p.id === bound.prop);
      if (!layer || !def || def.type !== "text" || (inst.overrides && Object.hasOwn(inst.overrides, id))) continue;
      const own: unknown = values && Object.hasOwn(values, bound.prop) ? values[bound.prop] : undefined;
      const value = typeof own === "string" ? own : def.default;
      if (!same(effective(layer, value), called(layer, value))) return true;
    }
    return false;
  }

  /** U12 · etiqueta y ARIA explícitas de la capa (las mismas que en HTML estático); nunca del nombre. */
  semantics(node: JavNode): ExportSemantics | null {
    const sem = staticSemantics(node, null);
    return sem.tag === "div" && !sem.attrs.length ? null : sem;
  }

  /**
   * `alt` de `<img>` (U12): solo el explícito; nunca el nombre de la capa. Sin definir conserva la salida previa
   * `alt=""` (compatibilidad), que no es una decisión de accesibilidad verificada: el inspector lo avisa.
   */
  imgAlt(node: JavNode): string {
    return ` ${this.at("alt", node.alt ?? "")}`;
  }

  /** Raíz de un componente: mismo orden enlace > alt > etiqueta que cualquier capa y que el HTML (U12). */
  rootTag(comp: JavNode): { tag: string; attrs: string; link: boolean } {
    const link = linkOf(comp);
    const sem = staticSemantics(comp, link);
    const href = link ? ` ${this.at("href", link)}${isExternalHref(link) ? EXTERNAL_LINK_ATTRS : ""}` : "";
    // `link`: los hijos se generan dentro de un enlace (un `<a>` anidado se omite, como en HTML).
    return { tag: sem.tag, attrs: href + this.semAttrs(sem), link: link !== null };
  }

  semAttrs(sem: ExportSemantics | null): string {
    return sem ? sem.attrs.map(([k, v]) => ` ${this.at(k, v)}`).join("") : "";
  }

  /** Estilo en línea: `style={{…}}` en JSX, `style="…"` escapado en HTML. */
  st(style: InlineStyle | null): string {
    if (!this.mode.html) return styleAttr(style);
    return style && Object.keys(style).length ? ` style="${escapeHtml(cssText(style))}"` : "";
  }

  /** Cierre de un elemento sin hijos: ` />` en JSX; en HTML, `>` (vacíos) o `></tag>`. */
  end(tag: string): string {
    if (!this.mode.html) return " />";
    return VOID_TAGS.has(tag) ? ">" : `></${tag}>`;
  }

  get hidden(): string {
    return this.mode.html ? 'aria-hidden="true"' : "aria-hidden";
  }

  /** Atributo de capa de un elemento de nodo (vacío con `layers: "none"`). */
  layer(node: JavNode): string {
    if (this.mode.layers === "none") return "";
    if (this.mode.html) return layerAttr(node, this.mode.layers);
    return this.mode.layers === "names" ? ` ${jsxAttr("data-layer", node.name ?? node.id)}` : ` ${jsxAttr("data-jav-id", node.id)}`;
  }

  /** Número en un atributo: `{n}` en JSX, `"n"` en HTML. */
  num(n: number): string {
    return this.mode.html ? `"${fmtNumber(n)}"` : `{${fmtNumber(n)}}`;
  }

  /**
   * Marcas de tema de un elemento: un `data-theme-<eje>` por cada eje cuyo modo en `own` difiere del de
   * `from`, y `dark` si el modo oscuro detectado es uno de ellos. Solo ids validados (van a selectores).
   */
  marks(own: ThemeModes, from: ThemeModes): ThemeMarks {
    if (own === from) return NO_MARKS;
    let attrs = "";
    let dark = false;
    for (const axis of this.axes) {
      if (!Object.hasOwn(own, axis.id)) continue;
      const mode = own[axis.id];
      if (Object.hasOwn(from, axis.id) && from[axis.id] === mode) continue;
      if (!axis.modes.some((m) => m.id === mode) || !isSafeThemeId(mode)) continue;
      attrs += ` ${this.at(`data-theme-${axis.id}`, mode)}`;
      if (this.darkMode?.axis === axis && this.darkMode.mode.id === mode) dark = true;
    }
    return attrs ? { attrs, dark } : NO_MARKS;
  }

  uniqueName(base: string): string {
    let name = base;
    for (let i = 2; this.names.has(name); i++) name = `${base}${i}`;
    this.names.add(name);
    return name;
  }

  /**
   * Componente de un icono Phosphor (spec 033 · D9): el export `<Pascal>Icon` de `@phosphor-icons/react` (del catálogo,
   * nunca del texto del documento; inexistente → la reserva). Si el nombre ya lo usa otra función del archivo, alias `Ph…`.
   */
  phosphorIcon(name: string | undefined): string {
    // Solo hace falta el catálogo (el paquete pinta el glifo); sin él, el icono cuenta como no precargado.
    if (!iconCatalogIfLoaded("phosphor")) iconGlyphOf(this.iconUse, "phosphor", name);
    this.iconUse.used.add("phosphor");
    const exported = iconComponent(name, "phosphor");
    let local = this.phosphor.get(exported);
    if (!local) {
      local = this.names.has(exported) ? this.uniqueName(`Ph${exported}`) : this.uniqueName(exported);
      this.phosphor.set(exported, local);
    }
    return local;
  }

  /** Función en línea de un icono Material (`MaterialArrowForward`; si choca, `…2`), con el glifo precargado. */
  materialIcon(name: string | undefined): string {
    const glyph = iconGlyphOf(this.iconUse, "material", name);
    const canonical = canonicalIcon(name, "material") ?? ICON_SET_INFO.material.fallback;
    let entry = this.material.get(canonical);
    if (!entry) {
      entry = { fn: this.uniqueName(iconComponent(canonical, "material")), glyph: glyph ?? { viewBox: ICON_SET_INFO.material.viewBox, mode: "fill", paths: [] } };
      this.material.set(canonical, entry);
    }
    return entry.fn;
  }

  spec(compId: string, register = true): ComponentSpec | null {
    const existing = this.specs.get(compId);
    if (existing) return existing;
    const withProps = this.propSpec(compId, register);
    if (withProps) return withProps;
    const comp = locate(this.doc, compId)?.node;
    if (!comp?.reusable) return null;
    const { textProps, slotProps } = reactBindings(this.doc, comp);
    if (!register) return { id: compId, fn: "", textProps, slotProps };
    const spec = { id: compId, fn: this.uniqueName(pascal(comp.name ?? comp.id)), textProps, slotProps };
    this.specs.set(compId, spec);
    this.order.push(compId);
    return spec;
  }

  /**
   * JSX de un nodo. `modes` son los modos heredados; `from`, contra qué se comparan para marcar el tema
   * (en la raíz exportada, los predeterminados; en el resto, los heredados).
   */
  /** Capa en emisión para el colector de recursos del paquete (sin colector no hace nada). */
  node(...args: Parameters<Generator["emitNode"]>): string {
    return withSrcLayer(args[0].id, () => this.emitNode(...args));
  }

  emitNode(
    node: JavNode,
    ctx: Context,
    indent: string,
    textBinding: Map<string, string> | undefined,
    modes: ThemeModes,
    from: ThemeModes = modes,
    inLink = false,
    isolate = false,
    /** Hijo de un grupo que es raíz de componente: se coloca como en un frame libre, pero puede ser su máscara. */
    inGroupRoot = false,
  ): string {
    const nativeTable = node.type === "table" ? node : null;
    const nativeChart = node.chart ? node : null;
    node = projectChart(projectTable(node));
    // Spec 031: dentro de la función de un componente con propiedades, capas vinculadas y anidadas.
    if (this.propCtx) {
      const bound = this.boundNode(node, ctx, indent, textBinding, modes, from, inLink, isolate, inGroupRoot);
      if (bound !== null) return bound;
    }
    if (!this.mode.html && node.reusable && !this.responsive.ids.has(node.id) && codeConnectOf(this.doc, node.id)) {
      node = { id: node.id, type: "instance", ref: node.id, name: node.name, x: node.x, y: node.y, width: node.width, height: node.height, absolute: node.absolute };
    }
    if (node.type === "instance" && this.mode.html) {
      // HTML sin funciones de componente: toda instancia se expande en línea.
      const expanded = expandInstance(this.doc, node);
      if (!expanded) return `${indent}<!-- ${htmlComment(`componente "${node.ref ?? ""}" no encontrado`)} -->`;
      return this.node(expanded, ctx, indent, undefined, modes, from, inLink, isolate, inGroupRoot);
    }
    if (node.type === "instance") {
      const comp = node.ref ? locate(this.doc, node.ref)?.node : null;
      const probe = node.ref ? this.spec(node.ref, false) : null;
      // Una instancia que tiene que marcar un tema no puede ser una llamada (el componente no recibe atributos).
      const plain = this.marks(modes, from) === NO_MARKS;
      // Dentro de un enlace nunca es una llamada (U12): el componente podría abrir su propio `<a>` en cualquier
      // variante o prop; expandido en línea, los enlaces internos se omiten como en HTML.
      const frozen = probe?.model ? unsafeSwaps(probe.model, (n) => linkOf(n) !== null).size > 0 : false;
      // Con un intercambio fijo (enlace o metadatos que la llamada no lleva), una llamada ignoraría la prop: se expande.
      const spec = !inLink && !frozen && comp && probe && plain && reactCallable(node, probe) && !this.richNeedsInline(node, comp, probe.model) ? this.spec(node.ref!) : null;
      if (comp && spec) {
        // `absolute` es del sitio de la instancia (nunca el del componente); los límites, de la instancia o del componente.
        const sized = {
          ...comp,
          x: node.x,
          y: node.y,
          width: node.width ?? comp.width,
          height: node.height ?? comp.height,
          absolute: node.absolute,
          minWidth: node.minWidth ?? comp.minWidth,
          maxWidth: node.maxWidth ?? comp.maxWidth,
          minHeight: node.minHeight ?? comp.minHeight,
          maxHeight: node.maxHeight ?? comp.maxHeight,
        };
        const props = [...spec.textProps].flatMap(([childId, prop]) => {
          const text = node.overrides?.[childId]?.text;
          return typeof text === "string" ? [jsxAttr(prop, text)] : [];
        });
        if (spec.model) props.push(...this.propCallAttrs(node, spec));
        // `box` resuelve medidas con `this.b.modes`: fíjalos al sitio de la instancia, no al último nodo visitado.
        this.b.modes = modes;
        const box = this.b.box(sized, ctx);
        // La raíz del componente no lleva `relative` (chocaría con un `absolute` de la llamada): si es bloque
        // contenedor (frame libre o capas de relleno, que son `absolute`), la llamada la posiciona.
        if (needsPosition(this.b, comp) && !box.includes("absolute") && !box.includes("relative")) box.push("relative");
        const filled = this.slotFill(node, comp, spec, indent, modes, inLink);
        if (filled.children === null) return `${indent}<${spec.fn} ${[...props, ...filled.props, attr(box)].join(" ")} />`;
        return `${indent}<${spec.fn} ${[...props, ...filled.props, attr(box)].join(" ")}>\n${filled.children}\n${indent}</${spec.fn}>`;
      }
      const expanded = expandInstance(this.doc, node);
      if (!expanded) return `${indent}{/* componente "${commentSafe(node.ref ?? "")}" no encontrado */}`;
      if (node.ref && codeConnectOf(this.doc, node.ref)) this.warnings.add(inLink ? `Code Connect: ${node.name ?? node.id} conserva el diseño expandido porque está dentro de un enlace.` : `Code Connect: ${node.name ?? node.id} conserva el diseño expandido porque tiene overrides o temas no representables por el componente del repo.`);
      return this.node(expanded, ctx, indent, undefined, modes, from, inLink, isolate);
    }

    const own = applyTheme(this.doc, modes, node.theme);
    const themeMark = this.marks(own, from);
    // Las marcas de tema y el atributo de capa van juntos en cada elemento del nodo.
    const mark = { dark: themeMark.dark, attrs: themeMark.attrs + this.layer(node) };
    this.b.modes = own;
    const box = this.b.box(node, ctx);
    if (this.responsive.ids.has(node.id)) box.push(responsiveClass(node.id),...(this.responsive.classes.get(node.id)??[]));
    const positioned = box.includes("absolute");
    const classes = [...box, ...this.b.intrinsic(node, positioned, positioned || box.includes("relative")), ...(mark.dark ? ["dark"] : []), ...(isolate ? ["isolate"] : [])];
    // Máscara de su grupo (spec 023 · D8): ocupa su sitio pero no se ve; recorta el grupo.
    if (ctx !== "standalone" && node.visible !== false && isMaskChild(node, inGroupRoot ? "group" : ctx)) classes.push("invisible");
    const paint = this.b.fill(node);
    // Las capas son `absolute`: el nodo tiene que ser su bloque contenedor.
    if (paint.layers && !classes.includes("absolute") && !classes.includes("relative")) classes.push("relative");
    // Grupo de máscara: `clip-path` o `mask-*` en línea (datos, nunca en `className`). Sin máscara, `null`.
    const groupMask = node.type === "group" && node.visible !== false ? maskGroupCss(this.doc, node, own) : null;
    const objectPosition = node.type === "image" && node.imagePosition && !isValidCrop(node.crop) ? { objectPosition: imagePositionCss(node.imagePosition) } : null;
    const style = this.st(groupMask || objectPosition ? { ...(paint.style ?? {}), ...groupMask, ...objectPosition } : paint.style);
    const responsiveLayerCount=this.responsive.ids.has(node.id)?this.responsive.layerCounts.get(node.id)??0:0;
    const layers = responsiveLayerCount ? Array.from({length:responsiveLayerCount},(_,i)=>`${indent}  <div ${this.hidden} ${this.cls([responsiveClass(node.id+'#paint'+i)])}${this.end('div')}`) : (paint.layers ?? []).map((l) => `${indent}  <div ${this.hidden} ${this.cls([LAYER_CLASSES])}${this.st(l)}${this.end("div")}`);
    const label = (node.name && (node.type === "frame" || node.type === "group") ? ` ${this.at("data-name", node.name)}` : "") + mark.attrs;
    // Enlace: `<a>` en lugar de `<p>`/`<div>`; dentro de otro enlace se omite (`<a>` anidado no es HTML válido).
    const href = linkOf(node);
    const link = href && !inLink ? href : null;
    const omitted = href && inLink ? `${indent}${this.mode.html ? `<!-- ${OMITTED_LINK_NOTE} -->` : `{/* ${OMITTED_LINK_NOTE} */}`}\n` : "";
    // `<a>` es inline: sin `flex`/`hidden`, `block` (como el `<p>`/`<div>` al que sustituye).
    if (link && !classes.includes("flex") && !classes.includes("hidden")) classes.push("block");
    const linkAttr = link ? ` ${this.at("href", link)}${isExternalHref(link) ? EXTERNAL_LINK_ATTRS : ""}` : "";
    if (nativeTable || nativeChart) {
      const tag = link ? "a" : "div";
      const content = nativeTable ? tableMarkup(this.doc, nativeTable, own, !this.mode.html) : chartSvg(nativeChart!, !this.mode.html);
      return `${omitted}${indent}<${tag}${linkAttr} ${this.cls(classes)}${label}${style}>${layers.join("")}${content}</${tag}>`;
    }
    if (isVector(node)) return this.vector(node, classes, indent, modes, mark.attrs);
    if (node.type === "text") {
      const prop = textBinding?.get(node.id);
      const sem = link ? null : this.semantics(node);
      const tag = link ? "a" : sem && sem.tag !== "div" ? sem.tag : sem?.attrs.length ? "div" : "p";
      const linksAllowed = !(inLink || link !== null);
      const rich = this.runsMarkup(node.text ?? "", node.textRuns, linksAllowed);
      const def = prop ? this.textDefault(prop, node) : undefined;
      // U9: con prop, la función aplica el formato al texto por defecto (remapeado con la misma regla); un valor nuevo
      // de la prop en tiempo de ejecución se pinta sin formato. Las instancias con otro texto con formato se expanden.
      const markedDefault = prop && def !== undefined ? remapRuns(node.text ?? "", node.textRuns, def) : undefined;
      if (markedDefault?.length) this.warnings.add("Texto con formato: la función del componente aplica el formato al texto por defecto; un valor nuevo de la prop en tiempo de ejecución se pinta sin formato.");
      const content = prop
        ? markedDefault?.length ? `{${prop} === ${JSON.stringify(def)} ? ${this.runsMarkup(def!, markedDefault, linksAllowed).markup} : ${prop}}` : `{${prop}}`
        : rich.markup;
      if (!prop && rich.omittedLink) this.warnings.add(`Enlace de un tramo omitido en ${node.name ?? node.id}: el texto ya está dentro de otro enlace.`);
      const clamp = textClampStyle(node);
      const inner = this.responsive.ids.has(node.id) ? `<span ${this.cls([responsiveClass(node.id+"#text")])}>${content}</span>` : clamp ? `<span ${this.cls([`line-clamp-${clamp.WebkitLineClamp}`])}>${content}</span>` : content;
      return `${omitted}${indent}<${tag}${linkAttr}${this.semAttrs(sem)} ${this.cls(classes)}${style}${mark.attrs}>${inner}</${tag}>`;
    }
    const resolvedIcon = node.type === "icon" ? resolveValue(this.doc, node.icon, own) : undefined;
    const iconName = typeof resolvedIcon === "string" ? resolvedIcon : undefined;
    if (node.type === "icon" && this.mode.html && iconSetOf(node) !== "lucide") {
      // Material y Phosphor (spec 033 · D9): `<svg>` en línea desde los datos, como en exportHtml.
      const glyph = iconGlyphOf(this.iconUse, iconSetOf(node), iconName);
      return `${indent}<div ${this.cls(classes)}${style}${mark.attrs}>${glyph ? inlineIconSvg(glyph) : ""}</div>`;
    }
    if (node.type === "icon" && iconSetOf(node) !== "lucide") {
      const icon = iconSetOf(node) === "phosphor" ? this.phosphorIcon(iconName) : this.materialIcon(iconName);
      return `${indent}<${icon} ${this.cls(classes)}${style}${mark.attrs} aria-hidden />`;
    }
    if (node.type === "icon" && this.mode.html) {
      // Como en exportHtml: Lucide ignora nombres que no conoce, así que siempre un canónico o el de reserva.
      const icon = canonicalIcon(iconName) ?? FALLBACK_ICON;
      return `${indent}<div ${this.cls(classes)}${style}${mark.attrs}><i data-lucide="${escapeHtml(icon)}" style="width:100%;height:100%"></i></div>`;
    }
    if (node.type === "icon") {
      // Solo nombres de la lista de Lucide: un icono inexistente rompería el import.
      const icon = iconComponent(iconName);
      this.b.icons.add(icon);
      return `${indent}<${icon} ${this.cls(classes)}${style}${mark.attrs} aria-hidden />`;
    }
    if (node.type === "image") {
      // En modo capas la imagen es una capa más (un `<img>` no puede tener hijos).
      if (layers.length) {
        const imgClasses = classes.filter((cl) => !cl.startsWith("object-"));
        // Sin `alt` se conserva la salida previa (rol con nombre vacío), nunca el nombre de la capa.
        const imgAttrs = node.alt === undefined ? ` role="img" ${this.at("aria-label", "")}` : this.semAttrs(this.semantics(node));
        return `${indent}<div${imgAttrs} ${this.cls(imgClasses)}${style}${mark.attrs}>\n${layers.join("\n")}\n${indent}</div>`;
      }
      if (isValidCrop(node.crop)) return this.croppedImage(node, node.crop, classes, style, indent, own, mark.attrs);
      return `${indent}<img ${this.at("src", safeSrc(this.doc, node.src, own) ?? "")}${this.imgAlt(node)} ${this.cls(classes)}${style}${mark.attrs}${this.end("img")}`;
    }
    const sem = link ? null : this.semantics(node);
    const tag = link ? "a" : sem?.tag ?? "div";
    const semAttrs = this.semAttrs(sem);
    // Frame slot del componente que se está escribiendo: dentro va su prop (nunca vacío autocerrado).
    const slotProp = node.type === "frame" ? this.slotBinding?.get(node.id) : undefined;
    if (slotProp) {
      // El contenido del slot llega en tiempo de ejecución: no se puede comprobar; se avisa del límite.
      if (inLink || link) this.warnings.add(`Accesibilidad: el slot «${slotProp}» queda dentro de un enlace; no le pases enlaces ni botones (no se anidan).`);
      const inner = [...layers, `${indent}  {${slotProp}}`].join("\n");
      return `${omitted}${indent}<${tag}${linkAttr}${semAttrs} ${this.cls(classes)}${style}${label}>\n${inner}\n${indent}</${tag}>`;
    }
    const kids = node.children ?? [];
    if (!kids.length && !layers.length) return `${omitted}${indent}<${tag}${linkAttr}${semAttrs} ${this.cls(classes)}${style}${label}${this.end(tag)}`;
    const inner = [
      ...layers,
      ...kids.map((k) => this.node(k, parentLayoutOf(node), indent + "  ", textBinding, own, own, inLink || link !== null)),
    ].join("\n");
    return `${omitted}${indent}<${tag}${linkAttr}${semAttrs} ${this.cls(classes)}${style}${label}>\n${inner}\n${indent}</${tag}>`;
  }

  /**
   * Imagen con recorte (spec 023 · D6): la caja es un `div` `relative overflow-hidden` con las clases del nodo
   * (sin `object-*`: `fit` no se aplica) y dentro la imagen completa, `absolute max-w-none`, colocada y escalada
   * con `left/top/width/height` en % en línea (datos, no clases) para que solo asome la parte recortada.
   */
  croppedImage(node: JavNode, crop: ImageCrop, classes: string[], style: string, indent: string, modes: ThemeModes, attrs: string): string {
    const box = cropImgBox(crop);
    const pct = (n: number) => `${fmtNumber(n)}%`;
    const imgStyle: InlineStyle = { left: pct(box.left), top: pct(box.top), width: pct(box.width), height: pct(box.height) };
    const boxClasses = classes.filter((cl) => !cl.startsWith("object-"));
    // `absolute` (frame libre) ya es bloque contenedor; `relative` junto a `absolute` ganaría en Tailwind v4.
    if (!boxClasses.includes("absolute") && !boxClasses.includes("relative")) boxClasses.push("relative");
    boxClasses.push("overflow-hidden");
    const img = `${indent}  <img ${this.at("src", safeSrc(this.doc, node.src, modes) ?? "")}${this.imgAlt(node)} ${this.cls(["absolute max-w-none"])}${this.st(imgStyle)}${this.end("img")}`;
    return `${indent}<div ${this.cls(boxClasses)}${style}${attrs}>\n${img}\n${indent}</div>`;
  }

  /**
   * JSX de un vector (spec 020 · D4): la caja con el relleno recortado (`clip-path: path(…)` en línea, la
   * pintura con las clases de siempre) y un `<svg>` con los bordes y remates. La geometría sale de
   * `vectorRender` (la misma del canvas y del HTML); aquí solo se ponen los colores como clases.
   */
  vector(node: JavNode, classes: string[], indent: string, modes: ThemeModes, attrs: string): string {
    const vr = vectorRender(this.doc, node, modes);
    const kids = vr ? [...this.vectorFillJsx(node, vr, indent + "  "), ...this.vectorSvgJsx(node, vr, indent + "  ")] : [];
    if (!kids.length) return `${indent}<div ${this.cls(classes)}${attrs}${this.end("div")}`;
    return `${indent}<div ${this.cls(classes)}${attrs}>\n${kids.join("\n")}\n${indent}</div>`;
  }

  private vectorFillJsx(node: JavNode, vr: VectorRender, indent: string): string[] {
    // `clipPath` sale de `pathD` (alfabeto `PATH_D_SAFE`); va en línea porque es un dato, no una clase.
    if ((!vr.fill && !vr.layers) || !PATH_D_SAFE.test(vr.d)) return [];
    const paint = this.b.vectorFill(node);
    const backdrop = blurPx(this.doc, node.backdropBlur, this.b.modes);
    const backdropClass = backdrop > 0 ? [`backdrop-blur-[${backdrop}px]`] : [];
    const clip: InlineStyle = { clipPath: vr.clipPath };
    if (paint.layers) {
      const backdropDiv = backdrop > 0 ? [`${indent}<div ${this.hidden} ${this.cls(["pointer-events-none", "absolute", "inset-0", ...backdropClass])}${this.st(clip)}${this.end("div")}`] : [];
      return [
        ...backdropDiv,
        ...paint.layers.map((l) => `${indent}<div ${this.hidden} ${this.cls(["pointer-events-none absolute inset-0"])}${this.st({ ...l, ...clip })}${this.end("div")}`),
      ];
    }
    const style: InlineStyle = { ...(paint.style ?? {}), ...clip };
    return [`${indent}<div ${this.hidden} ${this.cls(["pointer-events-none", "absolute", "inset-0", ...paint.classes, ...backdropClass])}${this.st(style)}${this.end("div")}`];
  }

  private vectorSvgJsx(node: JavNode, vr: VectorRender, indent: string): string[] {
    if (!vr.strokes.length && !vr.arrows.length && !vr.text) return [];
    // `vectorRender` da los bordes de ABAJO arriba; los colores crudos van con el de ARRIBA primero.
    const raw = this.b.vectorStrokeColors(node);
    const strokeRaw = raw.length === vr.strokes.length ? [...raw].reverse() : [];
    const html = this.mode.html;
    const lineAttrs = (width: number, cap: string, join: string, dash?: string) =>
      ` ${html ? "stroke-width" : "strokeWidth"}=${this.num(width)}` +
      `${cap !== "butt" ? ` ${html ? "stroke-linecap" : "strokeLinecap"}="${cap}"` : ""}` +
      `${join !== "miter" ? ` ${html ? "stroke-linejoin" : "strokeLinejoin"}="${join}"` : ""}` +
      `${dash ? ` ${html ? "stroke-dasharray" : "strokeDasharray"}="${dash}"` : ""}`;
    const paths: string[] = [];
    vr.strokes.forEach((s, i) => {
      if (!PATH_D_SAFE.test(s.d)) return;
      const cls = this.b.vectorColor("stroke", strokeRaw[i], s.color);
      paths.push(`${indent}  <path d="${s.d}" ${this.cls([cls])}${lineAttrs(s.width, s.cap, s.join, s.dash)} />`);
    });
    // Los remates llevan el color del borde de ARRIBA (el primero del documento).
    const top = raw.length === vr.strokes.length ? raw[0] : undefined;
    for (const a of vr.arrows) {
      if (!PATH_D_SAFE.test(a.d)) continue;
      if (a.fill !== null) paths.push(`${indent}  <path d="${a.d}" ${this.cls([this.b.vectorColor("fill", top, a.fill)])} />`);
      else if (a.stroke !== null) paths.push(`${indent}  <path d="${a.d}" ${this.cls([this.b.vectorColor("stroke", top, a.stroke)])}${lineAttrs(a.width, a.cap, a.join)} />`);
    }
    if (vr.text) {
      this.hasPathText = true;
      paths.push(html ? pathTextHtml(vr, `jav-path-${encodeURIComponent(node.id)}`) : `${indent}  <JavPathText d=${JSON.stringify(vr.d)} text={${JSON.stringify(vr.text.text)}} color={${JSON.stringify(vr.text.color)}} font={${JSON.stringify(vr.text.font)}} size={${vr.text.size}} offset={${vr.text.offset}} />`);
    }
    if (!paths.length) return [];
    // Un `<svg>` de 0 px (o con un `viewBox` de 0) no se pinta: una línea recta horizontal o vertical lo sería.
    // Con 1 px mínimo el `viewBox` sigue siendo 1:1 con la caja y `overflow-visible` deja ver el trazo.
    const wn = Math.max(1, vr.width), hn = Math.max(1, vr.height);
    const w = fmtNumber(wn), h = fmtNumber(hn);
    const open = `${indent}<svg ${this.cls(["pointer-events-none absolute inset-0 overflow-visible"])} width=${this.num(wn)} height=${this.num(hn)} viewBox="0 0 ${w} ${h}" fill="none" aria-hidden="true">`;
    return [open, ...paths, `${indent}</svg>`];
  }

  /**
   * Contenido de los slots de una instancia que se exporta como llamada (spec 030 · D5): con `children`, como
   * hijos de la llamada; con props con nombre, `cuerpo={<>…</>}`. Cada capa sale con el layout de su frame slot y
   * los modos de su sitio. Un slot sin contenido no pasa la prop; los huérfanos no se exportan.
   */
  slotFill(inst: JavNode, comp: JavNode, spec: ComponentSpec, indent: string, modes: ThemeModes, inLink: boolean): { props: string[]; children: string | null } {
    const props: string[] = [];
    let children: string | null = null;
    if (!spec.slotProps.size) return { props, children };
    const { bySlot } = slotContent(this.doc, inst);
    for (const [slotId, prop] of spec.slotProps) {
      const items = bySlot.get(slotId) ?? [];
      const path = items.length ? pathToSlot(comp, slotId) : null;
      if (!path) continue;
      const site = slotSite(this.doc, path, modes);
      const inner = indent + (prop === "children" ? "  " : "    ");
      const jsx = items.map((k) => this.node(k, parentLayoutOf(site.slot), inner, undefined, site.modes, site.modes, inLink || site.inLink)).join("\n");
      if (prop === "children") children = jsx;
      else props.push(`${prop}={<>\n${jsx}\n${indent}  </>}`);
    }
    return { props, children };
  }

  /** Mientras se escribe un componente, sus frames slot → prop (lo lee `node`). */
  slotBinding: Map<string, string> | undefined;

  componentSource(spec: ComponentSpec): string {
    const connected = this.connectedComponent(spec);
    if (connected !== null) return connected;
    if (spec.model) return this.propComponentSource(spec, spec.model);
    const comp = locate(this.doc, spec.id)!.node;
    const compModes = applyTheme(this.doc, defaultModes(this.doc), comp.theme);
    this.b.modes = compModes;
    const defaults = this.b.box(comp, "standalone");
    const texts = new Map<string, string>();
    walk(comp.children ?? [], (n) => {
      if (n.type === "text") texts.set(n.id, n.text ?? "");
    });
    const params = [...spec.textProps].map(([childId, prop]) => {
      const text = texts.get(childId) ?? "";
      return { prop, def: JSON.stringify(text) };
    });
    // El `theme` de la raíz del componente vale en cualquier sitio donde se use: se marca siempre.
    const empty: ThemeModes = {};
    const themeMark = this.marks(applyTheme(this.doc, empty, comp.theme), empty);
    const mark = { dark: themeMark.dark, attrs: themeMark.attrs + this.layer(comp) };
    // La raíz combina sus clases propias con las de tamaño/posición que decide quien la usa.
    // Sin `relative`: la posición la decide la llamada (`absolute`, o `relative` en la llamada y por defecto).
    const rootClasses = [...this.b.intrinsic({ ...comp, reusable: false }, true), ...(mark.dark ? ["dark"] : [])];
    const paint = this.b.fill(comp);
    const rootClass = rootClasses.map(cleanClass).join(" ");
    // Un componente que es un grupo de máscara recorta igual que en el sitio (spec 023 · D8).
    const rootMask = comp.type === "group" && comp.visible !== false ? maskGroupCss(this.doc, comp, compModes) : null;
    const style = styleAttr(rootMask ? { ...(paint.style ?? {}), ...rootMask } : paint.style);
    const layers = (paint.layers ?? []).map((l) => `      <div aria-hidden className="${LAYER_CLASSES}"${styleAttr(l)} />`);
    this.slotBinding = spec.slotProps.size ? spec.slotProps : undefined;
    // Un grupo raíz coloca a sus hijos como un frame libre (sin cambios), pero su máscara sigue siendo invisible.
    const groupRoot = comp.type === "group";
    const root = this.rootTag(comp);
    const inner = [
      ...layers,
      ...(comp.children ?? []).map((k) => this.node(k, comp.layout ?? "none", "      ", spec.textProps, compModes, compModes, root.link, false, groupRoot)),
    ].join("\n");
    this.slotBinding = undefined;
    const slotNames = [...spec.slotProps.values()];
    const sig = [...params.map((p) => `${p.prop} = ${p.def}`), ...slotNames, `className = ${JSON.stringify(defaults.join(" "))}`].join(", ");
    const types = [...params.map((p) => `${p.prop}?: string`), ...slotNames.map((s) => `${s}?: ReactNode`), "className?: string"].join("; ");
    const open = `<${root.tag}${root.attrs} className={\`${rootClass} \${className}\`}${style}${mark.attrs}>`;
    const body = inner ? `    ${open}\n${inner}\n    </${root.tag}>` : `    <${root.tag}${root.attrs} className={\`${rootClass} \${className}\`}${style}${mark.attrs} />`;
    return `export function ${spec.fn}({ ${sig} }: { ${types} }) {\n  return (\n${body}\n  );\n}`;
  }

  connectedComponent(spec: ComponentSpec): string | null {
    if (this.responsive.ids.has(spec.id)) return null;
    const connection = codeConnectOf(this.doc, spec.id);
    if (!connection) return null;
    const comp = spec.model?.comps[0] ?? locate(this.doc, spec.id)!.node;
    if ((spec.model?.comps ?? [comp]).some(node => Object.keys(node.theme ?? {}).length > 0)) {
      this.warnings.add(`Code Connect: ${comp.name ?? comp.id} conserva el componente generado porque tiene temas propios no representables por el componente del repo.`);
      return null;
    }
    if ((spec.model?.comps ?? [comp]).some((c) => hasExplicitSemantics(this.doc, c))) {
      this.warnings.add(`Code Connect: ${comp.name ?? comp.id} conserva el componente generado porque tiene semántica, texto alternativo o enlaces explícitos que el componente del repo no recibe.`);
      return null;
    }
    const key = `${connection.module}\n${connection.export}`;
    const existing = this.repoImports.get(key);
    const alias = existing?.alias ?? this.uniqueName(`Repo${pascal(connection.export === "default" ? spec.fn : connection.export)}`);
    this.b.modes = applyTheme(this.doc, defaultModes(this.doc), comp.theme);
    const generated = connectedSource(this.doc, spec, alias, this.b.box(comp, "standalone"));
    if (generated.problem) {
      this.warnings.add(`Code Connect: ${comp.name ?? comp.id} conserva el componente generado: ${generated.problem}.`);
      return null;
    }
    this.repoImports.set(key, { connection, alias });
    return generated.source;
  }

  // ── Spec 031 · variantes y propiedades (la lógica pura está en reactProps.ts) ──

  /** Mientras se escribe la función de un componente con propiedades: su modelo y alias de intercambio (lo lee `node`). */
  propCtx: { model: PropModel; aliases: Map<string, string> } | undefined;

  /** Spec de un componente con variantes o propiedades (la de su conjunto si es variante); null si no tiene (sale como siempre). */
  propSpec(compId: string, register: boolean): ComponentSpec | null {
    const model = propModel(this.doc, compId);
    if (!model) return null;
    const key = model.setId ?? compId;
    const existing = this.specs.get(key);
    if (existing) return existing;
    const { textProps, slotProps } = reactBindings(this.doc, model.comps[0], model);
    const base: ComponentSpec = { id: key, fn: "", textProps, slotProps, model, ...(model.setId ? { setId: model.setId } : {}) };
    if (!register) return base;
    const spec: ComponentSpec = { ...base, fn: this.uniqueName(pascal(model.owner.name ?? model.owner.id)), swapAliases: new Map(), swapFns: new Map() };
    this.specs.set(key, spec);
    this.order.push(key);
    // El `default` de cada intercambio registra (y exporta) su función; el alias local no choca con ninguna.
    for (const def of model.props) {
      if (def.type !== "swap") continue;
      const target = swapDefault(this.doc, model.owner.id, def, this.swapCycle);
      const fn = target ? this.spec(target)?.fn : undefined;
      if (!fn) continue;
      spec.swapFns!.set(def.id, fn);
      spec.swapAliases!.set(def.id, swapAlias(pascal(def.id), this.names));
    }
    return spec;
  }

  /** Atributos de variantes y propiedades de una llamada (D9). */
  propCallAttrs(inst: JavNode, spec: ComponentSpec): string[] {
    const ready = new Set(spec.swapFns?.keys() ?? []);
    return propAttrs(this.doc, inst, spec.model!, ready, jsxAttr, (id) => this.spec(id)?.fn || null, this.swapCycle);
  }

  /**
   * Capa vinculada dentro de la función que se escribe: `{prop && (…)}` para una visibilidad, `<Alias className=… />`
   * para un intercambio. Una instancia anidada sin vínculo se escribe sin el contexto (sus capas son de su componente).
   * null: sigue el camino de siempre.
   */
  boundNode(node: JavNode, ctx: Context, indent: string, textBinding: Map<string, string> | undefined, modes: ThemeModes, from: ThemeModes, inLink: boolean, isolate: boolean, inGroupRoot: boolean): string | null {
    const { model, aliases } = this.propCtx!;
    const vis = model.boundVisible.get(node.id);
    const bind = node.bind && typeof node.bind === "object" ? node.bind : undefined;
    if (vis && bind && Object.hasOwn(bind, "visible")) {
      // La capa se escribe sin su `visible` propio: lo decide la prop.
      const { visible: _v, ...rest } = bind;
      const plain: JavNode = { ...node, visible: undefined, bind: rest };
      const inner = this.node(plain, ctx, indent + "  ", textBinding, modes, from, inLink, isolate, inGroupRoot);
      const trimmed = inner.trimStart();
      if (!trimmed.includes("\n")) return `${indent}{${vis.prop} && ${trimmed}}`;
      if (!trimmed.startsWith("{/*")) return `${indent}{${vis.prop} && (\n${inner}\n${indent})}`;
      // Comentario + elemento: dos nodos, en un fragmento.
      const nested = this.node(plain, ctx, indent + "    ", textBinding, modes, from, inLink, isolate, inGroupRoot);
      return `${indent}{${vis.prop} && (\n${indent}  <>\n${nested}\n${indent}  </>\n${indent})}`;
    }
    if (node.type !== "instance") return null;
    const swap = model.boundSwap.get(node.id);
    const alias = swap ? aliases.get(swap.prop) : undefined;
    // Dentro de un enlace el intercambio no puede ser dinámico: cualquier componente elegido podría abrir su
    // propio `<a>`. La función lo escribe fijo (el del diseño) y las instancias no la llaman (`unsafeSwaps`).
    const unsafe = alias !== undefined && (inLink || swapMetadata(node));
    if (unsafe) this.warnings.add(`Accesibilidad: la propiedad de intercambio «${swap!.prop}» ${inLink ? "queda dentro de un enlace" : "lleva semántica, texto alternativo o enlace propios"}: en la función del componente no tiene efecto (usa el componente del diseño, con sus metadatos) y sus instancias se exportan expandidas con el valor elegido.`);
    if (alias && !unsafe) {
      const own = node.ref ? locate(this.doc, node.ref)?.node : undefined;
      const def = model.props.find((p) => p.id === swap!.prop);
      const comp = own?.reusable ? own : def ? locate(this.doc, String(def.default))?.node : undefined;
      if (comp) {
        const sized = { ...comp, x: node.x, y: node.y, width: node.width ?? comp.width, height: node.height ?? comp.height, absolute: node.absolute, minWidth: node.minWidth ?? comp.minWidth, maxWidth: node.maxWidth ?? comp.maxWidth, minHeight: node.minHeight ?? comp.minHeight, maxHeight: node.maxHeight ?? comp.maxHeight };
        this.b.modes = modes;
        const box = this.b.box(sized, ctx);
        if (needsPosition(this.b, comp) && !box.includes("absolute") && !box.includes("relative")) box.push("relative");
        return `${indent}<${alias} ${attr(box)} />`;
      }
    }
    const saved = this.propCtx;
    this.propCtx = undefined;
    try {
      return this.node(node, ctx, indent, textBinding, modes, from, inLink, isolate, inGroupRoot);
    } finally {
      this.propCtx = saved;
    }
  }

  /** Raíz JSX de un componente (o variante) dentro de su función; en un conjunto, `className ?? "<su caja>"`. */
  variantRoot(comp: JavNode, textBinding: Map<string, string>, inSet: boolean): { body: string; defaults: string[] } {
    const compModes = applyTheme(this.doc, defaultModes(this.doc), comp.theme);
    this.b.modes = compModes;
    const defaults = this.b.box(comp, "standalone");
    const empty: ThemeModes = {};
    const themeMark = this.marks(applyTheme(this.doc, empty, comp.theme), empty);
    const mark = { dark: themeMark.dark, attrs: themeMark.attrs + this.layer(comp) };
    const rootClasses = [...this.b.intrinsic({ ...comp, reusable: false }, true), ...(mark.dark ? ["dark"] : [])];
    const paint = this.b.fill(comp);
    const rootClass = rootClasses.map(cleanClass).join(" ");
    const rootMask = comp.type === "group" && comp.visible !== false ? maskGroupCss(this.doc, comp, compModes) : null;
    const style = styleAttr(rootMask ? { ...(paint.style ?? {}), ...rootMask } : paint.style);
    const layers = (paint.layers ?? []).map((l) => `      <div aria-hidden className="${LAYER_CLASSES}"${styleAttr(l)} />`);
    const groupRoot = comp.type === "group";
    const root = this.rootTag(comp);
    const inner = [
      ...layers,
      ...(comp.children ?? []).map((k) => this.node(k, comp.layout ?? "none", "      ", textBinding, compModes, compModes, root.link, false, groupRoot)),
    ].join("\n");
    const cls = inSet ? `\${className ?? ${JSON.stringify(defaults.join(" "))}}` : "\${className}";
    const open = `<${root.tag}${root.attrs} className={\`${rootClass} ${cls}\`}${style}${mark.attrs}`;
    const body = inner ? `    ${open}>\n${inner}\n    </${root.tag}>` : `    ${open} />`;
    return { body, defaults };
  }

  /** Función de un componente con propiedades o de un conjunto de variantes (D9). */
  propComponentSource(spec: ComponentSpec, model: PropModel): string {
    const aliases = spec.swapAliases ?? new Map<string, string>();
    const { sig, types } = propParams(model, aliases, spec.swapFns ?? new Map());
    const textBinding = new Map(spec.textProps);
    for (const [id, b] of model.boundText) textBinding.set(id, b.prop);
    const slotNames = [...new Set(spec.slotProps.values())];
    const saved = { ctx: this.propCtx, slots: this.slotBinding };
    this.propCtx = { model, aliases };
    this.slotBinding = spec.slotProps.size ? spec.slotProps : undefined;
    try {
      if (model.setId) {
        const branches = model.variants.slice(1).map((v) => {
          const { body } = this.variantRoot(locate(this.doc, v.id)!.node, textBinding, true);
          return `  if (${variantCondition(model.axes, v.values)}) return (\n${body}\n  );\n`;
        });
        const { body } = this.variantRoot(model.comps[0], textBinding, true);
        const allSig = [...sig, ...slotNames, "className"].join(", ");
        const allTypes = [...types, ...slotNames.map((s) => `${s}?: ReactNode`), "className?: string"].join("; ");
        return `export function ${spec.fn}({ ${allSig} }: { ${allTypes} }) {\n${branches.join("")}  return (\n${body}\n  );\n}`;
      }
      const comp = model.comps[0];
      const texts = new Map<string, string>();
      walk(comp.children ?? [], (n) => {
        if (n.type === "text") texts.set(n.id, n.text ?? "");
      });
      const auto = [...spec.textProps].map(([childId, prop]) => ({ prop, def: JSON.stringify(texts.get(childId) ?? "") }));
      const { body, defaults } = this.variantRoot(comp, textBinding, false);
      const allSig = [...auto.map((p) => `${p.prop} = ${p.def}`), ...sig, ...slotNames, `className = ${JSON.stringify(defaults.join(" "))}`].join(", ");
      const allTypes = [...auto.map((p) => `${p.prop}?: string`), ...types, ...slotNames.map((s) => `${s}?: ReactNode`), "className?: string"].join("; ");
      return `export function ${spec.fn}({ ${allSig} }: { ${allTypes} }) {\n  return (\n${body}\n  );\n}`;
    } finally {
      this.propCtx = saved.ctx;
      this.slotBinding = saved.slots;
    }
  }
}

/** ¿La raíz de un componente tiene que ser bloque contenedor? Frame libre, capas de relleno o hijos `absolute`. */
function needsPosition(b: Builder, comp: JavNode): boolean {
  return (comp.type === "frame" && (comp.layout ?? "none") === "none") || !!b.fill(comp).layers || hasAbsoluteChild(comp);
}

/** ¿Algún hijo directo sale del flujo de su auto layout? (Solo cuenta en frames con layout.) */
function hasAbsoluteChild(node: JavNode): boolean {
  return node.type === "frame" && (node.layout ?? "none") !== "none" && (node.children ?? []).some((k) => k.absolute === true);
}

export const themeFileName = (doc: JavDocument) => `${slug(doc.name) || "jav"}.theme.css`;

/** Modo de escritura y documento a exportar según las opciones del panel Código (sin opciones: lo de siempre). */
function prepared(doc: JavDocument, options: Partial<CodeOptions> | undefined, html: boolean): { doc: JavDocument; source: JavDocument; mode: GenMode } {
  const source = options?.assets === false ? externalizeImages(doc).doc : doc;
  const projected = prepareResponsiveExport(source).doc;
  const layers = options?.layerAttrs ?? "none";
  return { doc: projected, source, mode: html || layers !== "none" ? { html, layers } : JSX_MODE };
}

/** Cuerpo JSX de una raíz exportada: hereda los modos de su sitio y aísla la fusión dentro de lo exportado (D7). */
function rootBody(g: Generator, doc: JavDocument, root: JavNode, indent: string): string {
  // La raíz hereda los modos de su sitio en el documento y marca los que difieren de los predeterminados:
  // exportar el hijo de un frame oscuro lo exporta en oscuro.
  // El contenido de un slot hereda los de su frame slot expandido (`inst/slot`), no los de la instancia (spec 030).
  const found = locate(doc, root.id);
  const host = slotHostId(doc, root.id);
  const inherited = host ? modesAt(doc, host) : found?.parent ? modesAt(doc, found.parent.id) : defaultModes(doc);
  const isolate = usesBlend(doc, root);
  return g.node({ ...root, x: undefined, y: undefined }, "standalone", indent, undefined, inherited, defaultModes(doc), false, isolate);
}

/** Imports y componentes Jav que la generación fue registrando (los componentes pueden usar otros: hasta que no salgan nuevos). */
function sharedSource(g: Generator): { imports: string; components: string; tail: string } {
  const sources = new Map<string, string>();
  for (let i = 0; i < g.order.length; i++) sources.set(g.order[i], g.componentSource(g.specs.get(g.order[i])!));
  const reactTypes = reactTypeImport(
    g.order.some((id) => g.specs.get(id)!.slotProps.size > 0),
    g.order.some((id) => (g.specs.get(id)!.swapAliases?.size ?? 0) > 0),
  );
  const icons = g.b.icons.size ? `import { ${[...g.b.icons].sort().join(", ")} } from "lucide-react";\n` : "";
  const repo = [...g.repoImports.values()].map(({ connection, alias }) => connectedImport(connection, alias)).join("");
  const textImport = g.hasPathText ? 'import { useId } from "react";\n' : "";
  const textTail = g.hasPathText ? PATH_TEXT_COMPONENT : "";
  assertIconGlyphs(g.iconUse);
  if (!g.phosphor.size && !g.material.size) {
    const imports = textImport || reactTypes || icons || repo ? `${textImport}${reactTypes}${icons}${repo}\n` : "";
    return { imports, components: g.order.map((id) => sources.get(id)).join("\n\n"), tail: textTail };
  }
  // Spec 033 · D9: `SVGProps` para las funciones Material, imports de Phosphor ordenados y las funciones al final.
  const types = g.material.size ? withSvgProps(reactTypes) : reactTypes;
  const phosphor = g.phosphor.size
    ? `import { ${[...g.phosphor].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([exp, local]) => (exp === local ? exp : `${exp} as ${local}`)).join(", ")} } from "@phosphor-icons/react";\n`
    : "";
  const imports = `${textImport}${types}${icons}${phosphor}${repo}\n`;
  const material = [...g.material.values()].sort((a, b) => (a.fn < b.fn ? -1 : a.fn > b.fn ? 1 : 0));
  const tail = material.length ? `\n${MATERIAL_ATTRIBUTION}\n${material.map((m) => materialSource(m.fn, m.glyph)).join("\n\n")}\n` : "";
  return { imports, components: g.order.map((id) => sources.get(id)).join("\n\n"), tail: tail + textTail };
}

/** Línea de atribución sobre las funciones Material del final del `.tsx` (spec 033 · D9). */
const MATERIAL_ATTRIBUTION = "// Material Symbols Outlined (Google, Apache-2.0): trazados en línea, sin dependencia.";

/** `import type { … } from "react"` con `SVGProps` (lo crea si no había). */
function withSvgProps(reactTypes: string): string {
  if (!reactTypes) return `import type { SVGProps } from "react";\n`;
  return reactTypes.replace(/ \} from "react";\n$/, `, SVGProps } from "react";\n`);
}

/** Función en línea de un icono Material: los `d` del catálogo (casan ICON_PATH_PATTERN) como literal JSX. */
function materialSource(fn: string, glyph: IconGlyph): string {
  const paths = glyph.paths.filter((d) => ICON_PATH_PATTERN.test(d)).map((d) => `      <path d=${JSON.stringify(d)} />`);
  return (
    `function ${fn}(props: SVGProps<SVGSVGElement>) {\n  return (\n` +
    `    <svg viewBox=${JSON.stringify(glyph.viewBox)} fill="currentColor" aria-hidden="true" {...props}>\n${paths.join("\n")}\n    </svg>\n  );\n}`
  );
}

/** Los avisos viajan también en el archivo: las descargas directas no tienen un panel donde mostrarlos. */
function warningComments(warnings: Iterable<string>): string {
  return [...warnings].map(warning=>`// Aviso: ${warning.replace(/[\r\n\u2028\u2029]/g,' ')}\n`).join('');
}

function warnResponsiveConnections(g: Generator, source: JavDocument, ids: string[]) {
  const seen = new Set<string>();
  const visit = (node: JavNode) => {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    if (codeConnectOf(source, node.id)) g.warnings.add(`Code Connect: ${node.name ?? node.id} conserva el diseño visual responsive; los perfiles no se transfieren al componente del repositorio.`);
    if (node.type === "instance" && node.ref) {
      const component = locate(source, node.ref)?.node;
      if (component) visit(component);
    }
    node.children?.forEach(visit);
  };
  for (const id of ids) {
    if (!responsiveRoot(source, id)) continue;
    const node = locate(source, id)?.node ?? locate(source, id.split("/")[0]!)?.node;
    if (node) visit(node);
  }
}

export function exportReact(doc: JavDocument, nodeId: string, options?: Partial<CodeOptions>, icons?: IconResolver): ReactExport {
  const p = prepared(doc, options, false);
  const found = locate(p.doc, nodeId);
  if (!found) throw new Error(`nodo "${nodeId}" no existe`);
  const responsive = responsiveTailwind(p.source,[nodeId]);
  const g = new Generator(p.doc, p.mode, icons, responsive);
  warnResponsiveConnections(g, p.source, [nodeId]);
  const root = found.node;
  const name = g.uniqueName(pascal(root.name ?? root.id));
  const body = rootBody(g, p.doc, root, "    ");
  const { imports, components, tail } = sharedSource(g);
  const tsx =
    `// Generado por Jav Design · ${commentSafe(doc.name)} · ${commentSafe(root.name ?? root.id)}\n` +
    `// Estilos: Tailwind CSS v4. Importa ${themeFileName(doc)} en tu CSS global, después de @import "tailwindcss".\n` +
    imports +
    (components ? `${components}\n\n` : "") +
    `export function ${name}() {\n  return (\n${body}\n  );\n}\n` +
    tail;
  return { name, tsx: warningComments(g.warnings)+tsx, css: themeCss(p.source) + responsive.css, themeFile: themeFileName(doc), fonts: { googleHref: documentGoogleHref(p.source) }, warnings: [...g.warnings] };
}

/** Columna de las raíces de una página (D4): en flujo, arriba a la izquierda, con aire entre pantallas. */
const STACK_CLASSES = ["flex", "flex-col", "items-start", "gap-10"];

/**
 * Varios frames o una página en un único `.tsx` (spec 028 · D4): los componentes Jav se escriben una sola vez y
 * cada raíz es su propia función exportada (nombres únicos). Con `{ page }`, además una función con el nombre de
 * la página que las pinta en columna, en el orden del canvas (de arriba abajo y de izquierda a derecha).
 */
export function exportReactMany(doc: JavDocument, target: CodeTarget, options?: Partial<CodeOptions>, icons?: IconResolver): ReactExport {
  const p = prepared(doc, options, false);
  const { roots, page } = codeRoots(p.doc, target);
  const responsive = responsiveTailwind(p.source, "ids" in target?target.ids:codeRoots(p.source,target).roots.map(r=>r.node.id));
  const g = new Generator(p.doc, p.mode, icons, responsive);
  warnResponsiveConnections(g, p.source, "ids" in target ? target.ids : codeRoots(p.source, target).roots.map(r => r.node.id));
  // Nombres de las raíces (y de la página) antes que los de los componentes, como en `exportReact`.
  const named = roots.map((r) => ({ node: r.node, fn: g.uniqueName(pascal(r.node.name ?? r.node.id)) }));
  const pageFn = page ? g.uniqueName(pascal(page.name)) : null;
  const bodies = named.map((r) => ({ ...r, body: rootBody(g, p.doc, r.node, "    ") }));
  const { imports, components, tail } = sharedSource(g);
  const functions = bodies.map((r) => `export function ${r.fn}() {\n  return (\n${r.body}\n  );\n}\n`);
  if (page && pageFn) {
    const order = [...named].sort((a, b) => (a.node.y ?? 0) - (b.node.y ?? 0) || (a.node.x ?? 0) - (b.node.x ?? 0));
    const calls = order.map((r) => `      <${r.fn} />`).join("\n");
    functions.push(`export function ${pageFn}() {\n  return (\n    <div className="${STACK_CLASSES.join(" ")}">\n${calls}\n    </div>\n  );\n}\n`);
  }
  const what = page ? `página ${commentSafe(page.name)}` : named.map((r) => commentSafe(r.node.name ?? r.node.id)).join(", ");
  const tsx =
    `// Generado por Jav Design · ${commentSafe(doc.name)} · ${commentSafe(what)}\n` +
    `// Estilos: Tailwind CSS v4. Importa ${themeFileName(doc)} en tu CSS global, después de @import "tailwindcss".\n` +
    imports +
    (components ? `${components}\n\n` : "") +
    functions.join("\n") +
    tail;
  const name = pageFn ?? named[0].fn;
  return { name, tsx: warningComments(g.warnings)+tsx, css: themeCss(p.source) + responsive.css, themeFile: themeFileName(doc), fonts: { googleHref: documentGoogleHref(p.source) }, warnings: [...g.warnings] };
}

/** Tailwind v4 para el navegador (versión y archivo fijos): compila las clases del HTML y el `@theme` en el propio navegador. */
export const TAILWIND_BROWSER_CDN = "https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.1.11/dist/index.global.js";
/**
 * SRI del archivo exacto (el mismo en jsDelivr y unpkg): si el CDN sirviera otra cosa, el navegador no lo ejecuta.
 * Recalcúlalo al cambiar de versión, como LUCIDE_SRI en exportHtml.ts.
 */
const TAILWIND_BROWSER_SRI = "sha384-XXN6/S6yXj8EpXnBTw3JGR9ZM+hixGxFCLYn0FHtg9cWh0ziKmAgTPEhecbCDOmj";

/** CSS dentro de `<style>`: un `</style` (p. ej. en el nombre del documento, que va a un comentario) no lo cierra. */
const styleSafe = (css: string) => css.replace(/<\/(style)/gi, "<\\/$1");

/**
 * HTML + Tailwind (spec 028 · D2): el mismo generador de clases que el TSX, en modo HTML. `fullDocument`: documento
 * con el script de Tailwind para el navegador, el `@theme` en `<style type="text/tailwindcss">`, fuentes y Lucide;
 * si no, solo el marcado (el tema va aparte, en `css`). Varias raíces o una página: en columna, una tras otra.
 */
export function exportHtmlTailwind(doc: JavDocument, target: CodeTarget, options?: Partial<CodeOptions>, icons?: IconResolver): { html: string; css: string } {
  const p = prepared(doc, options, true);
  const { roots, page } = codeRoots(p.doc, target);
  const responsive = responsiveTailwind(p.source, "ids" in target?target.ids:codeRoots(p.source,target).roots.map(r=>r.node.id));
  const g = new Generator(p.doc, p.mode, icons, responsive);
  const full = options?.fullDocument === true;
  const single = roots.length === 1 && !page;
  const indent = full ? (single ? "    " : "      ") : single ? "" : "  ";
  const bodies = roots.map((r) => rootBody(g, p.doc, r.node, indent));
  assertIconGlyphs(g.iconUse);
  const markup = single ? bodies[0] : `${full ? "    " : ""}<div class="${STACK_CLASSES.join(" ")}">\n${bodies.join("\n")}\n${full ? "    " : ""}</div>`;
  const css = themeCss(p.source) + responsive.css;
  if (!full) return { html: `${markup}\n`, css };
  const head = [
    iconAttribution(g.iconUse.used),
    fontHead(p.source, roots),
    `  <script src="${TAILWIND_BROWSER_CDN}" integrity="${TAILWIND_BROWSER_SRI}" crossorigin="anonymous"></script>`,
    `  <style type="text/tailwindcss">\n${styleSafe(css)}  </style>`,
  ].filter(Boolean).join("\n");
  const title = page ? `${doc.name} · ${page.name}` : doc.name;
  const background = roots[0].background ?? DEFAULT_PAGE_BACKGROUND;
  return { html: htmlDocument(title, head, background, 'class="relative min-h-screen"', markup), css };
}

export { pascal as componentName };
