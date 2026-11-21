import type { RenderResources } from "./resources.ts";
/**
 * Render de vectores (spec 020 · D3): `path`, `polygon` y `star`. Una sola geometría para el canvas
 * (`NodeView`), el HTML (`exportHtml`) y el TSX (`exportReact`):
 *
 * - **Relleno**: un `div` hijo `position:absolute; inset:0` con el `background` de siempre (`fillCss` de
 *   paint.ts: sólido, degradados, imagen, fusión por capa) recortado con `clip-path: path(…)`. En modo capas,
 *   cada capa lleva el mismo `clipPath`.
 * - **Borde**: `<svg>` `position:absolute; inset:0; overflow:visible` con un `<path fill="none">` por borde
 *   visible (de abajo arriba), siempre centrado: `align` y `sides` se ignoran.
 * - **Remates**: `<path>` extra por remate, con el color (y el ancho) del primer borde visible.
 *
 * Contrato de seguridad: todo `d` y todo `clipPath` salen de `pathD` (alfabeto `PATH_D_SAFE`); los colores, de
 * `resolveColor`. Quien pinte esto no debe concatenar nada más en esos valores.
 *
 * API estable (la usan `NodeView` y `exportReact`):
 * - `vectorRender(doc, node, modes?)` → `VectorRender | null` (`null` si el nodo no es un vector).
 * - `vectorClipPath(rule, d)` → valor CSS de `clip-path`.
 * - `vectorShadowFilter(doc, node, modes?, fmt?)` → lista `drop-shadow(...)` de las sombras exteriores.
 * - `VECTOR_FILL_BASE` / `VECTOR_SVG_BASE`: CSS fijo del `div` del relleno y del `<svg>`.
 * - `svgWidth`/`svgHeight` (≥ 1 px): tamaño y `viewBox` del `<svg>`; úsalos en vez de `width`/`height` al pintarlo.
 */
import { isCssGradient, shadowsOf, strokesOf } from "../model/paints.ts";
import { pathD } from "../model/path.ts";
import { applyArrows, vectorPaths, type ShapeRadius } from "../model/shapes.ts";
import { isVector } from "../model/vector.ts";
import type { FillRule, JavNode, PaintProps, PathPoint, StrokeCap, StrokeJoin, SubPath, ThemeModes } from "../model/types.ts";
import { blurPx, fillCss, type ColorFormat } from "./paint.ts";
import { MISSING_COLOR, resolveColor, resolveNumber } from "./resolve.ts";
import { applyTheme, defaultModes } from "./theme.ts";
import { safeFont, type Css } from "./style.ts";

/** Un borde visible del vector, ya resuelto. `d` en px de la caja (sale de `pathD`). */
export interface VectorStroke {
  d: string;
  color: string;
  width: number;
  cap: StrokeCap;
  join: StrokeJoin;
  /** `stroke-dasharray`: discontinuo `3w 2w`, punteado `0 2w` (con `cap: "round"`). Ausente = continuo. */
  dash?: string;
}

/** Un remate (flecha). Relleno (`fill`, sin trazo) o trazado (`stroke` + `width`, sin relleno). */
export interface VectorArrow {
  d: string;
  fill: string | null;
  stroke: string | null;
  /** Ancho del trazo; 0 en los rellenos. */
  width: number;
  cap: StrokeCap;
  join: StrokeJoin;
}

export interface VectorRender {
  text?: { text: string; size: number; font: string; color: string; offset: number };
  /** Caja del nodo en px (la del `viewBox` del `<svg>`: `0 0 width height`). */
  width: number;
  height: number;
  /**
   * Tamaño del `<svg>` y de su `viewBox` (`0 0 svgWidth svgHeight`): la caja con un mínimo de 1 px por eje. Un `<svg>`
   * de 0 px o con un `viewBox` de 0 no se pinta (Chrome), y una línea recta horizontal o vertical lo sería; con 1 px
   * el `viewBox` sigue 1:1 con la caja y `overflow: visible` deja ver el trazo y las flechas.
   */
  svgWidth: number;
  svgHeight: number;
  /** Regla de relleno efectiva (`fillRule` del path; polígono y estrella, `nonzero`). */
  fillRule: FillRule;
  /** `d` de la forma completa en px de la caja (sin acortar bajo los remates). `""` sin geometría. */
  d: string;
  /** Valor CSS de `clip-path` de la forma (`vectorClipPath(fillRule, d)`). */
  clipPath: string;
  /** CSS del `div` del relleno (con `clipPath`); `null` sin relleno visible ni desenfoque de fondo. */
  fill: Css | null;
  /** Modo capas (alguna imagen con opacidad < 1): un `div` por capa, de abajo arriba, cada uno con `clipPath`. */
  layers: Css[] | null;
  /** Bordes visibles en orden de pintura: el primero, ABAJO (al revés que en el documento). */
  strokes: VectorStroke[];
  /** Remates de los subtrayectos abiertos (solo path y con algún borde visible). */
  arrows: VectorArrow[];
  /** Un `d` por subtrayecto (sin acortar), para los `<path>` invisibles del hit-test (D12). */
  hitPaths: string[];
  /** Ancho mayor de los bordes visibles (0 sin borde). */
  hitWidth: number;
}

/** CSS fijo del `div` del relleno (antes de `background` y `clipPath`). */
export const VECTOR_FILL_BASE: Readonly<Css> = { position: "absolute", inset: 0 };

/** CSS fijo del `<svg>` de bordes y remates. */
export const VECTOR_SVG_BASE: Readonly<Css> = { position: "absolute", inset: 0, overflow: "visible" };

const CAPS: ReadonlySet<string> = new Set<StrokeCap>(["butt", "round", "square"]);
const JOINS: ReadonlySet<string> = new Set<StrokeJoin>(["miter", "round", "bevel"]);

const round = (n: number) => Math.round(n * 100) / 100 || 0;
const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** `clip-path` de una forma: `path("M…")` o `path(evenodd, "M…")`. `d` debe salir de `pathD`. */
export function vectorClipPath(rule: FillRule, d: string): string {
  return rule === "evenodd" ? `path(evenodd, "${d}")` : `path("${d}")`;
}

/** Modos del propio nodo: los heredados ⊕ su `theme` (igual que `nodeStyle`). */
const ownModes = (doc: RenderResources, node: JavNode, modes?: ThemeModes) =>
  node.theme ? applyTheme(doc, modes ?? defaultModes(doc), node.theme) : modes;

/** Formateador de color del canvas y del HTML: `$variable` resuelta en los modos del nodo. */
const colorFormat = (doc: RenderResources, m: ThemeModes | undefined): ColorFormat => (v) => resolveColor(doc, v, m) ?? MISSING_COLOR;

/**
 * Sombras exteriores visibles como `drop-shadow(x y blur color)` (la extensión se ignora: la sombra sigue la
 * forma), en el orden del documento. Las interiores no se pintan en vectores. `""` si no hay.
 */
export function vectorShadowFilter(doc: RenderResources, node: JavNode, modes?: ThemeModes, fmt?: ColorFormat): string {
  const f = fmt ?? colorFormat(doc, ownModes(doc, node, modes));
  const n = (v: unknown) => `${round(finite(v) ? v : 0)}px`;
  return shadowsOf((node as unknown as PaintProps).shadow)
    .filter((sh) => sh.visible !== false && sh.inset !== true && typeof sh.color === "string")
    .map((sh) => `drop-shadow(${n(sh.x)} ${n(sh.y)} ${n(Math.max(0, finite(sh.blur) ? sh.blur : 0))} ${f(sh.color)})`)
    .join(" ");
}

/** Tamaño numérico de un eje (los vectores siempre lo tienen; un documento raro cae a 100). */
const sizeOf = (v: unknown) => (finite(v) && v >= 0 ? v : 100);

const okTuple = (h: unknown): h is [number, number] => Array.isArray(h) && h.length === 2 && finite(h[0]) && finite(h[1]);

/** Subtrayectos con forma válida (un documento manipulado no debe romper el render). */
function cleanPaths(paths: unknown): SubPath[] {
  if (!Array.isArray(paths)) return [];
  const out: SubPath[] = [];
  for (const sp of paths) {
    if (!sp || typeof sp !== "object" || !Array.isArray((sp as SubPath).points)) continue;
    const points: PathPoint[] = [];
    for (const p of (sp as SubPath).points) {
      if (!p || !finite(p.x) || !finite(p.y)) continue;
      const q: PathPoint = { x: p.x, y: p.y };
      if (okTuple(p.in)) q.in = p.in;
      if (okTuple(p.out)) q.out = p.out;
      if (p.type === "smooth") q.type = "smooth";
      points.push(q);
    }
    if (points.length >= 2) out.push((sp as SubPath).closed === true ? { points, closed: true } : { points });
  }
  return out;
}

/** Primer color de un degradado CSS (un borde de vector no admite degradados: usa su primer color). */
function firstColor(css: string): string {
  const m = /#[0-9a-f]{3,8}\b|(?:rgba?|hsla?|oklch|oklab|lab|lch)\([^()]*\)/i.exec(css);
  return m ? m[0] : MISSING_COLOR;
}

/**
 * Todo lo que hace falta para pintar un vector (D3), con los colores resueltos en los modos del nodo
 * (`modes` = los heredados del padre; el `theme` propio se aplica aquí). `null` si no es path/polygon/star.
 * Puro y determinista: memorízalo por objeto de nodo y modos.
 */
export function vectorRender(doc: RenderResources, node: JavNode, modes?: ThemeModes): VectorRender | null {
  if (!isVector(node)) return null;
  const m = ownModes(doc, node, modes);
  const fmt = colorFormat(doc, m);
  const width = sizeOf(node.width);
  const height = sizeOf(node.height);
  const radius: ShapeRadius = Math.max(0, resolveNumber(doc, Array.isArray(node.radius) ? node.radius[0] : node.radius, 0, m));

  const source = node.type === "path" ? { ...node, paths: cleanPaths(node.paths) } : node;
  const paths = vectorPaths(source, width, height, radius);
  const fillRule: FillRule = node.type === "path" && node.fillRule === "evenodd" ? "evenodd" : "nonzero";
  const d = pathD(paths);
  const clipPath = vectorClipPath(fillRule, d);

  // Relleno: la pintura de siempre recortada a la forma. El desenfoque de fondo va aquí (recortado), no en la caja.
  let fill: Css | null = null;
  let layers: Css[] | null = null;
  const backdrop = blurPx(doc, node.backdropBlur, m);
  const backdropCss: Css = backdrop > 0 ? { backdropFilter: `blur(${backdrop}px)`, WebkitBackdropFilter: `blur(${backdrop}px)` } : {};
  if (d) {
    const painted = fillCss(doc, node, m, fmt);
    if (painted.layers) {
      layers = painted.layers.map(({ borderRadius: _r, ...l }) => ({ ...l, clipPath }));
      if (backdrop > 0) layers.unshift({ ...VECTOR_FILL_BASE, pointerEvents: "none", zIndex: -1, ...backdropCss, clipPath });
    } else if (painted.background || backdrop > 0) {
      fill = { ...VECTOR_FILL_BASE };
      if (painted.background) fill.background = painted.background;
      if (painted.backgroundBlendMode) fill.backgroundBlendMode = painted.backgroundBlendMode;
      Object.assign(fill, backdropCss);
      fill.clipPath = clipPath;
    }
  }

  // Bordes visibles (el documento los guarda con el de ARRIBA primero).
  const cap: StrokeCap = typeof node.strokeCap === "string" && CAPS.has(node.strokeCap) ? node.strokeCap : "butt";
  const join: StrokeJoin = typeof node.strokeJoin === "string" && JOINS.has(node.strokeJoin) ? node.strokeJoin : "miter";
  const visibleStrokes = strokesOf((node as unknown as PaintProps).stroke).flatMap((s) => {
    if (s.visible === false || typeof s.color !== "string") return [];
    const w = resolveNumber(doc, s.width, 1, m);
    if (!Number.isFinite(w) || w <= 0) return [];
    const c = fmt(s.color);
    return [{ style: s.style, color: isCssGradient(c) ? firstColor(c) : c, width: round(w) }];
  });

  let strokePaths = paths;
  const arrows: VectorArrow[] = [];
  const top = visibleStrokes[0];
  if (top && node.type === "path" && d) {
    const arrowed = applyArrows(paths, node.startArrow, node.endArrow, top.width);
    strokePaths = arrowed.paths;
    for (const head of arrowed.heads) {
      const hd = pathD(head.paths);
      if (!hd) continue;
      arrows.push(
        head.filled
          ? { d: hd, fill: top.color, stroke: null, width: 0, cap, join }
          : { d: hd, fill: null, stroke: top.color, width: top.width, cap, join },
      );
    }
  }
  const strokeD = d ? pathD(strokePaths) : "";
  const strokes: VectorStroke[] = strokeD
    ? visibleStrokes
        .map((s): VectorStroke => {
          if (s.style === "dashed") return { d: strokeD, color: s.color, width: s.width, cap, join, dash: `${round(3 * s.width)} ${round(2 * s.width)}` };
          if (s.style === "dotted") return { d: strokeD, color: s.color, width: s.width, cap: "round", join, dash: `0 ${round(2 * s.width)}` };
          return { d: strokeD, color: s.color, width: s.width, cap, join };
        })
        .reverse()
    : [];

  return {
    width,
    height,
    ...(node.pathText ? { text: { ...node.pathText, font: `"${safeFont(doc, node.pathText.font, m)}", "Inter Variable", system-ui, sans-serif`, color: resolveColor(doc, node.pathText.color, m) ?? MISSING_COLOR } } : {}),
    svgWidth: Math.max(1, width),
    svgHeight: Math.max(1, height),
    fillRule,
    d,
    clipPath,
    fill,
    layers,
    strokes,
    arrows,
    hitPaths: paths.map((p) => pathD([p])).filter(Boolean),
    hitWidth: strokes.reduce((max, s) => Math.max(max, s.width), 0),
  };
}
