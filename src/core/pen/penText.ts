/**
 * Textos y notas de Pen → `text` de Jav (spec 064 · constructor 3). Puro.
 *
 * Contrato: `penTextProps` devuelve las props de texto (tipo, contenido, estilo, ancho/alto según `textGrowth`) y
 * el orquestador las fusiona con posición, opacidad y giro. El color sale de la capa de ARRIBA del `fill`.
 * Un `text` de Jav tiene un solo estilo; la familia se busca en el catálogo de Google (`figFont`) o Inter con aviso.
 */
import { figFont } from "../figma/figText.ts";
import { NOTE_INK, NOTE_PADDING, NOTE_SIZE } from "../library/stickyNote.ts";
import { isSafeHref } from "../model/safe.ts";
import type { NodeInput } from "../model/schema.ts";
import type { Size } from "../model/types.ts";
import { oneLine } from "../model/text.ts";
import { flatColors } from "./penPaints.ts";
import { isObj, num, penBool, penColor, penNum, penStr, penValue, str, type PenCtx, type PenObj } from "./penShared.ts";

export const MAX_PEN_TEXT_CHARS = 20_000;

/** Avisos propios del texto (se agrupan por texto exacto). */
export const PEN_TEXT_WARN = {
  justify: "Texto justificado: Jav no justifica, se alineó a la izquierda.",
  decoration: "Texto subrayado y tachado a la vez: Jav admite uno; se dejó el subrayado.",
  strokeEffects: "El trazo y los efectos de los textos no se traducen (en Jav serían de la caja, no de las letras).",
  href: "Un enlace de texto no es seguro (solo http(s), mailto, tel, #ancla o ruta) y se quitó.",
  spans: "Texto con estilos por tramos: se unió con el estilo del texto.",
  gradient: "Texto con degradado: Jav pinta el texto de un color, se usó el color medio del degradado.",
} as const;

/** Color de un texto que en Pen no pinta nada (todas las capas apagadas, solo imagen o shader). */
export const PEN_TEXT_INVISIBLE = "#00000000";
/** Tope del espaciado entre letras (px): un valor hostil de 1e9 no debe llegar al render. */
const MAX_LETTER_SPACING = 1000;

/**
 * Interlineado propio de la fuente (`line-height: normal` = ascendente + descendente + hueco de línea de su tabla
 * `hhea`, entre el tamaño), que es lo que usa Pen cuando el texto no trae `lineHeight`. Medido en Chrome con los
 * archivos de Google Fonts; Jav, sin `lineHeight`, pinta 1,4: por eso se escribe explícito.
 */
const FONT_LINE_HEIGHT: Readonly<Record<string, number>> = {
  "inter": 1.21, "inter tight": 1.21, "geist": 1.3, "geist mono": 1.3, "roboto": 1.172, "open sans": 1.362,
  "montserrat": 1.219, "poppins": 1.5, "lato": 1.2, "dm sans": 1.302, "dm mono": 1.302, "manrope": 1.366,
  "plus jakarta sans": 1.26, "nunito sans": 1.364, "nunito": 1.364, "work sans": 1.173, "ibm plex sans": 1.3,
  "ibm plex mono": 1.3, "ibm plex serif": 1.3, "source sans 3": 1.424, "source serif 4": 1.371, "source code pro": 1.257,
  "space grotesk": 1.276, "space mono": 1.481, "outfit": 1.26, "figtree": 1.2, "urbanist": 1.2, "raleway": 1.174,
  "playfair display": 1.333, "merriweather": 1.257, "roboto mono": 1.319, "roboto slab": 1.319, "roboto condensed": 1.172,
  "jetbrains mono": 1.32, "fira code": 1.312, "fira sans": 1.2, "instrument serif": 1.3, "instrument sans": 1.22,
  "schibsted grotesk": 1.235, "noto sans": 1.362, "noto serif": 1.362, "rubik": 1.185, "sora": 1.26, "lexend": 1.25,
  "onest": 1.275, "albert sans": 1.2, "be vietnam pro": 1.265, "hanken grotesk": 1.303, "archivo": 1.088, "barlow": 1.2,
  "mulish": 1.255, "quicksand": 1.25, "karla": 1.169, "pt sans": 1.294, "pt serif": 1.325, "oswald": 1.482, "lora": 1.28,
  "eb garamond": 1.305, "cormorant garamond": 1.211, "libre baskerville": 1.24, "bricolage grotesque": 1.2,
  "red hat display": 1.323, "red hat text": 1.323, "public sans": 1.175, "josefin sans": 1, "cabin": 1.215, "ubuntu": 1.149,
  "epilogue": 1.025, "syne": 1.2, "fraunces": 1.233, "newsreader": 1, "literata": 1.485, "crimson pro": 1.111,
  "libre franklin": 1.212, "chivo": 1.19, "kanit": 1.495, "heebo": 1.469, "assistant": 1.308, "titillium web": 1.521,
  "mona sans": 1.41, "atkinson hyperlegible": 1.24, "lexend deca": 1.25, "golos text": 1.2, "commissioner": 1.223,
  "overpass": 1.266, "exo 2": 1.2, "spline sans": 1.2, "young serif": 1.412, "bebas neue": 1.2, "anton": 1.505,
  "dancing script": 1.2, "lobster": 1.25, "pacifico": 1.756, "caveat": 1.26, "zen maru gothic": 1.448, "google sans": 1.252,
};
/** Familia por defecto de Pen y de Jav. */
const DEFAULT_FAMILY = "Inter";
/** Familias sin medir: el `normal` más habitual de las sans de Google. */
const FALLBACK_LINE_HEIGHT = 1.2;

/** Interlineado `normal` de una familia (multiplicador), con respaldo 1,2 para las que no están en la tabla. */
export function penFontLineHeight(family: string | undefined): number {
  const key = (family ?? DEFAULT_FAMILY).trim().toLowerCase();
  return Object.hasOwn(FONT_LINE_HEIGHT, key) ? FONT_LINE_HEIGHT[key]! : FALLBACK_LINE_HEIGHT;
}

/** Nombres de peso que Pen (y CSS) aceptan además de los números. */
const WEIGHT_NAMES: Readonly<Record<string, number>> = {
  thin: 100, hairline: 100, extralight: 200, ultralight: 200, light: 300, normal: 400, regular: 400, book: 400,
  medium: 500, semibold: 600, demibold: 600, bold: 700, extrabold: 800, ultrabold: 800, black: 900, heavy: 900,
};

/** `"600"`, `"bold"`, `"semi-bold"`, `600` → peso numérico 1–1000 redondeado (lo que admite CSS). */
export function penFontWeight(v: unknown, ctx: PenCtx): number | undefined {
  const r = penValue(v, ctx);
  if (typeof r === "string") {
    const s = r.trim().toLowerCase();
    if (s.length > 24) return undefined;
    const key = s.replace(/[\s_-]/g, "");
    if (Object.hasOwn(WEIGHT_NAMES, key)) return WEIGHT_NAMES[key];
  }
  const n = typeof r === "string" ? num(Number(r.trim() || "x")) : num(r);
  return typeof n === "number" && n >= 1 && n <= 1000 ? Math.round(n) : undefined;
}

/** Contenido (texto o tramos con `content`) → texto plano acotado. */
export function penTextContent(v: unknown, ctx: PenCtx): string {
  // En Pen también son textos literales «$», «$25k» y «$3.57M de $3.52M».
  const s = typeof v === "string" && v.startsWith("$") && !ctx.vars?.vars.has(v.slice(1)) ? v : penStr(v, ctx);
  if (s !== undefined) return s.slice(0, MAX_PEN_TEXT_CHARS);
  if (!Array.isArray(v)) return "";
  // Texto con estilos por tramos: se une el contenido (Jav tiene un estilo por texto).
  ctx.warn(PEN_TEXT_WARN.spans);
  let out = "";
  for (const r of v.slice(0, 2000)) {
    if (isObj(r)) out += str(r.content) ?? "";
    if (out.length >= MAX_PEN_TEXT_CHARS) break;
  }
  return out.slice(0, MAX_PEN_TEXT_CHARS);
}

/**
 * ¿El `fill` está pero no pinta (capas apagadas, imágenes o shaders)? Una variable sin resolver NO cuenta: no se
 * sabe su color y es mejor el de Jav que esconder el texto.
 */
function paintsNothing(fill: unknown): boolean {
  if (fill === undefined) return false;
  const list = Array.isArray(fill) ? fill.slice(0, 64) : [fill];
  return list.every((p) => isObj(p) && (p.enabled === false || p.type === "image" || p.type === "shader"));
}

/** Props que escribe `penTextProps` (además de `type: "text"`). */
export type PenTextProps = Pick<
  NodeInput,
  "type" | "text" | "color" | "fontFamily" | "fontSize" | "fontWeight" | "fontStyle" | "lineHeight" | "letterSpacing"
  | "textAlign" | "verticalAlign" | "textDecoration" | "href" | "width" | "height"
>;

/** Familia de Pen → familia de Jav (catálogo o Inter con aviso) y el interlineado `normal` de la ORIGINAL. */
function penFamily(raw: PenObj, ctx: PenCtx): { family?: string; normal: number } {
  const family = penStr(raw.fontFamily, ctx)?.trim();
  if (!family) return { normal: penFontLineHeight(undefined) };
  // `figFont` recorre el catálogo con las familias que no conoce: una vez por familia y pegado.
  const cut = family.slice(0, 200);
  let f = ctx.memo.fonts.get(cut);
  if (!f) {
    f = figFont(cut);
    ctx.memo.fonts.set(cut, f);
  }
  if (f.substituted) ctx.warn(`La fuente «${oneLine(family, 40)}» no está en el catálogo: se usó ${f.family}.`);
  // La altura de la caja en Pen sale de la fuente original; si no está medida, de la que pinta Jav.
  const key = family.toLowerCase();
  const normal = Object.hasOwn(FONT_LINE_HEIGHT, key) ? FONT_LINE_HEIGHT[key]! : penFontLineHeight(f.family);
  return { family: f.family, normal };
}

/**
 * Nodo `text` de Pen → props de texto de Jav. `w`/`h` vienen de `penLayout.penBoxSize`.
 * `textGrowth` manda sobre el tamaño: sin él (= `auto`) abraza y no salta de línea (width/height se ignoran);
 * `fixed-width`: ancho fijo (o fill) que salta de línea y alto que crece; `fixed-width-height`: los dos fijos.
 */
export function penTextProps(raw: PenObj, w: Size | undefined, h: Size | undefined, ctx: PenCtx): PenTextProps {
  const out: PenTextProps = { type: "text", text: penTextContent(raw.content, ctx) };
  // El color es la capa de ARRIBA; si hay `fill` pero ninguna capa da color, en Pen el texto no se ve.
  const top = flatColors(raw.fill, ctx)[0];
  if (top) {
    out.color = top.color;
    if (top.approx) ctx.warn(PEN_TEXT_WARN.gradient);
  } else if (paintsNothing(raw.fill)) out.color = PEN_TEXT_INVISIBLE;
  const { family, normal } = penFamily(raw, ctx);
  if (family) out.fontFamily = family;
  const size = penNum(raw.fontSize, ctx);
  if (size !== undefined && size > 0) out.fontSize = Math.min(size, 2000);
  const fw = penFontWeight(raw.fontWeight, ctx);
  if (fw) out.fontWeight = fw;
  if (penStr(raw.fontStyle, ctx) === "italic") out.fontStyle = "italic";
  // Sin `lineHeight`, el de la fuente (Jav pintaría 1,4 y cada texto saldría más alto que en Pen).
  const lh = penNum(raw.lineHeight, ctx);
  out.lineHeight = lh !== undefined && lh > 0 ? Math.min(lh, 100) : normal;
  const ls = penNum(raw.letterSpacing, ctx);
  if (ls) out.letterSpacing = Math.min(MAX_LETTER_SPACING, Math.max(-MAX_LETTER_SPACING, ls));
  const align = penStr(raw.textAlign, ctx);
  if (align === "center" || align === "right") out.textAlign = align;
  else if (align === "justify") ctx.warn(PEN_TEXT_WARN.justify);
  const va = penStr(raw.textAlignVertical, ctx);
  if (va === "middle" || va === "bottom") out.verticalAlign = va;
  const under = penBool(raw.underline, ctx) === true, strike = penBool(raw.strikethrough, ctx) === true;
  if (under) out.textDecoration = "underline";
  else if (strike) out.textDecoration = "line-through";
  if (under && strike) ctx.warn(PEN_TEXT_WARN.decoration);
  const href = str(raw.href)?.trim();
  if (href && isSafeHref(href)) out.href = href;
  else if (href) ctx.warn(PEN_TEXT_WARN.href);
  if (raw.stroke !== undefined || raw.effect !== undefined) ctx.warn(PEN_TEXT_WARN.strokeEffects);
  const growth = penStr(raw.textGrowth, ctx);
  const fixedW = growth === "fixed-width" || growth === "fixed-width-height";
  // Un ancho fijo sin valor (o `fit_content`) vuelve a abrazar: Jav no tiene «salta de línea sin ancho».
  out.width = fixedW && w !== undefined ? w : "hug";
  out.height = growth === "fixed-width-height" && h !== undefined && out.width !== "hug" ? h : "hug";
  return out;
}

/**
 * Nota de Pen → nota adhesiva de Jav: frame `note: true` con el color de la nota (o #FEE484) y su texto dentro,
 * que ocupa el ancho y crece hacia abajo (como las notas del editor). Tamaño por defecto `NOTE_SIZE`.
 */
export function penNote(raw: PenObj, ctx: PenCtx): NodeInput | null {
  const size = (v: unknown) => {
    const n = penNum(v, ctx);
    return n !== undefined && n > 0 ? Math.min(n, 100_000) : NOTE_SIZE;
  };
  return {
    type: "frame",
    note: true,
    width: size(raw.width),
    height: size(raw.height),
    fill: penColor(raw.color, ctx) ?? "#FEE484",
    layout: "vertical",
    padding: NOTE_PADDING,
    children: [{ type: "text", name: "Texto", text: penTextContent(raw.content, ctx), width: "fill", lineHeight: penFontLineHeight(undefined), color: NOTE_INK }],
  };
}
