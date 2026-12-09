/**
 * Colores y estilo de un SVG importado (spec 023 · D2, D3): colores CSS → hex, `<style>` acotado y
 * cascada de presentación (atributo < `<style>` < `style=""`). Puro; lo usa `svgImport.ts`.
 */
import { parseLength, parseNumberList } from "../model/svgGeometry.ts";
import type { SvgElement } from "../model/svgXml.ts";
import type { StrokeCap, StrokeJoin } from "../model/types.ts";

/** Tope de `<style>` (D3). */
const MAX_CSS = 64 * 1024;
const MAX_RULES = 500;

export type Rgba = [r: number, g: number, b: number, a: number];

/** Colores con nombre de CSS (148). */
const NAMED_HEX =
  "aliceblue:f0f8ff antiquewhite:faebd7 aqua:00ffff aquamarine:7fffd4 azure:f0ffff beige:f5f5dc bisque:ffe4c4 black:000000 " +
  "blanchedalmond:ffebcd blue:0000ff blueviolet:8a2be2 brown:a52a2a burlywood:deb887 cadetblue:5f9ea0 chartreuse:7fff00 " +
  "chocolate:d2691e coral:ff7f50 cornflowerblue:6495ed cornsilk:fff8dc crimson:dc143c cyan:00ffff darkblue:00008b " +
  "darkcyan:008b8b darkgoldenrod:b8860b darkgray:a9a9a9 darkgreen:006400 darkgrey:a9a9a9 darkkhaki:bdb76b " +
  "darkmagenta:8b008b darkolivegreen:556b2f darkorange:ff8c00 darkorchid:9932cc darkred:8b0000 darksalmon:e9967a " +
  "darkseagreen:8fbc8f darkslateblue:483d8b darkslategray:2f4f4f darkslategrey:2f4f4f darkturquoise:00ced1 " +
  "darkviolet:9400d3 deeppink:ff1493 deepskyblue:00bfff dimgray:696969 dimgrey:696969 dodgerblue:1e90ff " +
  "firebrick:b22222 floralwhite:fffaf0 forestgreen:228b22 fuchsia:ff00ff gainsboro:dcdcdc ghostwhite:f8f8ff gold:ffd700 " +
  "goldenrod:daa520 gray:808080 green:008000 greenyellow:adff2f grey:808080 honeydew:f0fff0 hotpink:ff69b4 " +
  "indianred:cd5c5c indigo:4b0082 ivory:fffff0 khaki:f0e68c lavender:e6e6fa lavenderblush:fff0f5 lawngreen:7cfc00 " +
  "lemonchiffon:fffacd lightblue:add8e6 lightcoral:f08080 lightcyan:e0ffff lightgoldenrodyellow:fafad2 lightgray:d3d3d3 " +
  "lightgreen:90ee90 lightgrey:d3d3d3 lightpink:ffb6c1 lightsalmon:ffa07a lightseagreen:20b2aa lightskyblue:87cefa " +
  "lightslategray:778899 lightslategrey:778899 lightsteelblue:b0c4de lightyellow:ffffe0 lime:00ff00 limegreen:32cd32 " +
  "linen:faf0e6 magenta:ff00ff maroon:800000 mediumaquamarine:66cdaa mediumblue:0000cd mediumorchid:ba55d3 " +
  "mediumpurple:9370db mediumseagreen:3cb371 mediumslateblue:7b68ee mediumspringgreen:00fa9a mediumturquoise:48d1cc " +
  "mediumvioletred:c71585 midnightblue:191970 mintcream:f5fffa mistyrose:ffe4e1 moccasin:ffe4b5 navajowhite:ffdead " +
  "navy:000080 oldlace:fdf5e6 olive:808000 olivedrab:6b8e23 orange:ffa500 orangered:ff4500 orchid:da70d6 " +
  "palegoldenrod:eee8aa palegreen:98fb98 paleturquoise:afeeee palevioletred:db7093 papayawhip:ffefd5 peachpuff:ffdab9 " +
  "peru:cd853f pink:ffc0cb plum:dda0dd powderblue:b0e0e6 purple:800080 rebeccapurple:663399 red:ff0000 " +
  "rosybrown:bc8f8f royalblue:4169e1 saddlebrown:8b4513 salmon:fa8072 sandybrown:f4a460 seagreen:2e8b57 " +
  "seashell:fff5ee sienna:a0522d silver:c0c0c0 skyblue:87ceeb slateblue:6a5acd slategray:708090 slategrey:708090 " +
  "snow:fffafa springgreen:00ff7f steelblue:4682b4 tan:d2b48c teal:008080 thistle:d8bfd8 tomato:ff6347 " +
  "turquoise:40e0d0 violet:ee82ee wheat:f5deb3 white:ffffff whitesmoke:f5f5f5 yellow:ffff00 yellowgreen:9acd32";

let namedColors: ReadonlyMap<string, string> | null = null;
function namedColor(name: string): string | undefined {
  namedColors ??= new Map(NAMED_HEX.split(" ").map((pair) => pair.split(":") as [string, string]));
  return namedColors.get(name);
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function hexColor(h: string): Rgba | null {
  for (const ch of h) if (!((ch >= "0" && ch <= "9") || (ch >= "a" && ch <= "f"))) return null;
  const x = (s: string) => parseInt(s, 16);
  if (h.length === 3 || h.length === 4) {
    const [r, g, b, a = "f"] = [...h];
    return [x(r! + r), x(g! + g), x(b! + b), x(a + a) / 255];
  }
  if (h.length === 6 || h.length === 8) return [x(h.slice(0, 2)), x(h.slice(2, 4)), x(h.slice(4, 6)), h.length === 8 ? x(h.slice(6, 8)) / 255 : 1];
  return null;
}

/** Argumentos de rgb()/hsl(): 3 números (o %) y alfa opcional tras coma o «/». */
function fnArgs(body: string): { v: number; pct: boolean }[] | null {
  const parts: { v: number; pct: boolean }[] = [];
  for (const tok of body.replace(/\//g, " ").split(/[\s,]+/)) {
    if (!tok) continue;
    const pct = tok.endsWith("%");
    const raw = pct ? tok.slice(0, -1) : tok.endsWith("deg") ? tok.slice(0, -3) : tok;
    const nums = parseNumberList(raw);
    if (!nums || nums.length !== 1) return null;
    parts.push({ v: nums[0]!, pct });
  }
  return parts.length === 3 || parts.length === 4 ? parts : null;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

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

/** CSS lab() usa blanco D50. La matriz incluye la adaptación de Bradford a D65 antes de sRGB. */
function labToRgb(lightness: number, a: number, b: number): [number, number, number] {
  const f = (clamp(lightness, 0, 100) + 16) / 116;
  const inverse = (v: number) => v > 6 / 29 ? v ** 3 : 3 * (6 / 29) ** 2 * (v - 4 / 29);
  const x = 0.964296 * inverse(f + a / 500);
  const y = inverse(f);
  const z = 0.825105 * inverse(f - b / 200);
  return [
    gamma(3.13413596 * x - 1.61738633 * y - 0.49066195 * z),
    gamma(-0.97879550 * x + 1.91625457 * y + 0.03344273 * z),
    gamma(0.07195538 * x - 0.22897683 * y + 1.40538606 * z),
  ];
}

/** Colores modernos que da `getComputedStyle` en Chrome (`oklab`, `oklch`, `color(srgb …)`): los usan los SVG de una web
 * importada con tokens en oklch (Tailwind v4), no solo los estilos de las cajas. */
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
  } else if (fn !== "oklab" && fn !== "oklch" && fn !== "lab") return null;
  const args = modernArgs(body);
  if (!args) return null;
  const alpha = args[3] ? clamp(args[3].pct ? args[3].v / 100 : args[3].v, 0, 1) : 1;
  const ch = (i: number, pctScale: number) => (args[i]!.pct ? (args[i]!.v / 100) * pctScale : args[i]!.v);
  if (fn === "lab") return [...labToRgb(ch(0, 100), ch(1, 125), ch(2, 125)), alpha];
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

/** Color CSS → RGBA (hex, rgb()/rgba(), hsl()/hsla(), oklab()/oklch()/color(srgb …), nombres, transparent); `null` si no se entiende. */
export function parseSvgColor(raw: string): Rgba | null {
  const v = raw.trim().toLowerCase();
  if (v.length === 0 || v.length > 100) return null;
  if (v.startsWith("#")) return hexColor(v.slice(1));
  if (v === "transparent") return [0, 0, 0, 0];
  const open = v.indexOf("(");
  if (open > 0 && v.endsWith(")")) {
    const fn = v.slice(0, open).trim();
    if (fn === "oklab" || fn === "oklch" || fn === "lab" || fn === "color") return modernColor(v);
    const args = fnArgs(v.slice(open + 1, -1));
    if (!args) return null;
    const alpha = args[3] ? clamp(args[3].pct ? args[3].v / 100 : args[3].v, 0, 1) : 1;
    if (fn === "rgb" || fn === "rgba") {
      const c = args.slice(0, 3).map((a) => clamp(a.pct ? (a.v * 255) / 100 : a.v, 0, 255));
      return [c[0]!, c[1]!, c[2]!, alpha];
    }
    if (fn === "hsl" || fn === "hsla") {
      const h = ((args[0]!.v % 360) + 360) % 360;
      const [r, g, b] = hslToRgb(h, clamp(args[1]!.v / 100, 0, 1), clamp(args[2]!.v / 100, 0, 1));
      return [r, g, b, alpha];
    }
    return null;
  }
  const hex = namedColor(v);
  return hex ? hexColor(hex) : null;
}

const hex2 = (n: number) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, "0").toUpperCase();

/** RGBA × opacidad → `#RRGGBB` o `#RRGGBBAA`. */
export function toHex([r, g, b, a]: Rgba, opacity: number): string {
  const alpha = clamp(a * opacity, 0, 1);
  const base = `#${hex2(r)}${hex2(g)}${hex2(b)}`;
  return alpha >= 1 - 1e-6 ? base : base + hex2(alpha * 255);
}

// ── Estilo (D2, D3) ──────────────────────────────────────────────────────────────────────────

const STYLE_PROPS = new Set([
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-opacity", "stroke-width", "stroke-linecap", "stroke-linejoin",
  "stroke-dasharray", "opacity", "display", "visibility", "color", "stop-color", "stop-opacity",
]);

export type Decls = Record<string, string>;
const decls = (): Decls => Object.create(null) as Decls;

/** Valor aceptable: sin `url(` salvo `url(#id)`, sin `@import` ni `expression(`. */
function cleanValue(raw: string): string | null {
  let v = raw.trim();
  const imp = v.toLowerCase().lastIndexOf("!important");
  if (imp >= 0) v = v.slice(0, imp).trim();
  if (!v || v.length > 300) return null;
  const lower = v.toLowerCase();
  if (lower.includes("@import") || lower.includes("expression(") || lower.includes("javascript:")) return null;
  let at = lower.indexOf("url(");
  while (at >= 0) {
    let k = at + 4;
    while (lower[k] === " " || lower[k] === '"' || lower[k] === "'") k++;
    if (lower[k] !== "#") return null;
    at = lower.indexOf("url(", k);
  }
  return v;
}

/** `prop: valor; …` → declaraciones admitidas. */
function parseDecls(text: string, into: Decls): Decls {
  for (const part of text.split(";")) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    const prop = part.slice(0, colon).trim().toLowerCase();
    if (!STYLE_PROPS.has(prop)) continue;
    const value = cleanValue(part.slice(colon + 1));
    if (value !== null) into[prop] = value;
  }
  return into;
}

export interface Rule {
  el: string | null;
  cls: string | null;
  specificity: number;
  order: number;
  decls: Decls;
}

function isIdent(s: string): boolean {
  if (!s) return false;
  for (let k = 0; k < s.length; k++) {
    const c = s[k]!;
    const ok = (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_" || c === "-" || (k > 0 && c >= "0" && c <= "9");
    if (!ok) return false;
  }
  return true;
}

/** `.clase`, `elemento` o `elemento.clase`; cualquier otro selector → `null`. */
function simpleSelector(raw: string): { el: string | null; cls: string | null } | null {
  const sel = raw.trim();
  const dot = sel.indexOf(".");
  const el = dot < 0 ? sel : sel.slice(0, dot);
  const cls = dot < 0 ? null : sel.slice(dot + 1);
  if (el && !isIdent(el)) return null;
  if (cls !== null && !isIdent(cls)) return null;
  if (!el && cls === null) return null;
  return { el: el ? el.toLowerCase() : null, cls };
}

/** Índice del `}` que cierra el bloque abierto en `open` (anidado), o el final. */
function blockEnd(css: string, open: number): number {
  let depth = 0;
  for (let k = open; k < css.length; k++) {
    if (css[k] === "{") depth++;
    else if (css[k] === "}" && --depth === 0) return k;
  }
  return css.length - 1;
}

/** Hoja de `<style>` acotada (D3): reglas simples; lo demás se ignora con un único aviso. */
export function parseSvgCss(source: string, counters: { styleRules: boolean }): Rule[] {
  let raw = source;
  if (raw.length > MAX_CSS) {
    raw = raw.slice(0, MAX_CSS);
    counters.styleRules = true;
  }
  // Fuera comentarios /* */.
  let css = "";
  for (let k = 0; k < raw.length; ) {
    const open = raw.indexOf("/*", k);
    if (open < 0) {
      css += raw.slice(k);
      break;
    }
    css += raw.slice(k, open) + " ";
    const close = raw.indexOf("*/", open + 2);
    k = close < 0 ? raw.length : close + 2;
  }
  const rules: Rule[] = [];
  let order = 0;
  let i = 0;
  while (i < css.length) {
    while (i < css.length && (css[i] === " " || css[i] === "\n" || css[i] === "\t" || css[i] === "\r")) i++;
    if (i >= css.length) break;
    const brace = css.indexOf("{", i);
    const semi = css.indexOf(";", i);
    if (css[i] === "@") {
      counters.styleRules = true;
      // @import …; o @media … { … }
      if (brace < 0 || (semi >= 0 && semi < brace)) {
        i = semi < 0 ? css.length : semi + 1;
      } else i = blockEnd(css, brace) + 1;
      continue;
    }
    if (brace < 0) {
      counters.styleRules = true;
      break;
    }
    const close = css.indexOf("}", brace + 1);
    const nested = css.indexOf("{", brace + 1);
    if (close < 0 || (nested >= 0 && nested < close)) {
      counters.styleRules = true;
      i = blockEnd(css, brace) + 1;
      continue;
    }
    const selectorText = css.slice(i, brace);
    const body = parseDecls(css.slice(brace + 1, close), decls());
    i = close + 1;
    if (rules.length >= MAX_RULES) {
      counters.styleRules = true;
      continue;
    }
    order++;
    for (const part of selectorText.split(",")) {
      // Una lista también crea una regla por selector: no puede saltarse el tope del parser.
      if (rules.length >= MAX_RULES) {
        counters.styleRules = true;
        break;
      }
      const sel = simpleSelector(part);
      if (!sel) {
        counters.styleRules = true;
        continue;
      }
      rules.push({ ...sel, specificity: sel.cls !== null ? (sel.el ? 11 : 10) : 1, order, decls: body });
    }
  }
  return rules;
}

/** Valores ya calculados que se heredan. `fill`, `stroke` y `color` quedan como texto: se resuelven en cada forma. */
export interface Computed {
  fill: string;
  fillOpacity: number;
  fillRule: "nonzero" | "evenodd";
  stroke: string;
  strokeOpacity: number;
  strokeWidth: number;
  cap: StrokeCap;
  join: StrokeJoin;
  dashed: boolean;
  color: string;
  visible: boolean;
}

export const INITIAL: Computed = {
  fill: "black", fillOpacity: 1, fillRule: "nonzero", stroke: "none", strokeOpacity: 1, strokeWidth: 1,
  cap: "butt", join: "miter", dashed: false, color: "black", visible: true,
};

const PRESENTATION = ["fill", "fill-opacity", "fill-rule", "stroke", "stroke-opacity", "stroke-width", "stroke-linecap",
  "stroke-linejoin", "stroke-dasharray", "opacity", "display", "visibility", "color", "stop-color", "stop-opacity"];

export function unitValue(v: string | undefined): number | null {
  if (v === undefined) return null;
  const t = v.trim();
  const pct = t.endsWith("%");
  const nums = parseNumberList(pct ? t.slice(0, -1) : t);
  if (!nums || nums.length !== 1) return null;
  return clamp(pct ? nums[0]! / 100 : nums[0]!, 0, 1);
}

export interface Styler {
  rules: Rule[];
}

/** Declaraciones efectivas de un elemento: atributo de presentación < `<style>` < `style=""`. */
export function declared(el: SvgElement, styler: Styler): Decls {
  const out = decls();
  for (const prop of PRESENTATION) {
    const v = el.attrs[prop];
    if (v === undefined) continue;
    const clean = cleanValue(v);
    if (clean !== null) out[prop] = clean;
  }
  if (styler.rules.length) {
    const classes = (el.attrs.class ?? "").split(/\s+/).filter(Boolean);
    const matched = styler.rules.filter((r) => (r.el === null || r.el === el.name) && (r.cls === null || classes.includes(r.cls)));
    matched.sort((a, b) => a.specificity - b.specificity || a.order - b.order);
    for (const r of matched) Object.assign(out, r.decls);
  }
  if (el.attrs.style) parseDecls(el.attrs.style, out);
  return out;
}

export interface ElementStyle {
  style: Computed;
  opacity: number;
  display: boolean;
  decls: Decls;
}

export function computeStyle(el: SvgElement, parent: Computed, styler: Styler): ElementStyle {
  const d = declared(el, styler);
  const s: Computed = { ...parent };
  const get = (p: string) => {
    const v = d[p];
    return v === undefined || v.trim().toLowerCase() === "inherit" ? undefined : v.trim();
  };
  const fill = get("fill");
  if (fill !== undefined) s.fill = fill;
  const stroke = get("stroke");
  if (stroke !== undefined) s.stroke = stroke;
  const color = get("color");
  if (color !== undefined) s.color = color;
  const fo = unitValue(get("fill-opacity"));
  if (fo !== null) s.fillOpacity = fo;
  const so = unitValue(get("stroke-opacity"));
  if (so !== null) s.strokeOpacity = so;
  const rule = get("fill-rule")?.toLowerCase();
  if (rule === "evenodd" || rule === "nonzero") s.fillRule = rule;
  const sw = get("stroke-width");
  if (sw !== undefined) {
    const n = parseLength(sw);
    if (n !== null && n >= 0) s.strokeWidth = n;
  }
  const cap = get("stroke-linecap")?.toLowerCase();
  if (cap === "butt" || cap === "round" || cap === "square") s.cap = cap;
  const join = get("stroke-linejoin")?.toLowerCase();
  if (join === "miter" || join === "round" || join === "bevel") s.join = join;
  else if (join === "miter-clip" || join === "arcs") s.join = "miter";
  const dash = get("stroke-dasharray");
  if (dash !== undefined) {
    if (dash.toLowerCase() === "none") s.dashed = false;
    else {
      const nums = parseNumberList(dash.replace(/px/g, ""));
      if (nums) s.dashed = nums.some((n) => n > 0) && nums.every((n) => n >= 0);
    }
  }
  const vis = get("visibility")?.toLowerCase();
  if (vis === "hidden" || vis === "collapse") s.visible = false;
  else if (vis === "visible") s.visible = true;
  const opacity = unitValue(d.opacity) ?? 1;
  const display = (d.display ?? "").trim().toLowerCase() !== "none";
  return { style: s, opacity, display, decls: d };
}
