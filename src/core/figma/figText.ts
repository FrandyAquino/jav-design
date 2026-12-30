/**
 * Textos y fuentes de Figma → props de un `text` de Jav (spec 026 · D9a, T4). Puro.
 *
 * Un `text` de Jav tiene un solo estilo: con texto enriquecido se usa el del primer carácter (aviso
 * `multiStyleText`). La familia sale del catálogo de Google (exacta o la más cercana, distancia ≤ 2) o Inter
 * con aviso `fontSubstituted`: las fuentes no vienen en el `.fig`.
 */
import { closestFamily, googleFont } from "../render/googleFonts.ts";
import { isSafeFont } from "../model/safe.ts";
import type { NodeProps } from "../model/types.ts";
import { figTextColor, type PaintContext } from "./figPaints.ts";
import type { FigNode, FigNodeProps, FigTextStyle } from "./figTypes.ts";

export const MAX_TEXT_CHARS = 100_000;
export const FALLBACK_FONT = "Inter";

const round = (v: number, d = 2) => {
  const k = 10 ** d;
  return Math.round(v * k) / k || 0;
};

/** Familia → catálogo de Google exacto, el más cercano o Inter (`substituted: true` solo en este caso). */
export function figFont(family: string): { family: string; substituted: boolean } {
  const f = family.trim();
  if (!f) return { family: FALLBACK_FONT, substituted: false };
  const exact = googleFont(f);
  if (exact && isSafeFont(exact.family)) return { family: exact.family, substituted: false };
  const near = closestFamily(f);
  if (near && isSafeFont(near)) return { family: near, substituted: false };
  return { family: FALLBACK_FONT, substituted: true };
}

/** Peso por el nombre del estilo («SemiBold Italic» → 600). Los compuestos van antes que «Light»/«Bold». */
const WEIGHTS: [RegExp, number][] = [
  [/thin|hairline/, 100],
  [/extralight|ultralight/, 200],
  [/semibold|demibold/, 600],
  [/extrabold|ultrabold/, 800],
  [/black|heavy/, 900],
  [/light/, 300],
  [/medium/, 500],
  [/bold/, 700],
  [/regular|book|normal/, 400],
];

export function figFontWeight(style: string | undefined): number {
  const s = (style ?? "").toLowerCase().replace(/[\s_-]+/g, "");
  for (const [re, w] of WEIGHTS) if (re.test(s)) return w;
  return 400;
}

export const isItalicStyle = (style: string | undefined) => /italic|oblique/i.test(style ?? "");

/** Props de estilo de texto que pueden cambiar por tramo (para comparar y para fusionar con el del nodo). */
const STYLE_KEYS = [
  "fontName", "fontSize", "lineHeight", "letterSpacing", "textDecoration", "textCase", "fillPaints",
] as const satisfies readonly (keyof FigNodeProps)[];
type StyleKey = (typeof STYLE_KEYS)[number];
type TextStyle = Pick<FigNodeProps, StyleKey>;

function styleOf(base: FigNodeProps, override?: FigTextStyle): TextStyle {
  const out: TextStyle = {};
  for (const k of STYLE_KEYS) {
    const v = override && override[k] !== undefined ? override[k] : base[k];
    if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

/** Firma comparable de un estilo (los `Uint8Array` y objetos de Kiwi se serializan por valor). */
function signature(s: TextStyle): string {
  return JSON.stringify(s, (_k, v: unknown) => (v instanceof Uint8Array ? Array.from(v) : v));
}

/**
 * Estilo efectivo: el del nodo, o el del primer carácter si hay tramos con estilos distintos. Un id que no
 * está en `styleOverrideTable`, o cuyo override no cambia nada, vale como el del nodo.
 */
function effectiveStyle(node: FigNodeProps, warn: PaintContext["warn"]): TextStyle {
  const td = node.textData;
  const ids = td?.characterStyleIDs ?? [];
  const table = new Map<number, FigTextStyle>();
  for (const s of td?.styleOverrideTable ?? []) if (!table.has(s.styleID)) table.set(s.styleID, s);
  const baseStyle = styleOf(node);
  if (ids.length === 0 || table.size === 0) return baseStyle;
  const textLength = td?.characters.length ?? 0;
  const distinct = new Set<number>(ids);
  // Si la lista es más corta que el texto, el resto de caracteres usa el estilo 0 (el del nodo).
  if (ids.length < textLength) distinct.add(0);
  const sigs = new Set<string>();
  for (const id of distinct) sigs.add(signature(styleOf(node, table.get(id))));
  const first = styleOf(node, table.get(ids[0]!));
  if (sigs.size > 1) warn("multiStyleText");
  return first;
}

const CASE: Record<string, NonNullable<NodeProps["textTransform"]>> = { UPPER: "uppercase", LOWER: "lowercase", TITLE: "capitalize" };
const DECORATION: Record<string, NonNullable<NodeProps["textDecoration"]>> = { UNDERLINE: "underline", STRIKETHROUGH: "line-through" };
const V_ALIGN: Record<string, NonNullable<NodeProps["verticalAlign"]>> = { CENTER: "middle", BOTTOM: "bottom" };

/**
 * Props de un `text` desde un `TEXT` de Figma: `text`, tipografía, color, alineación, auto resize
 * (`width`/`height` como `"hug"` o el tamaño fijo del nodo) y `maxLines`. Sin `x`/`y`, `name` ni
 * transformaciones (los pone T3). Valores por defecto de Jav omitidos.
 */
export function figTextProps(node: FigNode | FigNodeProps, warn: PaintContext["warn"]): Partial<NodeProps> {
  const out: Partial<NodeProps> = {};
  let text = node.textData?.characters ?? "";
  if (text.length > MAX_TEXT_CHARS) {
    text = text.slice(0, MAX_TEXT_CHARS);
    const last = text.charCodeAt(text.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) text = text.slice(0, -1);
    warn("textTrimmed");
  }
  out.text = text;

  const style = effectiveStyle(node, warn);
  const family = style.fontName?.family ?? "";
  const font = figFont(family);
  if (font.substituted) warn("fontSubstituted", family);
  out.fontFamily = font.family;
  const fontSize = style.fontSize !== undefined && style.fontSize > 0 ? round(Math.min(style.fontSize, 10_000)) : 12;
  out.fontSize = fontSize;
  const weight = figFontWeight(style.fontName?.style);
  if (weight !== 400) out.fontWeight = weight;
  if (isItalicStyle(style.fontName?.style)) out.fontStyle = "italic";

  const lh = style.lineHeight;
  if (lh) {
    const units = lh.units ?? "RAW";
    const v = units === "PIXELS" ? lh.value / fontSize : units === "PERCENT" ? lh.value / 100 : units === "RAW" ? lh.value : NaN;
    // Un valor > 0 que redondea a 0 no pasaría `validateDocument` (lineHeight > 0): se omite.
    const r = Number.isFinite(v) && v > 0 ? round(Math.min(v, 100), 3) : 0;
    if (r > 0) out.lineHeight = r;
  }
  const ls = style.letterSpacing;
  if (ls) {
    const v = ls.units === "PERCENT" ? (ls.value * fontSize) / 100 : ls.units === "PIXELS" || ls.units === undefined ? ls.value : NaN;
    if (Number.isFinite(v) && v !== 0) out.letterSpacing = round(Math.max(-1000, Math.min(1000, v)));
  }

  const h = node.textAlignHorizontal;
  if (h === "CENTER") out.textAlign = "center";
  else if (h === "RIGHT") out.textAlign = "right";
  else if (h === "JUSTIFIED") out.textAlign = "justify";
  const va = V_ALIGN[node.textAlignVertical ?? ""];
  if (va) out.verticalAlign = va;

  const size = node.size;
  const fixed = (v: number | undefined) => (v !== undefined && v >= 0 ? round(v) : undefined);
  switch (node.textAutoResize) {
    case "WIDTH_AND_HEIGHT":
      out.width = "hug";
      out.height = "hug";
      break;
    case "HEIGHT": {
      const w = fixed(size?.x);
      if (w !== undefined) out.width = w;
      out.height = "hug";
      break;
    }
    default: {
      const w = fixed(size?.x), hh = fixed(size?.y);
      if (w !== undefined) out.width = w;
      if (hh !== undefined) out.height = hh;
    }
  }
  if (node.maxLines !== undefined && Number.isInteger(node.maxLines) && node.maxLines >= 1) out.maxLines = Math.min(20, node.maxLines);

  const tcase = CASE[style.textCase ?? ""];
  if (tcase) out.textTransform = tcase;
  const deco = DECORATION[style.textDecoration ?? ""];
  if (deco) out.textDecoration = deco;
  const color = figTextColor(style.fillPaints, warn);
  if (color) out.color = color;
  return out;
}
