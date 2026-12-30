import { svgUrl } from "./svgUrl.ts";
import { mapImageSrc, mapRejectedSrc } from "./srcMapper.ts";
import type { RenderResources } from "./resources.ts";
/**
 * Geometría CSS de rellenos, bordes y efectos (spec 012, D3–D6). Una sola implementación para el canvas, el
 * HTML y el TSX exportados: el color se formatea con `fmt` (el canvas y el HTML resuelven `$variable` con los
 * modos del nodo; React escribe `var(--color-…)`). Todo número sale redondeado y todo color validado.
 */
import { blendOf, px } from "./cssPrimitives.ts";
import { shaderCss } from "./shader.ts";
import { isCssGradient, MAX_BLUR, paintsOf, shadowsOf, stopsOf, strokesOf, maxTextureSize, TEXTURE_DEFAULTS } from "../model/paints.ts";
import { GRADIENT_COLOR_SPACES, type GradientPaint, type ImageCrop, type JavNode, type Paint, type PaintProps, type Shadow, type Stroke, type StrokeSide, type TexturePaint, type ThemeModes } from "../model/types.ts";
import { MAX_COORD } from "../model/vector.ts";
import { isSafeSrc } from "../model/safe.ts";
import { cropBackground, isValidCrop } from "../model/crop.ts";
import { MISSING_COLOR, resolveColor, resolveNumber, resolveValue } from "./resolve.ts";
import type { Css } from "./style.ts";

export type ColorFormat = (value: string) => string;

export interface FillCss {
  background?: string;
  backgroundBlendMode?: string;
  /** Modo capas: un `div` por capa, de abajo arriba, primeros hijos del nodo. El nodo no lleva `background`. */
  layers?: Css[];
  /** El nodo necesita `isolation: isolate` (modo capas). */
  isolate?: boolean;
}

const round = (n: number) => Math.round(n * 100) / 100;
const pct = (n: number) => `${round(n * 100)}%`;
const finite = (n: unknown, fallback: number) => (typeof n === "number" && Number.isFinite(n) ? n : fallback);
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

const visible = (p: { visible?: boolean }) => p.visible !== false;
const opacityOf = (p: { opacity?: number }) => clamp(finite(p.opacity, 1), 0, 1);

/** Como `safeSrc` de style.ts (no se importa: style.ts importa este módulo). */
function safeSrc(doc: RenderResources, value: string, modes?: ThemeModes): string | undefined {
  const v = resolveValue(doc, value, modes);
  if (typeof v === "string" && v && isSafeSrc(v) && !v.startsWith("$")) return mapImageSrc(v, value);
  return value ? mapRejectedSrc(typeof v === "string" ? v : undefined, value) : undefined;
}

/** Lee la forma ancha de las props de pintura de un nodo (NodeProps aún las declara con su tipo heredado). */
const paintProps = (node: JavNode) => node as unknown as PaintProps;

/** Color con opacidad: exacto para cualquier color resuelto, también `$variable` (`var(--…)` en React). */
const withOpacity = (c: string, o: number) => (o < 1 ? `color-mix(in srgb, ${c} ${round(o * 100)}%, transparent)` : c);

/** Color de una parada: un degradado (variable que vale un degradado) no puede ir ahí. */
function stopColor(value: string, fmt: ColorFormat): string {
  const c = fmt(value);
  return isCssGradient(c) ? MISSING_COLOR : c;
}

/** Ángulo en [0, 360). */
const angleOf = (a: unknown, fallback: number) => {
  const n = finite(a, fallback) % 360;
  return round(n < 0 ? n + 360 : n);
};

const pairOf = (v: unknown, min: number, max: number): [number, number] => {
  const a = Array.isArray(v) ? v : [];
  return [clamp(finite(a[0], 0.5), min, max), clamp(finite(a[1], 0.5), min, max)];
};

/** Degradado CSS de una pintura (D3), con las paradas ordenadas y la opacidad aplicada a cada color. */
export function gradientCss(p: GradientPaint, fmt: ColorFormat, opacity = 1): string {
  const space = p.colorSpace && GRADIENT_COLOR_SPACES.includes(p.colorSpace) ? ` in ${p.colorSpace}` : "";
  const stops = stopsOf(p)
    .map((s) => `${withOpacity(stopColor(s.color, fmt), opacity)} ${pct(clamp(finite(s.position, 0), 0, 1))}`)
    .join(", ");
  if (p.type === "radial") {
    const [w, h] = pairOf(p.size, 0, 4);
    const [cx, cy] = pairOf(p.center, 0, 1);
    return `radial-gradient(${pct(w)} ${pct(h)} at ${pct(cx)} ${pct(cy)}${space}, ${stops})`;
  }
  if (p.type === "angular") {
    const [cx, cy] = pairOf(p.center, 0, 1);
    return `conic-gradient(from ${angleOf(p.angle, 0)}deg at ${pct(cx)} ${pct(cy)}${space}, ${stops})`;
  }
  return `linear-gradient(${angleOf(p.angle, 180)}deg${space}, ${stops})`;
}

const GRAIN_TILE = 240;
/** Grano: ruido de un filtro SVG en `data:` (sin red), con el color fijo y la transparencia al azar. */
function grainCss(color: string, size: number, opacity: number): string {
  const hex = /^#[0-9a-f]{6}$/i.test(color) ? color : "#000000";
  const [r, g, b] = [1, 3, 5].map((i) => round(parseInt(hex.slice(i, i + 2), 16) / 255));
  const row = [2.4, 0, 0, 0, -0.95].map((n) => round(n * opacity * 100) / 100).join(" ");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${GRAIN_TILE}" height="${GRAIN_TILE}"><filter id="g" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">` +
    `<feTurbulence type="fractalNoise" baseFrequency="${round(0.8 / size)}" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 ${r} 0 0 0 0 ${g} 0 0 0 0 ${b} ${row}"/></filter>` +
    `<rect width="100%" height="100%" filter="url(#g)"/></svg>`;
  return `${svgUrl(svg)} 0 0 / ${GRAIN_TILE}px ${GRAIN_TILE}px repeat border-box`;
}

/** Trama como una sola capa de `background`: un degradado repetido (o el grano). El medio píxel suaviza el borde. */
export function textureCss(p: TexturePaint, fmt: ColorFormat, opacity = 1): string | null {
  if (!Object.hasOwn(TEXTURE_DEFAULTS, p.texture)) return null;
  const base = TEXTURE_DEFAULTS[p.texture];
  const s = round(clamp(finite(p.size, base.size), 1, maxTextureSize(p.texture)));
  if (p.texture === "grain") return grainCss(p.color ?? "#000000", s, opacity);
  // Sin grosor propio, el del tipo en proporción al paso; nunca tan grueso que tape todo.
  const w = round(clamp(finite(p.weight, base.weight), 0.5, Math.max(0.5, s * 0.95)));
  const c = withOpacity(stopColor(p.color ?? "#000000", fmt), opacity);
  const [cx, cy] = pairOf(p.center, 0, 1);
  const at = `${pct(cx)} ${pct(cy)}`;
  const cell = (n: number) => `0 0 / ${px(n)} ${px(n)} repeat border-box`;
  switch (p.texture) {
    case "dots": return `radial-gradient(circle at 50% 50%, ${c} ${px(round(w / 2))}, transparent ${px(round(w / 2 + 0.5))}) ${cell(s)}`;
    case "grid": return `conic-gradient(from 90deg at ${px(w)} ${px(w)}, transparent 90deg, ${c} 0deg) ${cell(s)}`;
    case "checker": return `conic-gradient(${c} 25%, transparent 0% 50%, ${c} 0% 75%, transparent 0%) ${cell(s * 2)}`;
    case "lines": return `repeating-linear-gradient(${angleOf(p.angle, 45)}deg, ${c} 0px ${px(w)}, transparent ${px(round(w + 0.5))} ${px(s)})`;
    case "rays": return `repeating-conic-gradient(from ${angleOf(p.angle, 0)}deg at ${at}, ${c} 0deg ${w}deg, transparent ${round(w + 0.1)}deg ${s}deg)`;
    case "rings": return `repeating-radial-gradient(circle at ${at}, ${c} 0px ${px(w)}, transparent ${px(round(w + 0.5))} ${px(s)})`;
  }
}

const FIT_SIZE: Record<string, string> = { cover: "cover", contain: "contain", stretch: "100% 100%" };

export function imagePositionCss(position: unknown): string {
  if (!Array.isArray(position) || position.length !== 2) return "center";
  const [x, y] = pairOf(position, 0, 1);
  return `${pct(x)} ${pct(y)}`;
}

function imageLayer(src: string, fit: unknown, position?: [number, number]): string {
  const size = typeof fit === "string" && Object.hasOwn(FIT_SIZE, fit) ? FIT_SIZE[fit] : "cover";
  return `url("${src.replace(/"/g, "%22")}") ${imagePositionCss(position)} / ${size} no-repeat`;
}

/** Capa del `src` de un nodo image con recorte (spec 023 · D6): solo esa parte, estirada a la caja; `fit` no se aplica. */
function croppedImageLayer(src: string, crop: ImageCrop): string {
  const { size, position } = cropBackground(crop);
  return `url("${src.replace(/"/g, "%22")}") ${position} / ${size} no-repeat`;
}

/**
 * Una capa de `background` para la pintura, o `null` si está oculta o su imagen no es válida. La opacidad de
 * sólidas y degradados va en sus colores; la de una imagen no se puede expresar aquí (ver `fillCss`, modo capas).
 */
export function paintLayerCss(paint: Paint, fmt: ColorFormat, srcOk: (s: string) => string | undefined): string | null {
  if (!visible(paint)) return null;
  const o = opacityOf(paint);
  switch (paint.type) {
    case "solid": {
      if (typeof paint.color !== "string") return null;
      const c = fmt(paint.color);
      // Un degradado CSS (forma simple metida en una lista, o una variable que vale un degradado) va tal cual: su opacidad no se aplica.
      if (isCssGradient(paint.color) || isCssGradient(c)) return c;
      const color = withOpacity(c, o);
      return `linear-gradient(${color}, ${color})`;
    }
    case "linear":
    case "radial":
    case "angular": {
      const gradient = gradientCss(paint, fmt, o);
      if (!paint.tile) return gradient;
      const [width, height] = pairOf(paint.tile, 1, MAX_COORD);
      return `${gradient} 0 0 / ${px(width)} ${px(height)} repeat border-box`;
    }
    case "image": {
      const src = typeof paint.src === "string" ? srcOk(paint.src) : undefined;
      return src ? imageLayer(src, paint.fit, paint.position) : null;
    }
    case "texture":
      return textureCss(paint, fmt, o);
    case "shader":
      return shaderCss(paint, o);
    default:
      return null;
  }
}

interface Layer {
  css: string;
  blend: string | null;
  /** Opacidad que solo puede ir en un `div` (imagen < 1). */
  opacity: number;
}

/**
 * Rellenos del nodo (D3). Un `fill` string (forma simple) sale como siempre: `background: <color>`. Con capas,
 * una capa de `background` por pintura visible (la de arriba primero); si alguna imagen visible tiene opacidad
 * < 1, `layers` (de abajo arriba) para pintar con `div` y `isolate`. En un nodo image su `src` va arriba de todo.
 * Texto e icono no tienen relleno. `modes` son los del propio nodo (con su `theme` ya aplicado).
 */
export function fillCss(doc: RenderResources, node: JavNode, modes: ThemeModes | undefined, fmt: ColorFormat): FillCss {
  if (node.type === "text" || node.type === "icon") return {};
  const fill = paintProps(node).fill;
  const srcOk = (s: string) => safeSrc(doc, s, modes);
  const layers: Layer[] = [];
  if (node.type === "image" && typeof node.src === "string") {
    const src = srcOk(node.src);
    if (src) layers.push({ css: isValidCrop(node.crop) ? croppedImageLayer(src, node.crop) : imageLayer(src, node.fit, node.imagePosition), blend: null, opacity: 1 });
  }
  if (typeof fill === "string") {
    if (layers.length === 0) return fill ? { background: fmt(fill) } : {};
    if (fill) layers.push({ css: fmt(fill), blend: null, opacity: 1 });
  } else {
    for (const p of paintsOf(fill)) {
      const css = paintLayerCss(p, fmt, srcOk);
      if (css) layers.push({ css, blend: blendOf(p.blendMode), opacity: p.type === "image" ? opacityOf(p) : 1 });
    }
  }
  if (layers.length === 0) return {};
  if (layers.some((l) => l.opacity < 1)) {
    const divs = layers.reverse().map((l) => {
      const css: Css = { position: "absolute", inset: 0, borderRadius: "inherit", pointerEvents: "none", zIndex: -1, background: l.css };
      if (l.opacity < 1) css.opacity = round(l.opacity);
      if (l.blend) css.mixBlendMode = l.blend;
      return css;
    });
    return { layers: divs, isolate: true };
  }
  const out: FillCss = { background: layers.map((l) => l.css).join(", ") };
  if (layers.some((l) => l.blend)) out.backgroundBlendMode = layers.map((l) => l.blend ?? "normal").join(", ");
  return out;
}

/** Muestra de una pintura en el Inspector (valor de `background`), con los colores resueltos en `modes`. */
export function paintPreviewCss(doc: RenderResources, paint: Paint, modes?: ThemeModes): string {
  const fmt: ColorFormat = (v) => resolveColor(doc, v, modes) ?? MISSING_COLOR;
  return paintLayerCss({ ...paint, visible: true }, fmt, (s) => safeSrc(doc, s, modes)) ?? "transparent";
}

/** Desplazamiento [x, y] de la sombra interior de cada lado, con `w` el ancho y `m` el ancho negativo. */
export const SIDE_OFFSET: Record<StrokeSide, (w: string, m: string) => [string, string]> = {
  top: (w) => ["0", w],
  bottom: (_w, m) => ["0", m],
  left: (w) => [w, "0"],
  right: (_w, m) => [m, "0"],
};

/** Desplazamiento [x, y] de la sombra exterior de cada lado (borde exterior por lados). */
export const OUTSIDE_OFFSET: Record<StrokeSide, (w: string, m: string) => [string, string]> = {
  top: (_w, m) => ["0", m],
  bottom: (w) => ["0", w],
  left: (_w, m) => [m, "0"],
  right: (w) => [w, "0"],
};

const isDashed = (s: Stroke) => s.style === "dashed" || s.style === "dotted";

function sidesOf(stroke: Stroke): StrokeSide[] {
  const sides = [...new Set((Array.isArray(stroke.sides) ? stroke.sides : []).filter((side) => Object.hasOwn(SIDE_OFFSET, side)))];
  return sides.length === 4 ? [] : sides;
}

const isBoxEdge = (s: Stroke) => s.boxEdge === true && (s.align ?? "inside") === "inside";

/** Un borde de caja con los lados que pintan. No altera el tamaño ni el padding del nodo. */
export function boxEdgeCss(doc: RenderResources, node: JavNode, modes: ThemeModes | undefined, fmt: ColorFormat): Css | null {
  if (!node.stroke || node.type === "text" || node.type === "icon") return null;
  const edges: Css = {};
  const names = { top: "borderTop", right: "borderRight", bottom: "borderBottom", left: "borderLeft" } as const;
  for (const stroke of strokesOf(paintProps(node).stroke)) {
    if (!visible(stroke) || !isBoxEdge(stroke) || typeof stroke.color !== "string") continue;
    const width = resolveNumber(doc, stroke.width, 1, modes);
    if (!Number.isFinite(width) || width <= 0) continue;
    const sides = sidesOf(stroke);
    const value = `${px(width)} ${isDashed(stroke) ? stroke.style : "solid"} ${fmt(stroke.color)}`;
    for (const side of sides.length ? sides : Object.keys(names) as StrokeSide[]) {
      edges[names[side]] ??= value;
    }
  }
  return Object.keys(edges).length ? edges : null;
}

function strokeBoxShadows(stroke: Stroke, w: number, color: string): string[] {
  const sides = sidesOf(stroke);
  const inside = (width: number) =>
    sides.length === 0
      ? [`inset 0 0 0 ${px(width)} ${color}`]
      : sides.map((side) => `inset ${SIDE_OFFSET[side](px(width), px(-width)).join(" ")} 0 0 ${color}`);
  const outside = (width: number) =>
    sides.length === 0
      ? [`0 0 0 ${px(width)} ${color}`]
      : sides.map((side) => `${OUTSIDE_OFFSET[side](px(width), px(-width)).join(" ")} 0 0 ${color}`);
  if (stroke.align === "outside") return outside(w);
  if (stroke.align === "center") return [...inside(w / 2), ...outside(w / 2)];
  return inside(w);
}

function shadowCss(sh: Shadow, fmt: ColorFormat): string {
  const n = (v: unknown) => px(finite(v, 0));
  return `${sh.inset === true ? "inset " : ""}${n(sh.x)} ${n(sh.y)} ${n(sh.blur)} ${n(sh.spread)} ${fmt(sh.color)}`;
}

/**
 * Lista de `box-shadow` (D4 + D5): los bordes continuos visibles (en su orden) y luego las sombras visibles.
 * Un borde con ancho ≤ 0 o no finito se omite. El texto no pinta bordes.
 */
export function boxShadows(doc: RenderResources, node: JavNode, modes: ThemeModes | undefined, fmt: ColorFormat): string[] {
  const out: string[] = [];
  if (node.type !== "text") {
    for (const stroke of strokesOf(paintProps(node).stroke)) {
      if (!visible(stroke) || isBoxEdge(stroke) || isDashed(stroke) || typeof stroke.color !== "string") continue;
      const w = resolveNumber(doc, stroke.width, 1, modes);
      if (!Number.isFinite(w) || w <= 0) continue;
      out.push(...strokeBoxShadows(stroke, w, fmt(stroke.color)));
    }
  }
  for (const sh of shadowsOf(paintProps(node).shadow)) {
    if (visible(sh) && typeof sh.color === "string") out.push(shadowCss(sh, fmt));
  }
  return out;
}

/** Borde discontinuo o punteado (D4): `outline` con su desplazamiento según la posición. `null` si no hay. */
export function outlineCss(doc: RenderResources, node: JavNode, modes: ThemeModes | undefined, fmt: ColorFormat): Css | null {
  if (node.type === "text") return null;
  const stroke = strokesOf(paintProps(node).stroke).find((s) => visible(s) && !isBoxEdge(s) && isDashed(s) && typeof s.color === "string");
  if (!stroke) return null;
  const w = resolveNumber(doc, stroke.width, 1, modes);
  if (!Number.isFinite(w) || w <= 0) return null;
  const offset = stroke.align === "outside" ? 0 : stroke.align === "center" ? -w / 2 : -w;
  return { outline: `${px(w)} ${stroke.style} ${fmt(stroke.color)}`, outlineOffset: px(offset) };
}

/** Desenfoque en px ajustado a 0–250; 0 si no hay. */
export function blurPx(doc: RenderResources, value: unknown, modes?: ThemeModes): number {
  if (value === undefined || value === null) return 0;
  return round(clamp(resolveNumber(doc, value, 0, modes), 0, MAX_BLUR));
}

/** Desenfoque de capa, de fondo y fusión del nodo (D5). */
export function effectCss(doc: RenderResources, node: JavNode, modes?: ThemeModes): Css {
  const css: Css = {};
  const blur = blurPx(doc, node.blur, modes);
  if (blur > 0) css.filter = `blur(${blur}px)`;
  const backdrop = blurPx(doc, node.backdropBlur, modes);
  if (backdrop > 0) {
    css.backdropFilter = `blur(${backdrop}px)`;
    css.WebkitBackdropFilter = `blur(${backdrop}px)`;
  }
  const blend = blendOf(node.blendMode);
  if (blend) css.mixBlendMode = blend;
  return css;
}
