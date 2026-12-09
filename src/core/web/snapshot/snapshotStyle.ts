/**
 * Estilos computados del snapshot → `WebStyle` / `WebFont` / `WebFlex` del `WebTree v2` (spec 066 · F1-T4). Puro.
 *
 * Comparte el árbol con el extractor v1 (`server/web/extract.ts · styleOf/fontOf/flexOf`) y añade evidencia v2 con más
 * fidelidad: colores ya en hex (`cssColorToHex`), radios en % y solapados escalados como CSS, bordes por lado
 * (un lado `none`/`hidden` pesa 0), varias sombras (≤ `WEB_LIMITS.maxShadows`), `overflow` ≠ `visible` recorta
 * (D2) y fondos con `url()` → índice de `tree.images`, compartido con las `<img>` (`currentSourceURL`).
 *
 * Todo lo que se lee son **datos de la página**: los valores se parsean con expresiones acotadas y nunca se copian
 * tal cual a la salida salvo colores ya validados, familias limpias y URLs que pasan `webImageRef` (las mismas
 * reglas que `parseWebTree`, incluidas las referencias efímeras v2). El árbol vuelve a pasar `parseWebTree` en el hilo principal.
 *
 * Fuera de aquí (para F1-T8): `transformed`/`rot` los da `snapshotGeometry` (F1-T3); la visibilidad, el orden y
 * el recorte de descendientes, `snapshotTree`; el texto y los campos, `snapshotText`.
 */
import {
  cssColorToHex,
  isTransientWebImageRef,
  WEB_LIMITS,
  WEB_MAX_COORD,
  webFlexKeyword,
  type WebBorder,
  type WebFlex,
  type WebFont,
  type WebShadow,
  type WebSizeLimits,
  type WebStyle,
  type WebVisualIssue,
} from "../webTree.ts";
import { MAX_BLUR, MAX_FILLS, MAX_IMAGE_FILLS } from "../../model/paints.ts";
import { BLEND_MODES } from "../../model/types.ts";
import { cssGradient, cssGradientFallback, cssGradientTile, cssPosition, splitCssList } from "./snapshotPaint.ts";
import { type SnapshotDocument, type SnapshotRect, type SnapshotStyle, snapshotStyle } from "./snapshotTypes.ts";

// ─── Imágenes ─────────────────────────────────────────────────────────────────────────────────────────────────

/** URL http(s) como mucho (la misma cifra que v1 y `parseWebTree`). */
export const WEB_IMAGE_MAX_URL = 2048;
/** Caracteres de una imagen `data:` (la misma cifra que v1: las mayores quedan como rectángulo gris). */
export const WEB_IMAGE_MAX_DATA_URL = 1_500_000;

const HTTP_URL = /^https?:\/\/[^\s"'`<>\\{}]+$/i;
const DATA_RASTER = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|svg\+xml);base64,[A-Za-z0-9+/=]+$/i;

/**
 * URL de imagen admisible en `tree.images` o `null`: http(s) ≤ 2048 sin espacios ni comillas, o
 * `data:image/<raster>;base64,…` ≤ 1,5 M caracteres. Cualquier otra cosa (`javascript:`, `blob:`, `file:`,
 * relativas, `data:` sin base64) se descarta: el nodo queda como «Imagen no disponible».
 */
export function webImageRef(url: string): string | null {
  if (typeof url !== "string" || url.length === 0) return null;
  if (url.length <= WEB_IMAGE_MAX_URL && HTTP_URL.test(url)) return url;
  if (url.length <= WEB_IMAGE_MAX_DATA_URL && url.length <= WEB_LIMITS.maxJsonChars && DATA_RASTER.test(url)) return url;
  return null;
}

/** Lista de imágenes del árbol (`tree.images`), deduplicada y con tope. F1-T8 copia `urls` al árbol. */
export interface WebImageList {
  /** URLs en orden de alta; el índice es el que llevan `bgImage` e `image`. */
  readonly urls: readonly string[];
  /** Índice de `url` (la misma URL, el mismo índice) o `-1` si no pasa la política o la lista está llena. */
  add(url: string): number;
}

export function createWebImageList(max: number = WEB_LIMITS.maxImages, transient = false): WebImageList {
  const urls: string[] = [];
  const at = new Map<string, number>();
  return {
    urls,
    add(url: string): number {
      const ok = webImageRef(url) ?? (transient && isTransientWebImageRef(url) ? url : null);
      if (ok === null) return -1;
      const known = at.get(ok);
      if (known !== undefined) return known;
      if (urls.length >= max) return -1;
      urls.push(ok);
      at.set(ok, urls.length - 1);
      return urls.length - 1;
    },
  };
}

// ─── Lectura básica ───────────────────────────────────────────────────────────────────────────────────────────

const r2 = (n: number) => Math.round(Math.max(-WEB_MAX_COORD, Math.min(WEB_MAX_COORD, n)) * 100) / 100;

/** Primer número de un valor computado en px (`"12.5px"` → 12,5); `0` si no hay. */
function px(v: string): number {
  const m = /^\s*(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/i.exec(v);
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) ? n : 0;
}

/** Divide por comas de nivel superior (fuera de paréntesis): `a(1, 2), b` → `["a(1, 2)", "b"]`. */

/** Colores dentro de un valor compuesto (sombras, degradados): funciones de color sin anidar o hex. */
const SIMPLE_BLUR = /^blur\([\d.]+px\)$/;
const COLOR_IN = /(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb|color)\([^()]*\)|#[0-9a-f]{3,8}\b/gi;

/** Valor computado de `prop` en el layout `layout` (`""` si no vino). */
const st = (doc: SnapshotDocument, layout: number, prop: SnapshotStyle) => snapshotStyle(doc.layout, layout, prop);

/** Color visible (alfa > 0) en hex o `undefined`. */
function visibleHex(raw: string): string | undefined {
  const hex = cssColorToHex(raw);
  return hex && !(hex.length === 9 && hex.endsWith("00")) ? hex : undefined;
}

/**
 * ¿El layout trae estilos propios? Los layouts del documento llegan con la fila vacía y algunos layouts de texto
 * también (heredan): quien necesite la fuente usa `styledLayoutOf`.
 */
export function hasStyles(doc: SnapshotDocument, layout: number): boolean {
  return st(doc, layout, "font-size") !== "" || st(doc, layout, "display") !== "";
}

/**
 * Layout con estilos para leer la fuente de `layout`: él mismo si los trae; si no, el primero de su nodo y, si
 * tampoco, el del antepasado más cercano con layout (un layout de texto hereda del elemento que lo contiene).
 * `-1` si no hay ninguno.
 */
export function styledLayoutOf(doc: SnapshotDocument, layout: number): number {
  if (layout >= 0 && layout < doc.layout.count && hasStyles(doc, layout)) return layout;
  let node = layout >= 0 && layout < doc.layout.count ? doc.layout.node[layout]! : -1;
  // `parent[i] < i` (garantía del lector): el bucle termina.
  while (node >= 0) {
    const first = doc.layout.firstOfNode[node]!;
    if (first >= 0 && hasStyles(doc, first)) return first;
    node = doc.nodes.parent[node]!;
  }
  return -1;
}

// ─── Estilo de caja ───────────────────────────────────────────────────────────────────────────────────────────

/** Resultado de `webStyleOf`. */
export interface WebStyleResult {
  style: WebStyle;
  /** Pinta algo propio (fondo, imagen, degradado, borde, sombra o desenfoque de fondo): v1 lo llama `painted`. */
  painted: boolean;
  /** Tenía un degradado (cuenta en `counts.gradients`; solo se conserva el color de reserva). */
  gradient: boolean;
}

export interface WebStyleOptions {
  /** Lista de imágenes del árbol (fondos con `url()`). Sin ella, los fondos de imagen se ignoran. */
  images?: WebImageList;
  /**
   * Caja **sin girar** del elemento (la de `snapshotGeometry`); por defecto, `bounds` del layout. Sirve para los
   * radios en % y para escalar radios que se solapan.
   */
  box?: SnapshotRect;
}

const BORDER_SIDES = ["top", "right", "bottom", "left"] as const;
type Side = (typeof BORDER_SIDES)[number];
const widthProp = (s: Side) => `border-${s}-width` as SnapshotStyle;
const styleProp = (s: Side) => `border-${s}-style` as SnapshotStyle;
const colorProp = (s: Side) => `border-${s}-color` as SnapshotStyle;
const noLine = (style: string) => style === "" || style === "none" || style === "hidden";

function borderOf(doc: SnapshotDocument, layout: number, fallbackColor: string): WebBorder | undefined {
  const w: number[] = [];
  const c: string[] = [];
  let style: WebBorder["style"] | null = null;
  const styles: WebBorder["style"][] = [];
  let visible = false;
  for (const side of BORDER_SIDES) {
    const kind = st(doc, layout, styleProp(side));
    const width = noLine(kind) ? 0 : Math.min(1000, Math.max(0, px(st(doc, layout, widthProp(side)))));
    const color = cssColorToHex(st(doc, layout, colorProp(side))) ?? fallbackColor;
    w.push(r2(width));
    c.push(color);
    const stroke = kind === "dashed" || kind === "dotted" ? kind : "solid";
    styles.push(stroke);
    if (width > 0) {
      style ??= stroke;
      if (!(color.length === 9 && color.endsWith("00"))) visible = true;
    }
  }
  // Un borde que solo ocupa sitio (transparente) no se pinta; el sitio ya está en `flex.pad`.
  if (!visible || style === null) return undefined;
  return { w: w as WebBorder["w"], c: c as WebBorder["c"], style, ...(styles.some((s, i) => w[i]! > 0 && s !== style) ? { styles: styles as WebBorder["styles"] } : {}) };
}

const CORNERS = [
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-right-radius",
  "border-bottom-left-radius",
] as const satisfies readonly SnapshotStyle[];

/**
 * Radios (tl, tr, br, bl) en px. Un valor elíptico (`"10px 20px"`) usa el primero; un % se mide sobre el lado
 * menor (un 50 % de un cuadrado es un círculo). Si dos radios vecinos no caben en su lado, todos se escalan por el
 * mismo factor, como hace CSS (`999px` en una píldora de 24 px de alto = 12 px).
 */
function radiusOf(doc: SnapshotDocument, layout: number, box: SnapshotRect): WebStyle["radius"] {
  const short = Math.max(0, Math.min(box.w, box.h));
  const r = CORNERS.map((prop) => {
    const first = st(doc, layout, prop).trim().split(/\s+/)[0] ?? "";
    const n = first.endsWith("%") ? (px(first) / 100) * short : px(first);
    return Math.max(0, Math.min(WEB_MAX_COORD, n));
  }) as [number, number, number, number];
  if (!r.some((n) => n > 0)) return undefined;
  const [tl, tr, br, bl] = r;
  const fit = (side: number, a: number, b: number) => (a + b > side && a + b > 0 ? side / (a + b) : 1);
  const f = Math.min(1, fit(box.w, tl, tr), fit(box.w, bl, br), fit(box.h, tl, bl), fit(box.h, tr, br));
  return r.map((n) => r2(n * Math.max(0, f))) as [number, number, number, number];
}

function hasEllipticalRadius(doc: SnapshotDocument, layout: number, box: SnapshotRect): boolean {
  const size = (value: string, reference: number) => value.endsWith("%") ? px(value) * reference / 100 : px(value);
  return CORNERS.some((prop) => {
    const [x = "", y = x] = st(doc, layout, prop).trim().split(/\s+/);
    return Math.abs(size(x, box.w) - size(y, box.h)) >= 0.01;
  });
}

/** `box-shadow` computado (`rgba(…) 0px 2px 6px 0px [inset], …`) → ≤ `maxShadows` sombras visibles. */
export function shadowsOf(raw: string): WebShadow[] {
  if (!raw || raw === "none" || raw.length > 4000) return [];
  const out: WebShadow[] = [];
  for (const part of splitCssList(raw, 16)) {
    if (out.length >= WEB_LIMITS.maxShadows) break;
    const colorText = part.match(COLOR_IN)?.[0] ?? "";
    const color = colorText ? visibleHex(colorText) : "#000000";
    if (!color) continue;
    const rest = colorText ? part.replace(colorText, " ") : part;
    const lens = (rest.match(/-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?px|(?<![\w.])0(?![\w.])/gi) ?? []).map(px);
    if (lens.length < 2) continue;
    const s: WebShadow = {
      x: r2(Math.max(-10_000, Math.min(10_000, lens[0]!))),
      y: r2(Math.max(-10_000, Math.min(10_000, lens[1]!))),
      blur: r2(Math.max(0, Math.min(10_000, lens[2] ?? 0))),
      spread: r2(Math.max(-10_000, Math.min(10_000, lens[3] ?? 0))),
      color,
      inset: /\binset\b/i.test(rest),
    };
    // Sin desplazamiento, desenfoque ni extensión no se ve.
    if (s.x === 0 && s.y === 0 && s.blur === 0 && s.spread === 0) continue;
    out.push(s);
  }
  return out;
}

/** Radio de `blur(Npx)` dentro de `filter`/`backdrop-filter`; `0` si no hay. */
function blurOf(raw: string): number {
  const m = /(?:^|\s)blur\(\s*(-?(?:\d+\.?\d*|\.\d+))px\s*\)/.exec(raw);
  return m ? Math.max(0, Math.min(10_000, Number(m[1]))) : 0;
}

/** Primera `url(…)` de `background-image` (valor computado: comillas dobles y absoluta). */
function firstUrl(raw: string): string {
  const m = /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^\s"')]+))\s*\)/.exec(raw);
  if (!m) return "";
  const v = m[1] ?? m[2] ?? m[3] ?? "";
  return v.replace(/\\(["'\\])/g, "$1");
}

/** Imagen generada por un pseudo-elemento. Solo URLs computadas que pasan el inventario común. */
export function webGeneratedImage(doc: SnapshotDocument, layout: number): string {
  const content = st(doc, layout, "content");
  return content.startsWith("url(") ? firstUrl(content) : "";
}

type FilterEffect = "filter" | "filtered" | "hidden";
const FILTER_FUNCTION = /([a-z-]+)\(/y;
const FILTER_AMOUNT = /^(\d+(?:\.\d*)?|\.\d+)(%)?$/;
const COLOR_FILTERS = new Set(["brightness", "contrast", "grayscale", "hue-rotate", "invert", "saturate", "sepia", "drop-shadow"]);

function filterAmount(raw: string): number | undefined {
  const amount = FILTER_AMOUNT.exec(raw.trim());
  if (amount) return Number(amount[1]) / (amount[2] ? 100 : 1);
  return undefined;
}

/** Un filtro de color normalmente conserva el alfa y la tinta. Un valor degenerado puede uniformar la región. */
export function webFilterEffect(raw: string): FilterEffect | undefined {
  if (!raw || raw === "none") return undefined;
  if (raw.length > 4000 || /url\(|\\/i.test(raw)) return "filtered";
  if (SIMPLE_BLUR.test(raw)) return blurOf(raw) <= MAX_BLUR ? undefined : "filtered";
  let opacityReduced = false;
  let approximated = false;
  let at = 0;
  while (at < raw.length) {
    FILTER_FUNCTION.lastIndex = at;
    const token = FILTER_FUNCTION.exec(raw);
    if (!token) return "filtered";
    const name = token[1]!;
    const start = FILTER_FUNCTION.lastIndex;
    let end = start, depth = 1;
    for (; end < raw.length; end++) {
      if (raw[end] === "(") depth++;
      else if (raw[end] === ")" && --depth === 0) break;
    }
    if (depth !== 0) return "filtered";
    const value = raw.slice(start, end);
    if (name === "opacity") {
      const opacity = filterAmount(value);
      if (opacity === undefined) return "filtered";
      if (opacity === 0) return "hidden";
      if (opacity < 1) opacityReduced = true;
    } else {
      if (!COLOR_FILTERS.has(name) && (name !== "blur" || !SIMPLE_BLUR.test(`blur(${value})`) || px(value) > MAX_BLUR)) return "filtered";
      if (((name === "brightness" || name === "contrast") && filterAmount(value) === 0) ||
        (name === "invert" && filterAmount(value) === 0.5)) return "filtered";
      approximated = true;
    }
    at = end + 1;
    while (raw[at] === " ") at++;
  }
  return opacityReduced ? "filtered" : approximated ? "filter" : undefined;
}

const ZERO_INSET = /^(?:0(?:px|%)?)(?:\s+0(?:px|%)?){0,3}$/;
const PX_RADIUS = /^(?:0|(?:\d+(?:\.\d*)?|\.\d+)px)$/;

/** Recorte de caja de borde, sin desplazamientos ni radios elípticos. */
export function webInsetClip(doc: SnapshotDocument, layout: number): WebStyle["insetClip"] {
  const raw = st(doc, layout, "clip-path");
  if (raw.length > 120) return undefined;
  const match = /^inset\(([^()]+)\)(?: border-box)?$/.exec(raw);
  if (!match) return undefined;
  const [inset, round = "0", ...extra] = match[1]!.trim().split(/\s+round\s+/);
  if (extra.length || !ZERO_INSET.test(inset!)) return undefined;
  const values = round.trim().split(/\s+/);
  if (values.length > 4 || values.some((v) => !PX_RADIUS.test(v) || px(v) > WEB_MAX_COORD)) return undefined;
  const [tl, tr = tl, br = tl, bl = tr] = values.map(px);
  return [tl!, tr!, br!, bl!];
}

export function webConcealment(doc: SnapshotDocument, layout: number, inset?: WebStyle["insetClip"]): "mask" | "filtered" | "hidden" | undefined {
  const filter = webFilterEffect(st(doc, layout, "filter"));
  if (filter === "hidden") return filter;
  const mask = st(doc, layout, "mask-image");
  const path = st(doc, layout, "clip-path");
  const clip = st(doc, layout, "clip");
  const position = st(doc, layout, "position");
  if (mask && mask !== "none" || path && path !== "none" && !inset ||
      clip && clip !== "auto" && (position === "absolute" || position === "fixed")) return "mask";
  return filter === "filtered" ? filter : undefined;
}

/**
 * ¿Recorta su contenido? `overflow-x`/`overflow-y` ≠ `visible`, salvo en `html`/`body`, que pasan su `overflow` al
 * viewport (CSS Overflow 3 § 3.3) y no recortan nada dentro de la página. Regla única: la usan `composeTree` (qué
 * descendientes se descartan por quedar fuera) y `webStyleOf` (`clipsContent`), para que nunca discrepen.
 */
export function webClipsOverflow(doc: SnapshotDocument, layout: number): boolean {
  if (layout < 0 || layout >= doc.layout.count) return false;
  const ox = st(doc, layout, "overflow-x"), oy = st(doc, layout, "overflow-y");
  if ((ox === "" || ox === "visible") && (oy === "" || oy === "visible")) return false;
  const name = (doc.nodes.name[doc.layout.node[layout]!] ?? "").toLowerCase();
  return name !== "html" && name !== "body";
}

/**
 * Estilo de caja de un layout (fondo, imagen o degradado de fondo, borde por lado, radios, sombras, opacidad,
 * recorte, desenfoques). No calcula `transformed` (geometría, F1-T3).
 */
export function webStyleOf(doc: SnapshotDocument, layout: number, opts: WebStyleOptions = {}): WebStyleResult {
  const style: WebStyle = {};
  let painted = false;
  let gradient = false;
  if (layout < 0 || layout >= doc.layout.count) return { style, painted, gradient };
  const box = opts.box ?? doc.layout.bounds[layout]!;

  const bg = visibleHex(st(doc, layout, "background-color"));
  if (bg) {
    style.bg = bg;
    painted = true;
  }
  const issue = (kind: WebVisualIssue) => {
    const issues = style.issues ??= [];
    if (!issues.includes(kind)) issues.push(kind);
  };
  const has = (prop: SnapshotStyle) => {
    const value = st(doc, layout, prop);
    return value !== "" && value !== "none" && value !== "normal";
  };
  const bgi = st(doc, layout, "background-image");
  if (has("background-image")) {
    const layers = splitCssList(bgi, MAX_FILLS);
    const sizes = splitCssList(st(doc, layout, "background-size"), MAX_FILLS);
    const xs = splitCssList(st(doc, layout, "background-position-x"), MAX_FILLS);
    const ys = splitCssList(st(doc, layout, "background-position-y"), MAX_FILLS);
    const repeats = splitCssList(st(doc, layout, "background-repeat"), MAX_FILLS);
    const origins = splitCssList(st(doc, layout, "background-origin"), MAX_FILLS);
    const clips = splitCssList(st(doc, layout, "background-clip"), MAX_FILLS);
    const entry = (list: string[], index: number) => list[index % list.length] ?? "";
    let imageLayers = 0;
    if (layers.length >= MAX_FILLS) issue("background");
    for (const [i, layer] of layers.slice(0, MAX_FILLS - 1).entries()) {
      if (layer === "none") continue;
      const size = entry(sizes, i), origin = entry(origins, i), clip = entry(clips, i);
      const repeat = entry(repeats, i);
      const x = entry(xs, i), y = entry(ys, i);
      const paddedOrigin = origin === "padding-box" && BORDER_SIDES.some((side) => px(st(doc, layout, widthProp(side))) > 0);
      const clipped = !!clip && clip !== "border-box";
      const url = /^url\(/i.test(layer) ? firstUrl(layer) : "";
      if (url) {
        const pos = x && y ? cssPosition(`${x} ${y}`) : undefined;
        if ((x && y && !pos) || paddedOrigin || clipped || (size && !["cover", "contain", "100% 100%"].includes(size))) issue("background");
        if (repeat && repeat !== "no-repeat" && size !== "cover" && size !== "100% 100%") issue("background");
        const image = imageLayers < MAX_IMAGE_FILLS ? opts.images?.add(url) ?? -1 : -1;
        if (image >= 0) {
          imageLayers++;
          (style.backgrounds ??= []).push({ type: "image", image, fit: size === "contain" ? "contain" : size === "100% 100%" ? "stretch" : "cover", ...(pos ? { position: pos } : {}) });
        } else if (opts.images) issue("image");
        // Aunque la URL falte, una caja de fondo no se puede fundir con el texto ni con el padre.
        painted = true;
      } else if (/gradient\(/i.test(layer)) {
        const atOrigin = [x, y].every((value) => value === "" || value === "0%" || value === "0px");
        const defaultOrigin = !origin || origin === "border-box" || (origin === "padding-box" && !paddedOrigin);
        const tile = (!repeat || repeat === "repeat" || repeat === "repeat repeat") && atOrigin && defaultOrigin && !clipped
          ? cssGradientTile(size)
          : undefined;
        const paint = cssGradient(layer, tile ? { x: 0, y: 0, w: tile[0], h: tile[1] } : box);
        if (paint) {
          (style.backgrounds ??= []).push(tile ? { ...paint, tile } : paint);
          if (!tile && ((size && size !== "auto" && size !== "auto auto" && size !== "100% 100%") || paddedOrigin || clipped)) issue("background");
        } else {
          const color = cssGradientFallback(layer);
          if (color !== null) {
            (style.backgrounds ??= []).push({ type: "solid", color });
            gradient = true;
          }
          issue("background");
        }
        painted = true;
      } else {
        issue("background");
        painted = true;
      }
    }
  }

  const color = cssColorToHex(st(doc, layout, "color")) ?? "#000000";
  const border = borderOf(doc, layout, color);
  if (border) {
    style.border = border;
    painted = true;
  }
  const radius = radiusOf(doc, layout, box);
  if (radius) style.radius = radius;
  if (hasEllipticalRadius(doc, layout, box)) issue("radius");
  if (border && BORDER_SIDES.some((side) => !noLine(st(doc, layout, styleProp(side))) && !["solid", "dashed", "dotted"].includes(st(doc, layout, styleProp(side))))) issue("border");
  const shadows = shadowsOf(st(doc, layout, "box-shadow"));
  if (shadows.length > 0) {
    style.shadows = shadows;
    painted = true;
  }
  const opacityRaw = st(doc, layout, "opacity");
  const opacity = opacityRaw === "" ? 1 : px(opacityRaw);
  if (opacity < 1) {
    style.opacity = Math.max(0, opacity);
    painted = true;
  }
  if (webClipsOverflow(doc, layout)) style.clipsContent = true;
  const blur = blurOf(st(doc, layout, "filter"));
  if (blur > 0) {
    style.blur = blur;
    painted = true;
  }
  if (webFilterEffect(st(doc, layout, "filter")) === "filter" || has("backdrop-filter") && !SIMPLE_BLUR.test(st(doc, layout, "backdrop-filter"))) issue("filter");
  const ox = st(doc, layout, "overflow-x"), oy = st(doc, layout, "overflow-y");
  if (style.clipsContent && (ox === "visible" || oy === "visible")) issue("clip");
  if (has("mix-blend-mode")) {
    const blend = BLEND_MODES.find((mode) => mode === st(doc, layout, "mix-blend-mode"));
    if (blend) style.blendMode = blend;
    else issue("blend");
  }
  if (/^(?:grid|inline-grid)$/.test(st(doc, layout, "display"))) issue("grid");
  const backdrop = blurOf(st(doc, layout, "backdrop-filter"));
  if (backdrop > 0) {
    style.backdropBlur = backdrop;
    if (backdrop > MAX_BLUR) issue("filter");
    painted = true;
  }
  return { style, painted: painted || !!style.issues?.length || !!style.blendMode || !!style.clipsContent, gradient };
}

/**
 * Imagen de un `<img>` (o `<picture>`/`<video>` con póster): `currentSourceURL` (la que eligió el motor, ya
 * absoluta) y, si no vino, el atributo `src` solo si ya es absoluto. `-1` = no disponible (rectángulo gris).
 */
export function webImageOf(doc: SnapshotDocument, node: number, images: WebImageList): number {
  const current = doc.nodes.currentSourceURL.get(node);
  if (current) {
    return images.add(current);
  }
  const src = doc.nodes.attrs[node]?.src;
  return src ? images.add(src) : -1;
}

/** `object-fit` → ajuste de imagen de Jav (las mismas equivalencias que v1). */
export function webFitOf(doc: SnapshotDocument, layout: number): "cover" | "contain" | "stretch" {
  const fit = layout >= 0 ? st(doc, layout, "object-fit") : "";
  return fit === "cover" ? "cover" : fit === "fill" ? "stretch" : "contain";
}

// ─── Fuente ───────────────────────────────────────────────────────────────────────────────────────────────────

/** Familias de `font-family` computado, sin comillas ni control, ≤ 8 × 80. */
function familiesOf(raw: string): string[] {
  return splitCssList(raw.slice(0, 4000), 32)
    .map((f) =>
      f
        .replace(/^\s*(["'])(.*)\1\s*$/, "$2")
        .replace(/[\u0000-\u001f\u007f\u2028\u2029"'`]/g, "")
        .trim()
        .slice(0, 80)
        .trim(),
    )
    .filter((f) => f.length > 0)
    .slice(0, 8);
}

/**
 * Fuente del texto de un layout (si el layout no trae estilos, los de `styledLayoutOf`). Color en hex.
 *
 * `transform` se conserva aunque `layout.text` ya venga transformado (Chrome aplica `text-transform` al texto
 * del snapshot): mayúsculas/minúsculas son idempotentes y así el texto sigue en mayúsculas si la persona lo edita.
 */
export function webFontOf(doc: SnapshotDocument, layout: number): WebFont {
  const at = styledLayoutOf(doc, layout);
  const get = (p: SnapshotStyle) => (at >= 0 ? st(doc, at, p) : "");
  const ta = get("text-align");
  const rtl = get("direction") === "rtl";
  const align: WebFont["align"] =
    ta === "center" || ta === "-webkit-center"
      ? "center"
      : ta === "right" || (ta === "end" && !rtl) || (ta === "start" && rtl) || ta === "-webkit-right"
        ? "right"
        : ta === "justify"
          ? "justify"
          : "left";
  const tt = get("text-transform");
  const deco = decorationOf(doc, at);
  const fs = get("font-style");
  const weight = px(get("font-weight"));
  const lh = get("line-height");
  const ls = get("letter-spacing");
  const size = px(get("font-size"));
  return {
    families: familiesOf(get("font-family")),
    size: size >= 0.5 && size <= 2000 ? size : 16,
    weight: weight >= 1 && weight <= 1000 ? Math.round(weight) : 400,
    italic: fs === "italic" || fs.startsWith("oblique"),
    lineHeight: lh === "" || lh === "normal" ? null : px(lh) >= 0.01 ? Math.min(20_000, px(lh)) : null,
    letterSpacing: ls === "" || ls === "normal" ? 0 : Math.max(-1000, Math.min(1000, px(ls))),
    color: cssColorToHex(get("color")) ?? "#000000",
    align,
    transform: tt === "uppercase" || tt === "lowercase" || tt === "capitalize" ? tt : "none",
    decoration: deco.includes("underline") ? "underline" : deco.includes("line-through") ? "line-through" : "none",
  };
}

/** La caja aporta su propia decoración aunque impida que la de sus ancestros llegue al texto. */
function decorationOf(doc: SnapshotDocument, at: number): string {
  for (let l = at, i = at < 0 ? -1 : doc.layout.node[at]!, steps = 0; i >= 0 && steps < 64; i = doc.nodes.parent[i]!, l = i < 0 ? -1 : doc.layout.firstOfNode[i]!, steps++) {
    if (l < 0) continue;
    const display = st(doc, l, "display");
    if (display === "contents") continue;
    const decoration = st(doc, l, "text-decoration-line");
    if (decoration && decoration !== "none") return decoration;
    const position = st(doc, l, "position");
    const float = st(doc, l, "float");
    if (position === "absolute" || position === "fixed" || (float && float !== "none") ||
        /^(?:inline-(?:block|flex|grid|table)|inline (?:flow-root|flex|grid|table))$/.test(display)) break;
  }
  return "";
}

/** Clave de estilo de un tramo: lo que hace que dos tramos se vean distintos (v1 `mixedStyle` + interletraje). */
export function webFontKey(f: WebFont): string {
  return [f.families.join(","), f.size, f.weight, f.italic ? 1 : 0, f.color, f.decoration, f.letterSpacing, f.lineHeight, f.transform].join("|");
}

// ─── Flex ─────────────────────────────────────────────────────────────────────────────────────────────────────

const SIZE_LIMIT_PROPS = [["minWidth", "min-width"], ["maxWidth", "max-width"], ["minHeight", "min-height"], ["maxHeight", "max-height"]] as const;

/** Límites absolutos del CSS, convertidos a la caja de borde que mide el snapshot. */
export function webSizeLimitsOf(doc: SnapshotDocument, layout: number): WebSizeLimits | undefined {
  const sizing = st(doc, layout, "box-sizing");
  if (sizing === "") return undefined;
  let values: WebSizeLimits | undefined;
  let insets: WebFlex["pad"] | undefined;
  for (const [key, prop] of SIZE_LIMIT_PROPS) {
    const raw = st(doc, layout, prop);
    if (!/^(?:\d+(?:\.\d+)?|\.\d+)px$/.test(raw)) continue;
    const n = px(raw);
    if (n === 0 && key.startsWith("min")) continue;
    insets ??= sizing === "content-box" ? webFieldLookOf(doc, layout).pad : [0, 0, 0, 0];
    const padding = key.endsWith("Width") ? insets[1] + insets[3] : insets[0] + insets[2];
    (values ??= {})[key] = r2(n + padding);
  }
  return values;
}

const FLEX_DIRS = ["row", "column", "row-reverse", "column-reverse"] as const;

/** Contenedor flex (para `inferWebLayout`): dirección, alineación, huecos y padding + borde por lado. */
export function webFlexOf(doc: SnapshotDocument, layout: number): WebFlex | undefined {
  if (layout < 0 || layout >= doc.layout.count) return undefined;
  const display = st(doc, layout, "display");
  if (display !== "flex" && display !== "inline-flex") return undefined;
  const dirRaw = st(doc, layout, "flex-direction");
  const dir = (FLEX_DIRS as readonly string[]).includes(dirRaw) ? (dirRaw as WebFlex["dir"]) : "row";
  const gap = (v: string) => (v === "" || v === "normal" ? 0 : r2(Math.max(0, px(v))));
  // Chrome 158 serializa `flex-end`/`flex-start` computados como `flow-end`/`flow-start` (medido en el snapshot
  // grabado de `formulario`); `webFlexKeyword` los normaliza con la misma regla que `parseWebTree` aplica a v1.
  const keyword = webFlexKeyword;
  const wrap = st(doc, layout, "flex-wrap");
  return {
    dir,
    wrap: wrap !== "" && wrap !== "nowrap",
    align: keyword(st(doc, layout, "align-items")),
    justify: keyword(st(doc, layout, "justify-content")),
    gap: [gap(st(doc, layout, "row-gap")), gap(st(doc, layout, "column-gap"))],
    pad: padOf(doc, layout),
  };
}

const PADDINGS = ["padding-top", "padding-right", "padding-bottom", "padding-left"] as const satisfies readonly SnapshotStyle[];

/** Padding + borde por lado (t, r, b, l) en px: Jav pinta los bordes por dentro sin ocupar sitio. */
function padOf(doc: SnapshotDocument, layout: number): [number, number, number, number] {
  return BORDER_SIDES.map((s, i) => {
    const border = noLine(st(doc, layout, styleProp(s))) ? 0 : Math.max(0, px(st(doc, layout, widthProp(s))));
    return r2(Math.min(WEB_MAX_COORD, Math.max(0, px(st(doc, layout, PADDINGS[i]!)) + border)));
  }) as [number, number, number, number];
}

// ─── Campos nativos ───────────────────────────────────────────────────────────────────────────────────────────

/** Aspecto de un campo que el snapshot no pinta (lo dibuja el agente de usuario). */
export interface WebFieldLook {
  /** `appearance` ≠ `none`: Chrome dibuja la casilla, la opción o la flecha del `<select>`. */
  native: boolean;
  /** `accent-color` de la página (hex opaco); `undefined` con `auto` (el color de serie lo pone quien convierte). */
  accent?: string;
  /** Padding + borde por lado (t, r, b, l): donde empieza el texto del campo. */
  pad: [number, number, number, number];
}

/** Aspecto nativo del campo del layout `layout` (sus propios estilos: un campo siempre los trae). */
export function webFieldLookOf(doc: SnapshotDocument, layout: number): WebFieldLook {
  if (layout < 0 || layout >= doc.layout.count) return { native: true, pad: [0, 0, 0, 0] };
  const appearance = st(doc, layout, "appearance");
  const accentRaw = st(doc, layout, "accent-color");
  const look: WebFieldLook = { native: appearance !== "none", pad: padOf(doc, layout) };
  if (accentRaw !== "" && accentRaw !== "auto") {
    // El agente de usuario pinta la casilla con el color opaco; uno transparente deja el de serie.
    const hex = visibleHex(accentRaw);
    if (hex) look.accent = hex.slice(0, 7);
  }
  return look;
}

// ─── Página ───────────────────────────────────────────────────────────────────────────────────────────────────

/** El fondo de html se propaga al lienzo. Si html es transparente y no tiene imagen, se propaga body. */
export function webCanvasLayoutOf(doc: SnapshotDocument): number {
  let body = -1;
  for (let i = 0; i < doc.nodes.count; i++) {
    const name = doc.nodes.name[i];
    const l = doc.layout.firstOfNode[i]!;
    if (l < 0) continue;
    if (name === "HTML") {
      const image = st(doc, l, "background-image");
      if (visibleHex(st(doc, l, "background-color")) || image && image !== "none") return l;
    } else if (name === "BODY") {
      body = l;
      break;
    }
  }
  return body;
}

/** Fondo de la página como v1, o el fondo propagado del lienzo para una proyección de página. */
export function webPageBgOf(doc: SnapshotDocument, canvas?: number): string {
  if (canvas !== undefined) return (canvas >= 0 ? visibleHex(st(doc, canvas, "background-color")) : undefined) ?? "#ffffff";
  let body = "", html = "";
  for (let i = 0; i < doc.nodes.count && !(body && html); i++) {
    const name = doc.nodes.name[i];
    if (name !== "BODY" && name !== "HTML") continue;
    const layout = doc.layout.firstOfNode[i]!;
    const hex = layout >= 0 ? visibleHex(st(doc, layout, "background-color")) : undefined;
    if (name === "BODY" && !body) body = hex ?? "-";
    if (name === "HTML" && !html) html = hex ?? "-";
  }
  if (body && body !== "-") return body;
  if (html && html !== "-") return html;
  return "#ffffff";
}
