/**
 * Estilos computados del snapshot → `WebStyle` / `WebFont` / `WebFlex` del `WebTree v2` (spec 066 · F1-T4). Puro.
 *
 * Produce los **mismos tipos** que el extractor v1 (`server/web/extract.ts · styleOf/fontOf/flexOf`) con más
 * fidelidad: colores ya en hex (`cssColorToHex`), radios en % y solapados escalados como CSS, bordes por lado
 * (un lado `none`/`hidden` pesa 0), varias sombras (≤ `WEB_LIMITS.maxShadows`), `overflow` ≠ `visible` recorta
 * (D2) y fondos con `url()` → índice de `tree.images`, compartido con las `<img>` (`currentSourceURL`).
 *
 * Todo lo que se lee son **datos de la página**: los valores se parsean con expresiones acotadas y nunca se copian
 * tal cual a la salida salvo colores ya validados, familias limpias y URLs que pasan `webImageRef` (las mismas
 * reglas que v1 y que `parseWebTree`). El árbol vuelve a pasar `parseWebTree` en el hilo principal.
 *
 * Fuera de aquí (para F1-T8): `transformed`/`rot` los da `snapshotGeometry` (F1-T3); la visibilidad, el orden y
 * el recorte de descendientes, `snapshotTree`; el texto y los campos, `snapshotText`.
 */
import {
  cssColorToHex,
  WEB_LIMITS,
  WEB_MAX_COORD,
  webFlexKeyword,
  type WebBorder,
  type WebFlex,
  type WebFont,
  type WebShadow,
  type WebStyle,
} from "../webTree.ts";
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

export function createWebImageList(max: number = WEB_LIMITS.maxImages): WebImageList {
  const urls: string[] = [];
  const at = new Map<string, number>();
  return {
    urls,
    add(url: string): number {
      const ok = webImageRef(url);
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
function splitTop(v: string, max: number): string[] {
  const out: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < v.length && out.length < max; i++) {
    const ch = v.charCodeAt(i);
    if (ch === 40) depth++;
    else if (ch === 41) depth = Math.max(0, depth - 1);
    else if (ch === 44 && depth === 0) {
      out.push(v.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (out.length < max) out.push(v.slice(start).trim());
  return out.filter((s) => s.length > 0);
}

/** Colores dentro de un valor compuesto (sombras, degradados): funciones de color sin anidar o hex. */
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
  let visible = false;
  for (const side of BORDER_SIDES) {
    const kind = st(doc, layout, styleProp(side));
    const width = noLine(kind) ? 0 : Math.min(1000, Math.max(0, px(st(doc, layout, widthProp(side)))));
    const color = cssColorToHex(st(doc, layout, colorProp(side))) ?? fallbackColor;
    w.push(r2(width));
    c.push(color);
    if (width > 0) {
      if (style === null) style = kind === "dashed" || kind === "dotted" ? kind : "solid";
      if (!(color.length === 9 && color.endsWith("00"))) visible = true;
    }
  }
  // Un borde que solo ocupa sitio (transparente) no se pinta; el sitio ya está en `flex.pad`.
  if (!visible || style === null) return undefined;
  return { w: w as WebBorder["w"], c: c as WebBorder["c"], style };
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

/** `box-shadow` computado (`rgba(…) 0px 2px 6px 0px [inset], …`) → ≤ `maxShadows` sombras visibles. */
export function shadowsOf(raw: string): WebShadow[] {
  if (!raw || raw === "none" || raw.length > 4000) return [];
  const out: WebShadow[] = [];
  for (const part of splitTop(raw, 16)) {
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
  const bgi = st(doc, layout, "background-image");
  if (bgi && bgi !== "none" && bgi.length <= WEB_LIMITS.maxJsonChars) {
    // Capas de fondo: la primera con `url()` da la imagen; un degradado, solo los colores de reserva.
    const url = /url\(/i.test(bgi) ? firstUrl(bgi) : "";
    const idx = url && opts.images ? opts.images.add(url) : -1;
    if (idx >= 0) {
      style.bgImage = idx;
      const size = st(doc, layout, "background-size").trim();
      style.bgFit = size === "contain" ? "contain" : size === "100% 100%" ? "stretch" : "cover";
      painted = true;
    } else if (/gradient\(/i.test(bgi)) {
      gradient = true;
      const stops = (bgi.slice(0, 20_000).match(COLOR_IN) ?? [])
        .slice(0, 16)
        .map(visibleHex)
        .filter((x): x is string => !!x);
      if (stops.length > 0) {
        style.gradientStops = stops;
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
  const shadows = shadowsOf(st(doc, layout, "box-shadow"));
  if (shadows.length > 0) {
    style.shadows = shadows;
    painted = true;
  }
  const opacityRaw = st(doc, layout, "opacity");
  const opacity = opacityRaw === "" ? 1 : px(opacityRaw);
  if (opacity < 1) style.opacity = Math.max(0, opacity);
  if (webClipsOverflow(doc, layout)) style.clipsContent = true;
  const blur = blurOf(st(doc, layout, "filter"));
  if (blur > 0) style.blur = blur;
  const backdrop = blurOf(st(doc, layout, "backdrop-filter"));
  if (backdrop > 0) {
    style.backdropBlur = backdrop;
    painted = true;
  }
  return { style, painted, gradient };
}

/**
 * Imagen de un `<img>` (o `<picture>`/`<video>` con póster): `currentSourceURL` (la que eligió el motor, ya
 * absoluta) y, si no vino, el atributo `src` solo si ya es absoluto. `-1` = no disponible (rectángulo gris).
 */
export function webImageOf(doc: SnapshotDocument, node: number, images: WebImageList): number {
  const current = doc.nodes.currentSourceURL.get(node);
  if (current) {
    const idx = images.add(current);
    if (idx >= 0) return idx;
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
  return splitTop(raw.slice(0, 4000), 32)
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
  const align: WebFont["align"] =
    ta === "center" || ta === "-webkit-center"
      ? "center"
      : ta === "right" || ta === "end" || ta === "-webkit-right"
        ? "right"
        : ta === "justify"
          ? "justify"
          : "left";
  const tt = get("text-transform");
  const deco = get("text-decoration-line");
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

/** Clave de estilo de un tramo: lo que hace que dos tramos se vean distintos (v1 `mixedStyle` + interletraje). */
export function webFontKey(f: WebFont): string {
  return [f.families.join(","), f.size, f.weight, f.italic ? 1 : 0, f.color, f.decoration, f.letterSpacing].join("|");
}

// ─── Flex ─────────────────────────────────────────────────────────────────────────────────────────────────────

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
