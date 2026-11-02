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
 */
import { isSafeColor } from "../model/safe.ts";
import { parseSvgColor, toHex, type Rgba } from "../operations/svgStyle.ts";

export const WEB_LIMITS = {
  maxJsonChars: 4_000_000, // cadena devuelta por la extracción
  maxVisited: 6000, // elementos recorridos en la página
  maxNodes: 1500, // nodos del árbol (el lote admite 2000; margen para SVG)
  maxDepth: 48,
  maxText: 2000, // caracteres por texto (se corta con «…»)
  maxTotalText: 100_000,
  maxSvgs: 40,
  maxSvgChars: 200_000,
  maxImages: 40,
  maxPageHeight: 16_000, // px; lo de debajo no se importa (aviso)
  maxShadows: 4,
  maxRuns: 200, // tramos de un texto con estilos mezclados (más: un solo estilo, con aviso)
} as const;

/** Tope de cualquier coordenada o medida del árbol (como `MAX_COORD` de los vectores). */
export const WEB_MAX_COORD = 100_000;
/** Familias por texto y caracteres por familia. */
const MAX_FAMILIES = 8;
const MAX_FAMILY_CHARS = 80;
/** URL de imagen (http/https) como mucho; un `data:` puede ser más largo (cabe en el tope del JSON). */
const MAX_IMAGE_URL = 2048;
const MAX_GRADIENT_STOPS = 16;

export interface WebBox { x: number; y: number; w: number; h: number } // px de página, sin girar
export interface WebBorder { w: [number, number, number, number]; c: [string, string, string, string]; style: "solid" | "dashed" | "dotted" }
export interface WebShadow { x: number; y: number; blur: number; spread: number; color: string; inset: boolean }
export interface WebStyle {
  bg?: string; // color computado rgb()/rgba() (tras parseWebTree: hex)
  bgImage?: number; // índice en tree.images
  bgFit?: "cover" | "contain" | "stretch";
  gradientStops?: string[]; // solo para el color de reserva
  border?: WebBorder;
  radius?: [number, number, number, number];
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
/** `abs`: fuera del flujo de su padre (position absolute/fixed): solo lo marca la extracción en hijos de un flex. */
export type WebNode = (
  | { k: "box"; tag: string; box: WebBox; style: WebStyle; children: WebNode[]; flex?: WebFlex }
  | { k: "text"; tag: string; box: WebBox; text: string; font: WebFont; mixed: boolean; runs?: WebRun[] }
  | { k: "image"; tag: string; box: WebBox; style: WebStyle; image: number; fit: "cover" | "contain" | "stretch" }
  | { k: "svg"; box: WebBox; svg: number } // índice en tree.svgs (XML ya serializado)
  | { k: "placeholder"; tag: WebPlaceholderTag; box: WebBox }
  | { k: "field"; tag: WebFieldTag; box: WebBox; style: WebStyle; text: string; font: WebFont; placeholder: boolean }
) & { abs?: true };
export interface WebCounts {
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
  v: 1;
  viewport: { w: number; h: number };
  page: { w: number; h: number; measuredH: number; bg: string };
  root: WebNode;
  images: string[]; // URL absoluta http(s) o data:image/…;base64 (≤ maxImages); "" = inválida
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

// ── Colores ──────────────────────────────────────────────────────────────────────────────────

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Números de una función de color moderna (`oklch(0.7 0.1 250 / 50%)`): 3 canales + alfa opcional. */
function modernArgs(body: string): { v: number; pct: boolean }[] | null {
  const parts = body.trim().split(/\s*\/\s*|\s+/);
  if (parts.length < 3 || parts.length > 4) return null;
  const out: { v: number; pct: boolean }[] = [];
  for (const p of parts) {
    if (p === "none") {
      out.push({ v: 0, pct: false });
      continue;
    }
    const m = /^(-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?)(%|deg)?$/i.exec(p);
    if (!m) return null;
    const v = Number(m[1]);
    if (!Number.isFinite(v)) return null;
    out.push({ v, pct: m[2] === "%" });
  }
  return out;
}

/** sRGB lineal → 0…255 con gamma. */
const gamma = (c: number) => 255 * clamp(c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055, 0, 1);

function oklabToRgb(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/** Colores que da `getComputedStyle` en Chrome que `parseSvgColor` no conoce: `oklab`, `oklch` y `color(srgb …)`. */
function modernColor(v: string): Rgba | null {
  const open = v.indexOf("(");
  if (open <= 0 || !v.endsWith(")")) return null;
  const fn = v.slice(0, open).trim();
  let body = v.slice(open + 1, -1);
  let space = "";
  if (fn === "color") {
    const m = /^\s*(srgb|srgb-linear)\s+(.*)$/.exec(body);
    if (!m) return null;
    space = m[1]!;
    body = m[2]!;
  } else if (fn !== "oklab" && fn !== "oklch") return null;
  const args = modernArgs(body);
  if (!args) return null;
  const alpha = args[3] ? clamp(args[3].pct ? args[3].v / 100 : args[3].v, 0, 1) : 1;
  const ch = (i: number, pctScale: number) => (args[i]!.pct ? (args[i]!.v / 100) * pctScale : args[i]!.v);
  if (fn === "color") {
    const c = [ch(0, 1), ch(1, 1), ch(2, 1)].map((x) => (space === "srgb" ? clamp(x, 0, 1) * 255 : gamma(x)));
    return [c[0]!, c[1]!, c[2]!, alpha];
  }
  const L = ch(0, 1);
  let a: number, b: number;
  if (fn === "oklab") {
    a = ch(1, 0.4);
    b = ch(2, 0.4);
  } else {
    const C = ch(1, 0.4);
    const h = (args[2]!.v * Math.PI) / 180;
    a = C * Math.cos(h);
    b = C * Math.sin(h);
  }
  const [r, g, bl] = oklabToRgb(L, a, b);
  return [r, g, bl, alpha];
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
  const rgba = parseSvgColor(v) ?? modernColor(v);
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

// ── Lectura defensiva ────────────────────────────────────────────────────────────────────────

type Rec = Record<string, unknown>;
const RESERVED = new Set(["__proto__", "constructor", "prototype"]);

/** Objeto plano (no array) o `null`. */
function rec(v: unknown): Rec | null {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return null;
  return v as Rec;
}
/** Propiedad propia (nunca del prototipo ni una clave reservada). */
function own(o: Rec, key: string): unknown {
  if (RESERVED.has(key) || !Object.hasOwn(o, key)) return undefined;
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
  border.style = oneOf(own(o, "style"), ["solid", "dashed", "dotted"] as const, "solid");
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

function flexOf(v: unknown): WebFlex | undefined {
  const o = rec(v);
  if (!o) return undefined;
  const dir = own(o, "dir");
  const gap = own(o, "gap");
  const pad = quad(own(o, "pad"), 0, WEB_MAX_COORD);
  const g = Array.isArray(gap) && gap.length === 2 ? gap.map((n) => num(n, 0, WEB_MAX_COORD)) : null;
  if (!(FLEX_DIRS as readonly unknown[]).includes(dir) || !pad || !g || g.some((n) => n === null)) return undefined;
  const keyword = (k: string) => {
    const x = own(o, k);
    return typeof x === "string" && KEYWORD.test(x) ? x : "normal";
  };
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

// ── Nodos ────────────────────────────────────────────────────────────────────────────────────

type ParsedNode = WebNode | "skip";

/**
 * Un nodo sin sus hijos (`box.children` vacío: los rellena el recorrido). `"skip"` = nodo que no se importa
 * (etiqueta prohibida, invisible); `null` = forma inválida.
 */
function nodeOf(o: Rec, ctx: Ctx): ParsedNode | null {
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
      if (runs) return { k: "text", tag, box, text: runs.map((r) => r.text).join(" ").slice(0, WEB_LIMITS.maxText), font, mixed: false, runs };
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
      return { k: "image", tag, box, style, image: index, fit: oneOf(own(o, "fit"), FITS, "cover") };
    }
    case "svg": {
      const svg = own(o, "svg");
      if (!Number.isInteger(svg) || (svg as number) < 0 || (svg as number) >= ctx.svgs) return null;
      return { k: "svg", box, svg: svg as number };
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
      const text = font ? textOf(own(o, "text") ?? "", ctx) : null;
      if (!style || !font || text === null) return null;
      return { k: "field", tag: tag as WebFieldTag, box, style, text, font, placeholder: bool(own(o, "placeholder")) };
    }
    default:
      return null;
  }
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
/** Lo que puede haber en `images`: el servidor lo usa solo para emparejar índices con lo que cargó. */
const isImageRef = (s: string) => (s.length <= MAX_IMAGE_URL && HTTP_URL.test(s)) || (s.length <= WEB_LIMITS.maxJsonChars && DATA_RASTER.test(s));

/**
 * Valida el resultado de la extracción. `raw` es la cadena JSON (lo normal: se mide antes de parsear) o un
 * valor ya parseado. Lanza `WebTreeError` si la forma global no sirve; lo demás se recorta o se descarta.
 */
export function parseWebTree(raw: unknown): WebTree {
  let data: unknown = raw;
  if (typeof raw === "string") {
    if (raw.length > WEB_LIMITS.maxJsonChars) throw new WebTreeError("tooBig", "el árbol de la página pasa de 4 MB");
    try {
      data = JSON.parse(raw);
    } catch {
      throw new WebTreeError("invalid", "el árbol de la página no es JSON válido");
    }
  }
  const top = rec(data);
  if (!top || own(top, "v") !== 1) throw new WebTreeError("invalid", "el árbol de la página no tiene la versión esperada");

  const vp = rec(own(top, "viewport"));
  const vw = vp && num(own(vp, "w"), 1, WEB_MAX_COORD), vh = vp && num(own(vp, "h"), 1, WEB_MAX_COORD);
  const pg = rec(own(top, "page"));
  const pw = pg && num(own(pg, "w"), 0, WEB_MAX_COORD), ph = pg && num(own(pg, "h"), 0, WEB_MAX_COORD);
  const pm = pg && num(own(pg, "measuredH"), 0, 10_000_000);
  if (!vw || !vh || pw === null || ph === null || pm === null) {
    throw new WebTreeError("invalid", "el árbol de la página no tiene un tamaño válido");
  }

  const images = stringList(own(top, "images"), WEB_LIMITS.maxImages, isImageRef);
  const svgs = stringList(own(top, "svgs"), WEB_LIMITS.maxSvgs, (s) => s.length <= WEB_LIMITS.maxSvgChars && /^\s*<svg[\s>]/i.test(s));

  const rawCounts = rec(own(top, "counts")) ?? blank<Rec>();
  const rawCut = rec(own(rawCounts, "cut")) ?? blank<Rec>();
  const cut = blank<WebCounts["cut"]>();
  cut.nodes = bool(own(rawCut, "nodes"));
  cut.depth = bool(own(rawCut, "depth"));
  cut.height = bool(own(rawCut, "height")) || pm > WEB_LIMITS.maxPageHeight;
  cut.text = bool(own(rawCut, "text"));

  const ctx: Ctx = { images: images.length, svgs: svgs.length, textLeft: WEB_LIMITS.maxTotalText, cut };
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
    if (nodes >= WEB_LIMITS.maxNodes || visited >= WEB_LIMITS.maxVisited) {
      cut.nodes = true;
      break;
    }
    visited++;
    if (frame.depth > WEB_LIMITS.maxDepth) {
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
  counts.lazy = countOf(own(rawCounts, "lazy"));
  counts.invalid = invalid;
  counts.cut = cut;

  const tree = blank<WebTree>();
  tree.v = 1;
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
  return tree;
}
