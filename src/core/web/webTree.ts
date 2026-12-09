/**
 * Árbol que devuelve la extracción de una página web (spec 025 · D2) y su validación. Puro.
 *
 * Lo que llega es **dato hostil**: lo produce código que corre dentro de una página que no controlamos.
 * `parseWebTree` no copia nada tal cual: reconstruye cada objeto sin prototipo y solo con las claves que
 * conoce (`Object.hasOwn`, sin `__proto__`/`constructor`/`prototype`), recorre con una pila explícita (sin
 * recursión que una página profunda pueda desbordar), exige números finitos y acotados, pasa cada color
 * a hex (`cssColorToHex`) y lo comprueba con `isSafeColor`, y recorta textos, nodos, profundidad e índices.
 * Un nodo con forma inválida se descarta con su subárbol (cuenta en `counts.invalid`); solo una forma
 * global inválida (o una cadena > 4 MB) lanza `WebTreeError`.
 *
 * `v: 2` (spec 066 · D3) es una ampliación compatible con el mismo validador: campos opcionales `rot`,
 * `control`/`checked`/`accent`, `pad`, `arrow` y `secret`. En un árbol `v: 1` esas claves ni se leen: el resultado
 * es el de siempre.
 */
import { BLEND_MODES, GRADIENT_COLOR_SPACES, type BlendMode, type GradientPaint, type ImageFit, type StrokeStyle } from "../model/types.ts";
import { MAX_FILLS, MAX_IMAGE_FILLS, MAX_STOPS } from "../model/paints.ts";
import { isSafeColor, RESERVED_KEYS } from "../model/safe.ts";
import { normalizeRotation } from "../model/transform.ts";
import { parseSvgColor, toHex, type Rgba } from "../operations/svgStyle.ts";
import { cleanWebSvg, isCleanWebSvg } from "./webSvg.ts";

export const WEB_LIMITS = {
  maxJsonChars: 4_000_000, // cadena devuelta por la extracción
  maxVisited: 6000, // elementos recorridos en la página
  maxNodes: 1500, // nodos del árbol (el lote admite 2000; margen para SVG)
  maxDepth: 48,
  maxText: 2000, // caracteres por texto (se corta con «…»)
  maxTotalText: 100_000,
  // Interfaces reales llevan decenas de iconos: el tope de nodos del lote (`take`) y el presupuesto de bytes de
  // assets acotan el coste; 40 dejaba sin iconos la mitad de una barra de herramientas.
  maxSvgs: 300,
  maxSvgChars: 200_000,
  maxImages: 40,
  maxPageHeight: 16_000, // px; lo de debajo no se importa (aviso)
  maxShadows: 4,
  maxRuns: 200, // tramos de un texto con estilos mezclados (más: un solo estilo, con aviso)
} as const;

/**
 * Topes del carril de importación (spec 066 · D7, F3-T5): los mismos que `WEB_LIMITS` salvo nodos, elementos
 * recorridos y tamaño del JSON. Solo los pide el servidor para la captura en vivo y el «Importar web…» de la persona
 * (F3-T6); `jav_import_web` (MCP) sigue con `WEB_LIMITS`.
 */
export const WEB_LIMITS_LANE = { ...WEB_LIMITS, maxNodes: 10_000, maxVisited: 30_000, maxJsonChars: 16 * 1024 * 1024 } as const;

/** Topes que acepta `parseWebTree` (y el decodificador v2). */
export type WebTreeLimits = typeof WEB_LIMITS | typeof WEB_LIMITS_LANE;

/** Tope de cualquier coordenada o medida del árbol (como `MAX_COORD` de los vectores). */
export const WEB_MAX_COORD = 100_000;
/** Familias por texto y caracteres por familia. */
const MAX_FAMILIES = 8;
const MAX_FAMILY_CHARS = 80;
/** URL de imagen (http/https) como mucho; un `data:` puede ser más largo (cabe en el tope del JSON). */
const MAX_IMAGE_URL = 2048;
const MAX_GRADIENT_STOPS = 16;

export const WEB_SIZE_LIMITS = ["minWidth", "maxWidth", "minHeight", "maxHeight"] as const;
export type WebSizeLimits = Partial<Record<(typeof WEB_SIZE_LIMITS)[number], number>>;

export interface WebBox { x: number; y: number; w: number; h: number } // px de página, sin girar

export interface WebBorder {
  w: [number, number, number, number];
  c: [string, string, string, string];
  style: StrokeStyle;
  styles?: [StrokeStyle, StrokeStyle, StrokeStyle, StrokeStyle]; // v2: trazo individual
}
export type WebBackground = GradientPaint | { type: "solid"; color: string } | { type: "image"; image: number; fit: ImageFit; position?: [number, number] };
export const WEB_VISUAL_ISSUES = ["background", "border", "radius", "filter", "filtered", "backdrop", "mask", "clip", "blend", "grid", "image", "pseudo", "svg"] as const;
export type WebVisualIssue = (typeof WEB_VISUAL_ISSUES)[number];
/** Texto descriptivo corto. Sin controles ni ubicaciones del recurso. */
export function webImageAlt(value: unknown): string | undefined {
  if (typeof value !== "string" || /(?:https?:|blob:|data:|file:)/i.test(value)) return undefined;
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim().slice(0, 256);
}
export interface WebShadow { x: number; y: number; blur: number; spread: number; color: string; inset: boolean }
export interface WebStyle {
  bg?: string; // color computado rgb()/rgba() (tras parseWebTree: hex)
  bgImage?: number; // índice en tree.images
  bgFit?: "cover" | "contain" | "stretch";
  gradientStops?: string[]; // v1: color de reserva
  backgrounds?: WebBackground[]; // v2: pinturas en orden CSS, de arriba abajo
  issues?: WebVisualIssue[];
  blendMode?: BlendMode;
  border?: WebBorder;
  radius?: [number, number, number, number];
  insetClip?: [number, number, number, number]; // inset(0 round …), en px
  shadows?: WebShadow[];
  opacity?: number;
  clipsContent?: boolean; // overflow hidden/clip
  blur?: number;
  backdropBlur?: number;
  transformed?: boolean; // tenía transform (se ignora, aviso)
}
export interface WebFont {
  families: string[]; // lista computada, sin comillas, ≤ 8 × 80
  size: number;
  weight: number;
  italic: boolean;
  lineHeight: number | null; // px; null = normal
  letterSpacing: number; // px
  color: string;
  align: "left" | "center" | "right" | "justify";
  transform: "none" | "uppercase" | "lowercase" | "capitalize";
  decoration: "none" | "underline" | "line-through";
}
/**
 * Contenedor flex tal como lo calculó la página (para inferir auto layout). `pad` = padding + borde por lado
 * (t, r, b, l): Jav pinta los bordes por dentro sin ocupar sitio, así que el contenido empieza ahí.
 */
export interface WebFlex {
  dir: "row" | "column" | "row-reverse" | "column-reverse";
  wrap: boolean;
  align: string;
  justify: string;
  gap: [row: number, column: number];
  pad: [top: number, right: number, bottom: number, left: number];
}
/** Tramo de un texto con estilos mezclados: una línea de un solo estilo con su caja medida. */
export interface WebRun { text: string; font: WebFont; box: WebBox }
export type WebPlaceholderTag = "iframe" | "video" | "canvas" | "embed" | "object";
export type WebFieldTag = "input" | "textarea" | "select" | "button";
/** Solo v2: `input` de tipo casilla u opción (se dibuja con nodos de Jav, no con el texto). */
export type WebControl = "checkbox" | "radio";
export const WEB_CONTROLS: readonly WebControl[] = ["checkbox", "radio"];
/** Lo único que puede llevar un campo `secret` además de su placeholder (spec 066 · D3, C2). */
export const WEB_SECRET_MASK = "••••••••";
/**
 * `abs`: fuera del flujo de su padre (position absolute/fixed): solo lo marca la extracción en hijos de un flex.
 *
 * `rot` (solo v2): giro **absoluto** en la página, en grados (−180, 180] y |rot| ≥ 0,01. Con `rot`, `box` es la
 * caja SIN girar centrada en el centro visual del elemento (spec 013). Los descendientes de un elemento girado
 * llevan su propio `rot` absoluto (el acumulado) y su propia caja sin girar; los `runs` de un texto girado van
 * en el sistema de su `box`. Quien convierte resta el giro del marco que lo contiene.
 */
export type WebNode = (
  | { k: "box"; tag: string; box: WebBox; style: WebStyle; children: WebNode[]; flex?: WebFlex }
  | { k: "text"; tag: string; box: WebBox; text: string; font: WebFont; mixed: boolean; runs?: WebRun[] }
  | { k: "image"; tag: string; box: WebBox; style: WebStyle; image: number; fit: ImageFit; position?: [number, number]; alt?: string }
  | { k: "svg"; box: WebBox; svg: number } // índice en tree.svgs (XML ya serializado)
  | { k: "placeholder"; tag: WebPlaceholderTag; box: WebBox }
  | {
      k: "field";
      tag: WebFieldTag;
      box: WebBox;
      style: WebStyle;
      text: string;
      font: WebFont;
      placeholder: boolean;
      /** Solo v2 y solo con `tag: "input"`. */
      control?: WebControl;
      /** Solo v2 y solo con `control`. */
      checked?: boolean;
      /** Solo v2 y solo con `control`: `accent-color` de la página (hex opaco). Sin él, el azul de serie de Chrome. */
      accent?: string;
      /**
       * Solo v2 y solo sin `control`: padding + borde por lado (t, r, b, l), donde empieza el texto. Sin él, el
       * relleno fijo de siempre.
       */
      pad?: [top: number, right: number, bottom: number, left: number];
      /** Solo v2 y solo en `select`: Chrome dibuja su flecha (`appearance` ≠ `none`). */
      arrow?: true;
      /** Solo v2: contraseña o `-webkit-text-security` ≠ none. `text` es «••••••••», el placeholder o "". */
      secret?: true;
    }
) & { abs?: true; rot?: number; flipX?: true; partialSvg?: true; flowSize?: "fill" | "fixed"; sizeLimits?: WebSizeLimits };
export interface WebCounts {
  partialSvgs?: number;
  /** v1: pseudo-elementos vistos (ninguno se importa). v2: solo los ignorados (los demás llegan como nodos). */
  pseudo: number;
  mixed: number;
  transformed: number;
  gradients: number;
  placeholders: number;
  lazy: number;
  /**
   * Nodos descartados por `parseWebTree` por forma inválida (con su subárbol) o por ser invisibles.
   * Lo calcula el parser: el valor que traiga la extracción se ignora.
   */
  invalid?: number;
  cut: { nodes: boolean; depth: boolean; height: boolean; text: boolean };
}
export interface WebTree {
  v: 1 | 2;
  viewport: { w: number; h: number };
  page: { w: number; h: number; measuredH: number; bg: string };
  root: WebNode;
  images: string[]; // referencias de sesión validadas (≤ maxImages); "" = inválida
  svgs: string[]; // XML de <svg> en línea (≤ maxSvgs, cada uno ≤ maxSvgChars); "" = inválido
  counts: WebCounts;
}

export type WebTreeErrorCode = "tooBig" | "invalid" | "empty";
/** Árbol inutilizable. `code` lo traduce el servidor: `tooBig`/`invalid` → «demasiado compleja», `empty` → «nada que importar». */
export class WebTreeError extends Error {
  constructor(
    public code: WebTreeErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "WebTreeError";
  }
}

/**
 * Color CSS computado → `#rrggbb` (opaco) o `#rrggbbaa`. Acepta lo que da `getComputedStyle`
 * (`rgb()`/`rgba()`, `transparent`, `oklab()`, `oklch()`, `color(srgb …)`) además de hex, `hsl()` y nombres.
 * Cualquier otra cosa (degradados, `url(…)`, variables, `currentcolor`) → `null`. Totalmente transparente
 * devuelve `#rrggbb00` (quien lo usa decide si lo descarta).
 */
export function cssColorToHex(raw: string): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 100) return null;
  const v = raw.trim().toLowerCase();
  if (/url\(|var\(|expression|javascript:/.test(v)) return null;
  const rgba = parseSvgColor(v);
  if (!rgba || !rgba.every((n) => Number.isFinite(n))) return null;
  const hex = (rgba[3] <= 0 ? toHex([rgba[0], rgba[1], rgba[2], 1], 1) + "00" : toHex(rgba, 1)).toLowerCase();
  return isSafeColor(hex) ? hex : null;
}

/** Color visible (alfa > 0) o `undefined`. */
function visibleColor(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const hex = cssColorToHex(raw);
  return hex && !(hex.length === 9 && hex.endsWith("00")) ? hex : undefined;
}

type Rec = Record<string, unknown>;

/** Objeto plano (no array) o `null`. */
function rec(v: unknown): Rec | null {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return null;
  return v as Rec;
}
/** Propiedad propia (nunca del prototipo ni una clave reservada). */
function own(o: Rec, key: string): unknown {
  if (RESERVED_KEYS.has(key) || !Object.hasOwn(o, key)) return undefined;
  return o[key];
}
function blank<T>(): T {
  return Object.create(null) as T;
}
/** Número finito en [lo, hi] o `null`. */
function num(v: unknown, lo = -WEB_MAX_COORD, hi = WEB_MAX_COORD): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : null;
}
const bool = (v: unknown) => v === true;
function oneOf<T extends string>(v: unknown, list: readonly T[], fallback: T): T {
  return typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : fallback;
}

const TAG_RE = /^[a-z0-9-]{1,16}$/;
/** Etiquetas que nunca se importan (la extracción ya las salta; aquí se vuelve a exigir). */
const SKIPPED_TAGS = new Set(["script", "style", "template", "noscript", "head", "meta", "link", "title", "base"]);
const PLACEHOLDER_TAGS = ["iframe", "video", "canvas", "embed", "object"] as const;
const FIELD_TAGS = ["input", "textarea", "select", "button"] as const;
const FITS = ["cover", "contain", "stretch"] as const;
const STROKE_STYLES = ["solid", "dashed", "dotted"] as const;

/** `tag` válido o `""` (sin nombre de catálogo); `null` = etiqueta que no se importa. */
function tagOf(v: unknown): string | null {
  if (typeof v !== "string") return "";
  if (SKIPPED_TAGS.has(v)) return null;
  return TAG_RE.test(v) ? v : "";
}

function boxOf(v: unknown): WebBox | null {
  const o = rec(v);
  if (!o) return null;
  const x = num(own(o, "x")), y = num(own(o, "y"));
  const w = num(own(o, "w"), 0), h = num(own(o, "h"), 0);
  if (x === null || y === null || w === null || h === null) return null;
  const box = blank<WebBox>();
  box.x = x;
  box.y = y;
  box.w = w;
  box.h = h;
  return box;
}

function quad(v: unknown, lo: number, hi: number): [number, number, number, number] | null {
  if (!Array.isArray(v) || v.length !== 4) return null;
  const out = v.map((n) => num(n, lo, hi));
  return out.every((n) => n !== null) ? (out as [number, number, number, number]) : null;
}

function borderOf(v: unknown): WebBorder | undefined {
  const o = rec(v);
  if (!o) return undefined;
  const w = quad(own(o, "w"), 0, 1000);
  const c = own(o, "c");
  if (!w || !Array.isArray(c) || c.length !== 4) return undefined;
  const colors = c.map((x) => (typeof x === "string" ? cssColorToHex(x) : null));
  if (colors.some((x) => x === null)) return undefined;
  const border = blank<WebBorder>();
  border.w = w;
  border.c = colors as [string, string, string, string];
  border.style = oneOf(own(o, "style"), STROKE_STYLES, "solid");
  const styles = own(o, "styles");
  if (Array.isArray(styles) && styles.length === 4) border.styles = styles.map((s) => oneOf(s, STROKE_STYLES, border.style)) as WebBorder["styles"];
  return border;
}

function shadowOf(v: unknown): WebShadow | null {
  const o = rec(v);
  if (!o) return null;
  const x = num(own(o, "x"), -10_000, 10_000), y = num(own(o, "y"), -10_000, 10_000);
  const blur = num(own(o, "blur"), 0, 10_000), spread = num(own(o, "spread"), -10_000, 10_000);
  const color = visibleColor(own(o, "color"));
  if (x === null || y === null || blur === null || spread === null || !color) return null;
  const s = blank<WebShadow>();
  s.x = x;
  s.y = y;
  s.blur = blur;
  s.spread = spread;
  s.color = color;
  s.inset = bool(own(o, "inset"));
  return s;
}

interface Ctx {
  images: number;
  svgs: number;
  textLeft: number;
  cut: WebCounts["cut"];
  /** Árbol v2: solo entonces se leen `rot`, `control`, `checked`, `accent`, `pad`, `arrow` y `secret`. */
  v2: boolean;
  /** Nodos que se conservan corregidos (un `secret` con otro texto): suman a `counts.invalid`. */
  fixed: number;
}

function pair(v: unknown, lo: number, hi: number): [number, number] | undefined {
  if (!Array.isArray(v) || v.length !== 2) return undefined;
  const x = num(v[0], lo, hi), y = num(v[1], lo, hi);
  return x === null || y === null ? undefined : [x, y];
}

function backgroundOf(value: unknown, ctx: Ctx): WebBackground | null {
  const o = rec(value);
  if (!o) return null;
  const type = own(o, "type");
  if (type === "solid") {
    const raw = own(o, "color");
    const color = typeof raw === "string" ? cssColorToHex(raw) : null;
    return color === null ? null : { type, color };
  }
  if (type === "image") {
    const image = num(own(o, "image"), 0, ctx.images - 1);
    if (image === null || !Number.isInteger(image)) return null;
    const position = pair(own(o, "position"), 0, 1);
    return { type, image, fit: oneOf(own(o, "fit"), FITS, "cover"), ...(position ? { position } : {}) };
  }
  if (type !== "linear" && type !== "radial" && type !== "angular") return null;
  const rawStops = own(o, "stops");
  if (!Array.isArray(rawStops) || rawStops.length < 2 || rawStops.length > MAX_STOPS) return null;
  const stops: { color: string; position: number }[] = [];
  for (const value of rawStops) {
    const stop = rec(value);
    if (!stop) return null;
    const rawColor = own(stop, "color");
    const color = typeof rawColor === "string" ? cssColorToHex(rawColor) : null;
    const position = num(own(stop, "position"), 0, 1);
    if (color === null || position === null || position < (stops.at(-1)?.position ?? 0)) return null;
    stops.push({ color, position });
  }
  const angle = num(own(o, "angle"), 0, 360);
  const center = pair(own(o, "center"), 0, 1);
  const size = pair(own(o, "size"), 0, 4);
  if (type === "radial" && (!size || size.some((v) => v === 0))) return null;
  const rawTile = own(o, "tile"), rawSpace = own(o, "colorSpace");
  const tile = pair(rawTile, 1, WEB_MAX_COORD);
  const colorSpace = GRADIENT_COLOR_SPACES.find((space) => space === rawSpace);
  if ((rawTile !== undefined && !tile) || (rawSpace !== undefined && !colorSpace)) return null;
  return {
    type, stops, ...(angle === null ? {} : { angle }), ...(center ? { center } : {}), ...(size ? { size } : {}),
    ...(tile ? { tile } : {}), ...(colorSpace ? { colorSpace } : {}),
  };
}

function styleOf(v: unknown, ctx: Ctx): WebStyle | null {
  const o = rec(v ?? {});
  if (!o) return null;
  const s = blank<WebStyle>();
  const bg = visibleColor(own(o, "bg"));
  if (bg) s.bg = bg;
  const bgImage = own(o, "bgImage");
  if (Number.isInteger(bgImage) && (bgImage as number) >= 0 && (bgImage as number) < ctx.images) s.bgImage = bgImage as number;
  if (own(o, "bgFit") !== undefined) s.bgFit = oneOf(own(o, "bgFit"), FITS, "cover");
  const stops = own(o, "gradientStops");
  if (Array.isArray(stops) && stops.length > 0) {
    const hex = stops
      .slice(0, MAX_GRADIENT_STOPS)
      .map((x) => visibleColor(x))
      .filter((x): x is string => !!x);
    if (hex.length > 0) s.gradientStops = hex;
  }
  if (ctx.v2) {
    const inset = quad(own(o, "insetClip"), 0, WEB_MAX_COORD);
    if (inset) s.insetClip = inset;
    const raw = own(o, "backgrounds");
    if (Array.isArray(raw)) {
      const layers = raw.slice(0, MAX_FILLS - 1).map((layer) => backgroundOf(layer, ctx));
      let images = 0;
      const usable = layers.filter((v): v is WebBackground => v !== null && (v.type !== "image" || ++images <= MAX_IMAGE_FILLS));
      if (usable.length) {
        s.backgrounds = usable;
        delete s.bgImage;
        delete s.bgFit;
        delete s.gradientStops;
      }
      if (usable.length !== raw.length) s.issues = ["background"];
    }
    const issues = own(o, "issues");
    if (Array.isArray(issues)) {
      const valid = WEB_VISUAL_ISSUES.filter((issue) => issues.slice(0, WEB_VISUAL_ISSUES.length).includes(issue) || s.issues?.includes(issue));
      if (valid.length) s.issues = valid;
    }
    const blend = oneOf(own(o, "blendMode"), BLEND_MODES, "normal");
    if (blend !== "normal") s.blendMode = blend;
  }
  const border = borderOf(own(o, "border"));
  if (border) s.border = border;
  const radius = quad(own(o, "radius"), 0, WEB_MAX_COORD);
  if (radius) s.radius = radius;
  const shadows = own(o, "shadows");
  if (Array.isArray(shadows)) {
    const list = shadows
      .slice(0, WEB_LIMITS.maxShadows)
      .map(shadowOf)
      .filter((x): x is WebShadow => x !== null);
    if (list.length > 0) s.shadows = list;
  }
  const opacity = num(own(o, "opacity"), 0, 1);
  if (opacity !== null && opacity < 1) s.opacity = opacity;
  if (bool(own(o, "clipsContent"))) s.clipsContent = true;
  const blur = num(own(o, "blur"), 0, 10_000);
  if (blur !== null && blur > 0) s.blur = blur;
  const backdrop = num(own(o, "backdropBlur"), 0, 10_000);
  if (backdrop !== null && backdrop > 0) s.backdropBlur = backdrop;
  if (bool(own(o, "transformed"))) s.transformed = true;
  return s;
}

/** Familia sin comillas ni control; vacía si no queda nada. */
function cleanFamily(v: unknown): string {
  if (typeof v !== "string") return "";
  return v
    .replace(/[\u0000-\u001f\u007f\u2028\u2029"'`]/g, "")
    .trim()
    .slice(0, MAX_FAMILY_CHARS)
    .trim();
}

function fontOf(v: unknown): WebFont | null {
  const o = rec(v);
  if (!o) return null;
  const size = num(own(o, "size"), 0.5, 2000);
  const weight = num(own(o, "weight"), 1, 1000);
  const lh = own(o, "lineHeight");
  const lineHeight = lh === null ? null : num(lh, 0.01, 20_000);
  const letterSpacing = num(own(o, "letterSpacing"), -1000, 1000);
  const color = cssColorToHex(typeof own(o, "color") === "string" ? (own(o, "color") as string) : "");
  if (size === null || weight === null || letterSpacing === null || (lh !== null && lineHeight === null)) return null;
  const fams = own(o, "families");
  const families = Array.isArray(fams) ? fams.slice(0, MAX_FAMILIES).map(cleanFamily).filter((f) => f.length > 0) : [];
  const font = blank<WebFont>();
  font.families = families;
  font.size = size;
  font.weight = Math.round(weight);
  font.italic = bool(own(o, "italic"));
  font.lineHeight = lineHeight;
  font.letterSpacing = letterSpacing;
  font.color = color ?? "#000000";
  font.align = oneOf(own(o, "align"), ["left", "center", "right", "justify"] as const, "left");
  font.transform = oneOf(own(o, "transform"), ["none", "uppercase", "lowercase", "capitalize"] as const, "none");
  font.decoration = oneOf(own(o, "decoration"), ["none", "underline", "line-through"] as const, "none");
  return font;
}

/** Texto: sin caracteres de control (salvo saltos), con tope por texto y total. */
function textOf(v: unknown, ctx: Ctx): string | null {
  if (typeof v !== "string") return null;
  let t = v
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "");
  if (t.length > WEB_LIMITS.maxText) {
    t = t.slice(0, WEB_LIMITS.maxText - 1) + "…";
    ctx.cut.text = true;
  }
  if (t.length > ctx.textLeft) {
    ctx.cut.text = true;
    t = ctx.textLeft > 1 ? t.slice(0, ctx.textLeft - 1) + "…" : "";
  }
  ctx.textLeft -= t.length;
  return t;
}

const FLEX_DIRS = ["row", "column", "row-reverse", "column-reverse"] as const;
const KEYWORD = /^[a-z-]{1,24}$/;

/**
 * Chrome reciente serializa `flex-start`/`flex-end` computados como `flow-start`/`flow-end`, tanto en
 * `getComputedStyle` (v1) como en el snapshot (v2); `inferWebLayout` conoce los nombres de siempre.
 */
export const WEB_FLEX_ALIASES: Readonly<Record<string, string>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, string>, { "flow-start": "flex-start", "flow-end": "flex-end" }),
);

/** Palabra clave de alineación flex: alias de Chrome normalizado; cualquier cosa rara, `normal`. */
export function webFlexKeyword(v: unknown): string {
  return typeof v === "string" && KEYWORD.test(v) ? (WEB_FLEX_ALIASES[v] ?? v) : "normal";
}

/**
 * Texto de un bloque con tramos. Lo normal es unir los tramos con un espacio; si el extractor manda el texto
 * del bloque (`source`) y solo difiere de los tramos en blancos, se conserva ese texto para no perder los saltos
 * de línea (`<br>`, `\n` en `white-space: pre`/`pre-line`). Los espacios seguidos se colapsan y no puede haber
 * más de una línea vacía seguida: el resultado nunca tiene más caracteres visibles que los tramos.
 */
export function webRunsText(runs: readonly { text: string }[], source?: unknown): string {
  const joined = runs.map((r) => r.text).join(" ");
  if (typeof source !== "string" || source.length > WEB_LIMITS.maxJsonChars) return joined.slice(0, WEB_LIMITS.maxText);
  const text = source
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const visible = (t: string) => t.replace(/\s+/g, "");
  return (text.includes("\n") && visible(text) === visible(joined) ? text : joined).slice(0, WEB_LIMITS.maxText);
}

function flexOf(v: unknown): WebFlex | undefined {
  const o = rec(v);
  if (!o) return undefined;
  const dir = own(o, "dir");
  const gap = own(o, "gap");
  const pad = quad(own(o, "pad"), 0, WEB_MAX_COORD);
  const g = Array.isArray(gap) && gap.length === 2 ? gap.map((n) => num(n, 0, WEB_MAX_COORD)) : null;
  if (!(FLEX_DIRS as readonly unknown[]).includes(dir) || !pad || !g || g.some((n) => n === null)) return undefined;
  const keyword = (k: string) => webFlexKeyword(own(o, k));
  const flex = blank<WebFlex>();
  flex.dir = dir as WebFlex["dir"];
  flex.wrap = bool(own(o, "wrap"));
  flex.align = keyword("align");
  flex.justify = keyword("justify");
  flex.gap = g as [number, number];
  flex.pad = pad;
  return flex;
}

/** Tramos de un texto mezclado; `undefined` si alguno no es válido (el texto queda con un solo estilo). */
function runsOf(v: unknown, ctx: Ctx): WebRun[] | undefined {
  if (!Array.isArray(v) || v.length === 0 || v.length > WEB_LIMITS.maxRuns) return undefined;
  const out: WebRun[] = [];
  for (const item of v) {
    const o = rec(item);
    const box = o && boxOf(own(o, "box"));
    const font = o && fontOf(own(o, "font"));
    if (!o || !box || !font || typeof own(o, "text") !== "string") return undefined;
    const text = textOf(own(o, "text"), ctx);
    if (text === null) return undefined;
    if (text.trim().length === 0) continue;
    const run = blank<WebRun>();
    run.text = text;
    run.font = font;
    run.box = box;
    out.push(run);
  }
  return out.length > 0 ? out : undefined;
}

type ParsedNode = WebNode | "skip";

/**
 * Un nodo sin sus hijos (`box.children` vacío: los rellena el recorrido). `"skip"` = nodo que no se importa
 * (etiqueta prohibida, invisible); `null` = forma inválida.
 */
function baseNodeOf(o: Rec, ctx: Ctx): ParsedNode | null {
  const k = own(o, "k");
  const box = boxOf(own(o, "box"));
  if (!box) return null;
  switch (k) {
    case "box": {
      const tag = tagOf(own(o, "tag"));
      if (tag === null) return "skip";
      const style = styleOf(own(o, "style"), ctx);
      if (!style) return null;
      if (style.opacity === 0) return "skip";
      const flex = flexOf(own(o, "flex"));
      return flex ? { k: "box", tag, box, style, children: [], flex } : { k: "box", tag, box, style, children: [] };
    }
    case "text": {
      const tag = tagOf(own(o, "tag"));
      if (tag === null) return "skip";
      const font = fontOf(own(o, "font"));
      if (!font) return null;
      // Con tramos válidos, el texto del bloque es el de los tramos: el tope de texto se cobra una sola vez.
      const runs = own(o, "runs") !== undefined ? runsOf(own(o, "runs"), ctx) : undefined;
      if (runs) {
        // Con `\n` el texto puede tener algún carácter más que la unión con espacios: ese exceso sí se cobra.
        let text = webRunsText(runs, own(o, "text"));
        const extra = text.length - Math.min(WEB_LIMITS.maxText, runs.reduce((n, r) => n + r.text.length, Math.max(0, runs.length - 1)));
        if (extra > 0) {
          if (extra > ctx.textLeft) text = webRunsText(runs);
          else ctx.textLeft -= extra;
        }
        return { k: "text", tag, box, text, font, mixed: false, runs };
      }
      const text = textOf(own(o, "text"), ctx);
      if (text === null) return null;
      if (text.trim().length === 0) return "skip";
      return { k: "text", tag, box, text, font, mixed: bool(own(o, "mixed")) };
    }
    case "image": {
      const tag = tagOf(own(o, "tag"));
      if (tag === null) return "skip";
      const style = styleOf(own(o, "style"), ctx);
      if (!style) return null;
      if (style.opacity === 0) return "skip";
      const image = own(o, "image");
      // Índice fuera de rango = imagen no disponible (rectángulo gris), no un error.
      const index = Number.isInteger(image) && (image as number) >= 0 && (image as number) < ctx.images ? (image as number) : -1;
      const position = ctx.v2 ? pair(own(o, "position"), 0, 1) : undefined;
      const alt = ctx.v2 ? webImageAlt(own(o, "alt")) : undefined;
      return { k: "image", tag, box, style, image: index, fit: oneOf(own(o, "fit"), FITS, "cover"), ...(position ? { position } : {}), ...(alt === undefined ? {} : { alt }) };
    }
    case "svg": {
      const svg = own(o, "svg");
      if (!Number.isInteger(svg) || (svg as number) < 0 || (svg as number) >= ctx.svgs) return null;
      return { k: "svg", box, svg: svg as number, ...(ctx.v2 && bool(own(o, "partialSvg")) ? { partialSvg: true } : {}) };
    }
    case "placeholder": {
      const tag = own(o, "tag");
      if (!(PLACEHOLDER_TAGS as readonly unknown[]).includes(tag)) return null;
      return { k: "placeholder", tag: tag as WebPlaceholderTag, box };
    }
    case "field": {
      const tag = own(o, "tag");
      if (!(FIELD_TAGS as readonly unknown[]).includes(tag)) return null;
      const style = styleOf(own(o, "style"), ctx);
      const font = fontOf(own(o, "font"));
      const placeholder = bool(own(o, "placeholder"));
      const secret = ctx.v2 && isSecret(own(o, "secret"));
      let rawText = own(o, "text") ?? "";
      // Un campo secreto solo puede traer la máscara, su placeholder o nada: cualquier otra cosa se enmascara
      // antes de medir o cobrar el texto, para que el valor no llegue a ningún sitio.
      if (secret && !placeholder && rawText !== "" && rawText !== WEB_SECRET_MASK) {
        rawText = WEB_SECRET_MASK;
        ctx.fixed++;
      }
      const text = font ? textOf(rawText, ctx) : null;
      if (!style || !font || text === null) return null;
      const field: WebNode = { k: "field", tag: tag as WebFieldTag, box, style, text, font, placeholder };
      if (secret) field.secret = true;
      return field;
    }
    default:
      return null;
  }
}

/** Cualquier valor presente que no sea `false` cuenta como secreto: ante la duda, se enmascara. */
const isSecret = (v: unknown) => v !== undefined && v !== false;

/** Campos v2 comunes (`rot`) y de campo (`control`, `checked`). `false` = forma inválida (se descarta). */
function v2Of(o: Rec, node: WebNode): boolean {
  if (bool(own(o, "flipX"))) node.flipX = true;
  const flowSize = own(o, "flowSize");
  if (flowSize === "fill" || flowSize === "fixed") node.flowSize = flowSize;
  const limits = rec(own(o, "sizeLimits"));
  if (limits) {
    const valid: WebSizeLimits = {};
    for (const key of WEB_SIZE_LIMITS) {
      const value = num(own(limits, key), 0, WEB_MAX_COORD);
      const measured = key.endsWith("Width") ? node.box.w : node.box.h;
      if (value !== null && (key.startsWith("min") ? value <= measured : value >= measured)) valid[key] = value;
    }
    if (Object.keys(valid).length) node.sizeLimits = valid;
  }
  const rawRot = own(o, "rot");
  if (rawRot !== undefined) {
    // Acotado antes de normalizar: el decodificador da (−180, 180]; ±360 deja margen y corta 1e308.
    const deg = num(rawRot, -360, 360);
    if (deg === null) return false;
    const rot = normalizeRotation(deg);
    if (rot !== 0) node.rot = rot; // normalizeRotation redondea a 0,01: |rot| < 0,01 ya es 0
  }
  // `control`/`checked`/`accent`/`pad`/`arrow` solo existen en un campo; en otro nodo son claves desconocidas y no se leen.
  if (node.k !== "field") return true;
  const control = own(o, "control");
  const checked = own(o, "checked");
  const accent = own(o, "accent");
  const pad = own(o, "pad");
  const arrow = own(o, "arrow");
  if (arrow !== undefined) {
    if (arrow !== true || node.tag !== "select") return false;
    node.arrow = true;
  }
  if (control === undefined) {
    if (checked !== undefined || accent !== undefined) return false;
    if (pad !== undefined) {
      const p = quad(pad, 0, WEB_MAX_COORD);
      if (!p) return false;
      node.pad = p;
    }
    return true;
  }
  if (pad !== undefined || node.tag !== "input" || !(WEB_CONTROLS as readonly unknown[]).includes(control)) return false;
  if (checked !== undefined && typeof checked !== "boolean") return false;
  node.control = control as WebControl;
  if (checked === true) node.checked = true;
  if (accent !== undefined) {
    // Solo un hex opaco: el color se pinta tal cual en la casilla.
    const hex = typeof accent === "string" ? visibleColor(accent) : undefined;
    if (!hex || hex.length !== 7) return false;
    node.accent = hex;
  }
  return true;
}

function nodeOf(o: Rec, ctx: Ctx): ParsedNode | null {
  const node = baseNodeOf(o, ctx);
  if (!ctx.v2 || node === null || node === "skip") return node;
  return v2Of(o, node) ? node : null;
}

function countOf(v: unknown): number {
  return Number.isInteger(v) && (v as number) >= 0 ? Math.min(v as number, 1_000_000) : 0;
}

function stringList(v: unknown, max: number, ok: (s: string) => boolean): string[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, max).map((s) => (typeof s === "string" && ok(s) ? s : ""));
}

const DATA_RASTER = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|svg\+xml);base64,[A-Za-z0-9+/=]+$/;
const HTTP_URL = /^https?:\/\/[^\s"'`<>\\{}]+$/;
const BLOB_IMAGE = /^blob:(?:https?:\/\/[a-z0-9.:[\]_-]+|null)\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const INLINE_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|svg\+xml)(?:;charset=[a-z0-9_-]{1,32})?,[ -~]+$/i;
/** Referencia efímera admitida por v2. Solo la sesión dueña puede convertirla en bytes validados. */
export function isTransientWebImageRef(s: string): boolean {
  return s.length <= MAX_IMAGE_URL && BLOB_IMAGE.test(s) || s.length <= 1_500_000 && INLINE_IMAGE.test(s);
}

/** Lo que puede haber en `images`: el servidor lo usa solo para emparejar índices con lo que cargó. */
const isImageRef = (s: string) => (s.length <= MAX_IMAGE_URL && HTTP_URL.test(s)) || (s.length <= WEB_LIMITS.maxJsonChars && DATA_RASTER.test(s));

/**
 * Árboles salidos de `parseWebTree` en este proceso. Pertenecer al conjunto no se puede falsificar con datos (ni
 * con JSON ni con un objeto de la forma correcta): solo lo concede el validador.
 */
const VALIDATED = new WeakSet<WebTree>();
/**
 * Árboles que `parseWebTree` cortó por `maxNodes` o `maxVisited` (él mismo o la extracción, que lo declara en
 * `cut.nodes` sin distinguir entre los dos topes).
 */
const CUT_BY_NODES = new WeakSet<WebTree>();

/** ¿Es un árbol que ya devolvió `parseWebTree` (y no hace falta volver a validarlo)? */
export function isValidatedWebTree(v: unknown): v is WebTree {
  return typeof v === "object" && v !== null && VALIDATED.has(v as WebTree);
}

/**
 * ¿La página tenía más nodos de los que caben? `true` si el árbol salió de `parseWebTree` cortado por `maxNodes` o por
 * `maxVisited` (elementos recorridos, también los inválidos), lo cortara el propio validador o la extracción (que lo
 * declara en `counts.cut.nodes`, sin distinguir los dos topes). Con `WEB_LIMITS_LANE`, es la
 * señal de «no cabía» del carril (F3-T6: página nueva). Un árbol que no viene del validador da `false`.
 */
export function webTreeCutByNodes(tree: WebTree): boolean {
  return CUT_BY_NODES.has(tree);
}

export interface ParseWebTreeOptions {
  /** `WEB_LIMITS` por defecto; `WEB_LIMITS_LANE` solo cuando lo pide el carril de importación. */
  limits?: WebTreeLimits;
}

/**
 * Valida el resultado de la extracción. `raw` es la cadena JSON (lo normal: se mide antes de parsear) o un
 * valor ya parseado. Lanza `WebTreeError` si la forma global no sirve; lo demás se recorta o se descarta.
 */
export function parseWebTree(raw: unknown, opts: ParseWebTreeOptions = {}): WebTree {
  const limits: WebTreeLimits = opts.limits === WEB_LIMITS_LANE ? WEB_LIMITS_LANE : WEB_LIMITS;
  let data: unknown = raw;
  if (typeof raw === "string") {
    if (raw.length > limits.maxJsonChars) throw new WebTreeError("tooBig", limits === WEB_LIMITS_LANE ? "el árbol de la página pasa de 16 MB" : "el árbol de la página pasa de 4 MB");
    try {
      data = JSON.parse(raw);
    } catch {
      throw new WebTreeError("invalid", "el árbol de la página no es JSON válido");
    }
  }
  const top = rec(data);
  const version = top ? own(top, "v") : undefined;
  if (!top || (version !== 1 && version !== 2)) throw new WebTreeError("invalid", "el árbol de la página no tiene la versión esperada");

  const vp = rec(own(top, "viewport"));
  const vw = vp && num(own(vp, "w"), 1, WEB_MAX_COORD), vh = vp && num(own(vp, "h"), 1, WEB_MAX_COORD);
  const pg = rec(own(top, "page"));
  const pw = pg && num(own(pg, "w"), 0, WEB_MAX_COORD), ph = pg && num(own(pg, "h"), 0, WEB_MAX_COORD);
  const pm = pg && num(own(pg, "measuredH"), 0, 10_000_000);
  if (!vw || !vh || pw === null || ph === null || pm === null) {
    throw new WebTreeError("invalid", "el árbol de la página no tiene un tamaño válido");
  }

  const images = stringList(own(top, "images"), WEB_LIMITS.maxImages, (value) => isImageRef(value) || version === 2 && isTransientWebImageRef(value));
  // Lista blanca otra vez (C2, defensa en profundidad): solo lo que consume `svgToNode`; lo demás, fuera. Lo que ya
  // llega limpio (la copia de la página en v1, `cleanWebSvg` en el worker en v2) solo se comprueba, en lineal y sin
  // reescribir (`isCleanWebSvg`, spec 066 · #5: reescribir 1,8 M de XML bloqueaba el hilo ≈ 20 ms); cualquier otra
  // forma se reescribe con `cleanWebSvg` como antes.
  const svgs = stringList(own(top, "svgs"), WEB_LIMITS.maxSvgs, (s) => s.length <= WEB_LIMITS.maxSvgChars && /^\s*<svg[\s>]/i.test(s)).map((s) => {
    if (!s) return "";
    if (isCleanWebSvg(s)) return s;
    const clean = cleanWebSvg(s);
    return clean.length <= WEB_LIMITS.maxSvgChars ? clean : "";
  });

  const rawCounts = rec(own(top, "counts")) ?? blank<Rec>();
  const rawCut = rec(own(rawCounts, "cut")) ?? blank<Rec>();
  const cut = blank<WebCounts["cut"]>();
  cut.nodes = bool(own(rawCut, "nodes"));
  cut.depth = bool(own(rawCut, "depth"));
  cut.height = bool(own(rawCut, "height")) || pm > WEB_LIMITS.maxPageHeight;
  cut.text = bool(own(rawCut, "text"));

  const ctx: Ctx = { images: images.length, svgs: svgs.length, textLeft: WEB_LIMITS.maxTotalText, cut, v2: version === 2, fixed: 0 };
  const rawRoot = rec(own(top, "root"));
  const root = rawRoot ? nodeOf(rawRoot, ctx) : null;
  if (!root || root === "skip") throw new WebTreeError("invalid", "el árbol de la página no tiene una raíz válida");

  // Recorrido iterativo en preorden (orden de documento): el corte por número de nodos deja siempre a los
  // antepasados antes que a sus descendientes.
  let nodes = 1, visited = 1, invalid = 0;
  const stack: { raw: unknown[]; i: number; into: WebNode[]; depth: number }[] = [];
  if (root.k === "box") {
    const kids = own(rawRoot!, "children");
    if (Array.isArray(kids)) stack.push({ raw: kids, i: 0, into: root.children, depth: 2 });
  }
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    if (frame.i >= frame.raw.length) {
      stack.pop();
      continue;
    }
    const item = rec(frame.raw[frame.i++]);
    if (nodes >= limits.maxNodes || visited >= limits.maxVisited) {
      cut.nodes = true;
      break;
    }
    visited++;
    if (frame.depth > limits.maxDepth) {
      cut.depth = true;
      continue;
    }
    const node = item ? nodeOf(item, ctx) : null;
    if (node === null || node === "skip") {
      invalid++;
      continue;
    }
    if (bool(own(item!, "abs"))) node.abs = true;
    nodes++;
    frame.into.push(node);
    if (node.k === "box") {
      const kids = own(item!, "children");
      if (Array.isArray(kids) && kids.length > 0) stack.push({ raw: kids, i: 0, into: node.children, depth: frame.depth + 1 });
    }
  }

  const counts = blank<WebCounts>();
  counts.pseudo = countOf(own(rawCounts, "pseudo"));
  counts.mixed = countOf(own(rawCounts, "mixed"));
  counts.transformed = countOf(own(rawCounts, "transformed"));
  counts.gradients = countOf(own(rawCounts, "gradients"));
  counts.placeholders = countOf(own(rawCounts, "placeholders"));
  const partialSvgs = countOf(own(rawCounts, "partialSvgs"));
  if (partialSvgs) counts.partialSvgs = Math.min(partialSvgs, svgs.length);
  counts.lazy = countOf(own(rawCounts, "lazy"));
  counts.invalid = invalid + ctx.fixed;
  counts.cut = cut;

  const tree = blank<WebTree>();
  tree.v = version;
  tree.viewport = Object.assign(blank<WebTree["viewport"]>(), { w: vw, h: vh });
  tree.page = Object.assign(blank<WebTree["page"]>(), {
    w: pw,
    h: Math.min(ph, WEB_LIMITS.maxPageHeight),
    measuredH: pm,
    bg: visibleColor(own(pg!, "bg")) ?? "#ffffff",
  });
  tree.root = root;
  tree.images = images;
  tree.svgs = svgs;
  tree.counts = counts;
  VALIDATED.add(tree);
  if (cut.nodes) CUT_BY_NODES.add(tree);
  return tree;
}
