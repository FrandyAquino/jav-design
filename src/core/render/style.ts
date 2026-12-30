import { mapImageSrc, mapRejectedSrc, noteFont } from "./srcMapper.ts";
import type { RenderResources } from "./resources.ts";
import { blendOf, isInset, legacyEdges, px, simpleFill } from "./cssPrimitives.ts";
import { boxEdgeCss, boxShadows, effectCss, fillCss, imagePositionCss, outlineCss, SIDE_OFFSET, type ColorFormat } from "./paint.ts";
import { MISSING_COLOR, resolveColor, resolveNumber, resolveValue } from "./resolve.ts";
import { applyTheme, defaultModes } from "./theme.ts";
import { isSafeFont, isSafeSrc } from "../model/safe.ts";
import { transformCss } from "../model/transform.ts";
import { effectiveParentLayout, sizeLimits } from "../model/layout.ts";
import { overflowOf } from "../model/overflow.ts";
import { isVector } from "../model/vector.ts";
import { vectorShadowFilter } from "./vector.ts";
import { cropBackground, isValidCrop } from "../model/crop.ts";
import { isMaskChild, maskGroupCss } from "./mask.ts";
import { type JavNode, type ParentLayout, type Size, type Stroke, type StrokeSide, type ThemeModes } from "../model/types.ts";

export { SIDE_OFFSET };

export type Css = Record<string, string | number>;

export const DEFAULT_FONT = "Inter";


const ALIGN: Record<string, string> = { start: "flex-start", center: "center", end: "flex-end", stretch: "stretch", baseline: "baseline" };
const JUSTIFY: Record<string, string> = { start: "flex-start", center: "center", end: "flex-end", between: "space-between", around: "space-around" };
const VERTICAL: Record<string, string | undefined> = { middle: "center", bottom: "flex-end" };
const TRANSFORMS = { uppercase: 1, lowercase: 1, capitalize: 1 };

/**
 * CSS del desbordamiento (spec 017 · D3). `auto` y no `scroll`: la barra solo sale si hay algo que desplazar;
 * `thin` igual en canvas, HTML y React. Sin `overscroll-behavior`: en el canvas la rueda la gobierna D5.
 */
function overflowCss(node: JavNode): Css {
  switch (overflowOf(node)) {
    case "hidden":
      return { overflow: "hidden" };
    case "scroll-y":
      return { overflowX: "hidden", overflowY: "auto", scrollbarWidth: "thin" };
    case "scroll-x":
      return { overflowX: "auto", overflowY: "hidden", scrollbarWidth: "thin" };
    case "scroll":
      return { overflow: "auto", scrollbarWidth: "thin" };
    default:
      return {};
  }
}

export function insetClipCss(radii: NonNullable<JavNode["insetClip"]>): string {
  return radii.every((r) => r === 0) ? "inset(0)" : `inset(0 round ${radii.map((r) => `${r}px`).join(" ")})`;
}

/**
 * Estilo del `<span>` interior que corta un texto en `maxLines` líneas con «…» (canvas, HTML y React lo
 * envuelven igual). `null` sin `maxLines` válido o si el nodo no es un texto.
 */
export function textClampStyle(node: JavNode): Css | null {
  const n = node.maxLines;
  if (node.type !== "text" || typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 20) return null;
  return { display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: n, overflow: "hidden" };
}

export function defaultSize(node: JavNode, axis: "width" | "height"): Size {
  if (node.table) return axis === "width" ? 480 : node.table.rows.length * 40;
  if (node.chart) return axis === "width" ? 560 : 320;
  switch (node.type) {
    case "text":
      return "hug";
    case "icon":
      return 24;
    case "image":
      return axis === "width" ? 240 : 160;
    case "frame":
      return node.layout && node.layout !== "none" ? "hug" : 100;
    case "group":
      return "hug";
    default:
      return 100;
  }
}

export function parentLayoutOf(parent: JavNode | null): ParentLayout {
  if (!parent) return "root";
  if (parent.type === "group") return "group";
  return parent.layout ?? "none";
}

/**
 * Traduce un nodo Jav a CSS. Lo usan el canvas y el exportador HTML. `modes` son los modos heredados del
 * padre (sin ellos, los predeterminados); el `theme` del propio nodo se aplica aquí.
 */
export function nodeStyle(doc: RenderResources, node: JavNode, parentLayout: ParentLayout, modes?: ThemeModes): Css {
  const s: Css = { boxSizing: "border-box" };
  const m = node.theme ? applyTheme(doc, modes ?? defaultModes(doc), node.theme) : modes;
  const num = (v: unknown, fallback = 0) => resolveNumber(doc, v, fallback, m);
  // Un hijo `absolute` de un auto layout se pinta como en un frame libre (spec 015 · D3). El padre (frame) ya
  // está posicionado, así que es su bloque contenedor.
  const ctx = effectiveParentLayout(node, parentLayout);
  const absolute = ctx === "root" || ctx === "none";

  if (absolute) {
    s.position = "absolute";
    s.left = px(node.x ?? 0);
    s.top = px(node.y ?? 0);
  } else if (ctx === "group") {
    // Hijo de un grupo (spec 016 · D2): todos en la misma celda de la rejilla, colocados con márgenes; así la
    // celda (y el grupo) mide la unión de sus cajas sin medir nada aquí.
    s.position = "relative";
    s.gridArea = "1 / 1";
    s.justifySelf = "start";
    s.alignSelf = "start";
    if (node.x) s.marginLeft = px(node.x);
    if (node.y) s.marginTop = px(node.y);
  } else {
    s.position = "relative";
    s.flexShrink = 0;
  }

  if (node.type === "group") return groupStyle(doc, node, s, m);

  // Dentro de un grupo no hay caja que llenar: `fill` se pinta como `hug`.
  const width = hugInGroup(node.width ?? defaultSize(node, "width"), ctx);
  const height = hugInGroup(node.height ?? defaultSize(node, "height"), ctx);

  if (typeof width === "number") s.width = px(width);
  else if (width === "fill") {
    if (ctx === "horizontal") Object.assign(s, { flex: "1 1 0px", minWidth: 0 });
    else if (ctx === "vertical") s.alignSelf = "stretch";
    else s.width = "100%";
  } else s.width = node.type === "text" ? "max-content" : "fit-content";

  if (typeof height === "number") s.height = px(height);
  else if (height === "fill") {
    if (ctx === "vertical") Object.assign(s, { flex: "1 1 0px", minHeight: 0 });
    else if (ctx === "horizontal") s.alignSelf = "stretch";
    else s.height = "100%";
  }

  // Límites de tamaño (spec 015): solo si existen; tras `fill`, así pisan su `minWidth/minHeight: 0`.
  const limits = sizeLimits(node);
  if (limits.minW !== undefined) s.minWidth = px(limits.minW);
  if (limits.maxW !== undefined) s.maxWidth = px(limits.maxW);
  if (limits.minH !== undefined) s.minHeight = px(limits.minH);
  if (limits.maxH !== undefined) s.maxHeight = px(limits.maxH);

  if (node.visible === false) s.display = "none";
  if (node.opacity !== undefined && node.opacity < 1) s.opacity = node.opacity;
  // Máscara de su grupo (spec 023 · D8): ocupa su sitio y se mide, pero no se ve (recorta el grupo).
  if (node.visible !== false && isMaskChild(node, parentLayout)) s.visibility = "hidden";
  if (isVector(node)) return vectorBoxStyle(doc, node, s, m);
  Object.assign(s, overflowCss(node));
  if (node.insetClip) s.clipPath = insetClipCss(node.insetClip);

  if (node.type === "frame") {
    const layout = node.layout ?? "none";
    if (layout !== "none" && s.display !== "none") {
      s.display = "flex";
      s.flexDirection = layout === "horizontal" ? "row" : "column";
      s.alignItems = ALIGN[node.align ?? "start"];
      s.justifyContent = JUSTIFY[node.justify ?? "start"];
      if (node.wrap) s.flexWrap = "wrap";
      if (node.gap !== undefined) s.gap = px(num(node.gap));
    }
    if (node.padding !== undefined) {
      const p = Array.isArray(node.padding) ? node.padding.map((v) => num(v)) : [num(node.padding)];
      const [t, r = t, b = t, l = r] = p.length === 2 ? [p[0], p[1], p[0], p[1]] : p;
      s.padding = [t, r, b, l].map(px).join(" ");
    }
  }

  const fmt: ColorFormat = (v) => resolveColor(doc, v, m) ?? MISSING_COLOR;
  const raw = node as unknown as Record<string, unknown>;
  // Forma simple (un color o nada): exactamente el CSS de siempre. Con capas, paint.ts.
  if (raw.fill === undefined || typeof raw.fill === "string") {
    if (node.type !== "text" && node.type !== "icon" && node.fill) {
      const fill = resolveColor(doc, node.fill, m)!;
      s.background = fill;
    }
    const src = safeSrc(doc, node.src, m);
    if (node.type === "image" && src) {
      s.backgroundImage = `url("${src.replace(/"/g, "%22")}")`;
      // Con recorte (spec 023 · D6), `fit` no se aplica: se ve solo la parte recortada, estirada a la caja.
      const crop = isValidCrop(node.crop) ? cropBackground(node.crop) : null;
      s.backgroundSize = crop ? crop.size : node.fit === "stretch" ? "100% 100%" : (node.fit ?? "cover");
      s.backgroundPosition = crop ? crop.position : imagePositionCss(node.imagePosition);
      s.backgroundRepeat = "no-repeat";
    }
  } else {
    const fill = fillCss(doc, node, m, fmt);
    if (fill.background) s.background = fill.background;
    if (fill.backgroundBlendMode) s.backgroundBlendMode = fill.backgroundBlendMode;
    if (fill.isolate) s.isolation = "isolate";
  }

  if (node.type === "ellipse") s.borderRadius = "50%";
  else if (node.radius !== undefined) {
    s.borderRadius = Array.isArray(node.radius)
      ? node.radius.map((v) => px(num(v))).join(" ")
      : px(num(node.radius));
  }

  // Las capas negativas quedan dentro de la caja. Las sombras interiores suben solo si el relleno usa capas.
  const layeredFill = s.isolation === "isolate";
  if (boxEdgeCss(doc, node, m, fmt)) s.isolation = "isolate";
  const shadows = edgeShadows(doc, node, m, fmt).filter((sh) => !layeredFill || !isInset(sh));
  if (shadows.length) s.boxShadow = shadows.join(", ");
  if (!legacyEdges(node)) {
    const outline = outlineCss(doc, node, m, fmt);
    if (outline) Object.assign(s, outline);
  }
  Object.assign(s, effectCss(doc, node, m));

  if (node.type === "text") {
    s.fontFamily = `"${safeFont(doc, node.fontFamily, m)}", "Inter Variable", system-ui, sans-serif`;
    s.fontSize = px(num(node.fontSize, 16));
    s.fontWeight = num(node.fontWeight, 400);
    const leading = num(node.lineHeight, 1.4);
    // Un interlineado ≤ 0 o no finito no es CSS útil: vuelve al de por defecto (igual que la exportación React).
    s.lineHeight = Number.isFinite(leading) && leading > 0 ? leading : 1.4;
    const tracking = num(node.letterSpacing);
    if (tracking) s.letterSpacing = px(tracking);
    s.color = resolveColor(doc, node.color ?? simpleFill(node), m) ?? "#111111";
    s.textAlign = node.textAlign ?? "left";
    // Texto hug con máximo: crece hasta `maxWidth` y luego salta de línea (spec 015 · D3).
    s.whiteSpace = width === "hug" && limits.maxW === undefined ? "pre" : "pre-wrap";
    s.overflowWrap = "anywhere";
    if (node.fontStyle === "italic") s.fontStyle = "italic";
    if (node.textDecoration === "underline" || node.textDecoration === "line-through") s.textDecorationLine = node.textDecoration;
    if (node.textTransform && node.textTransform !== "none" && Object.hasOwn(TRANSFORMS, node.textTransform)) s.textTransform = node.textTransform;
    // Con alto `hug` la caja mide lo que el texto: alinear en vertical no movería nada.
    const vertical = height !== "hug" && node.verticalAlign && Object.hasOwn(VERTICAL, node.verticalAlign) ? VERTICAL[node.verticalAlign] : undefined;
    if (vertical && s.display !== "none") {
      s.display = "flex";
      s.flexDirection = "column";
      s.justifyContent = vertical;
    }
    if (textClampStyle(node) && height !== "hug") s.overflow = "hidden";
  }
  if (node.type === "icon") {
    s.color = resolveColor(doc, node.color ?? simpleFill(node), m) ?? "currentColor";
    s.display = s.display === "none" ? "none" : "flex";
  }
  // Rotación y volteo (spec 013 · D3): solo si hay algo que aplicar, para que el CSS sin rotación no cambie.
  const transform = transformCss(node);
  if (transform) s.transform = transform;
  return s;
}

/**
 * Resto del CSS de la caja de un vector (spec 020 · D3): sin `background`, `border-radius`, `border`,
 * `outline` ni `box-shadow` (relleno y borde van en hijos, ver `vectorRender`); `overflow: visible` para que el
 * borde centrado y los remates asomen. Sombras exteriores → `drop-shadow(...)` y luego el `blur(...)` de capa.
 * El desenfoque de fondo va en el `div` del relleno, recortado a la forma.
 */
function vectorBoxStyle(doc: RenderResources, node: JavNode, s: Css, m: ThemeModes | undefined): Css {
  s.overflow = "visible";
  const fmt: ColorFormat = (v) => resolveColor(doc, v, m) ?? MISSING_COLOR;
  const blur = effectCss(doc, { ...node, backdropBlur: undefined, blendMode: undefined }, m).filter;
  const filter = [vectorShadowFilter(doc, node, m, fmt), blur].filter(Boolean).join(" ");
  if (filter) s.filter = filter;
  const blend = blendOf(node.blendMode);
  if (blend) s.mixBlendMode = blend;
  // Modo capas: las capas del relleno van con z-index -1 y necesitan su contexto de apilado.
  if (typeof (node as { fill?: unknown }).fill === "object" && fillCss(doc, node, m, fmt).layers) s.isolation = "isolate";
  const transform = transformCss(node);
  if (transform) s.transform = transform;
  return s;
}

const hugInGroup = (size: Size, ctx: ParentLayout): Size => (ctx === "group" && size === "fill" ? "hug" : size);

/**
 * Resto del CSS de un `group` (spec 016 · D2): una rejilla de una celda que mide lo que la unión de sus hijos.
 * Sin tamaño de modelo ni pintura (aunque el documento trajera alguna); opacidad, fusión, rotación y volteo sí.
 */
function groupStyle(doc: RenderResources, node: JavNode, s: Css, m: ThemeModes | undefined): Css {
  if (node.visible === false) s.display = "none";
  else s.display = "grid";
  s.width = "max-content";
  s.height = "max-content";
  if (node.opacity !== undefined && node.opacity < 1) s.opacity = node.opacity;
  const blend = blendOf(node.blendMode);
  if (blend) s.mixBlendMode = blend;
  const transform = transformCss(node);
  if (transform) s.transform = transform;
  // Grupo de máscara (spec 023 · D8): recorta a sus hijos con la forma o el alfa de la máscara. Sin máscara, nada.
  if (node.visible !== false) {
    const mask = maskGroupCss(doc, node, m);
    if (mask) Object.assign(s, mask);
  }
  return s;
}


/**
 * Capas de relleno del nodo como `div` (modo capas de D3: alguna imagen con opacidad < 1), de abajo arriba,
 * para pintarlas como primeros hijos. `null` si el nodo se pinta solo con `background`.
 */
export function nodeLayers(doc: RenderResources, node: JavNode, _parentLayout: ParentLayout, modes?: ThemeModes): Css[] | null {
  // Los vectores pintan sus capas recortadas a la forma (`vectorRender`), no aquí.
  if (node.type === "group" || isVector(node)) return null;
  const m = node.theme ? applyTheme(doc, modes ?? defaultModes(doc), node.theme) : modes;
  const fmt: ColorFormat = (v) => resolveColor(doc, v, m) ?? MISSING_COLOR;
  const fill = (node as { fill?: unknown }).fill;
  const layers = typeof fill === "object" ? fillCss(doc, node, m, fmt).layers : null;
  const border = boxEdgeCss(doc, node, m, fmt);
  if (!layers && !border) return null;
  const result = [...layers ?? []];
  const overlay = { position: "absolute", inset: 0, borderRadius: "inherit", pointerEvents: "none", zIndex: -1 };
  // Las capas van con z-index -1: el inset de la caja quedaría debajo de ellas.
  const inset = layers ? edgeShadows(doc, node, m, fmt).filter(isInset) : [];
  if (inset.length) result.push({ ...overlay, boxShadow: inset.join(", ") });
  if (border) result.push({ ...overlay, ...border, boxSizing: "border-box" });
  return result;
}


/** Bordes sólidos y sombras como `box-shadow`, en su orden; las formas antiguas con el CSS de siempre. */
function edgeShadows(doc: RenderResources, node: JavNode, m: ThemeModes | undefined, fmt: ColorFormat): string[] {
  if (!legacyEdges(node)) return boxShadows(doc, node, m, fmt);
  // Borde y sombra de siempre: mismo CSS byte a byte (la sombra exterior antes que el borde interior; no se solapan).
  const shadows: string[] = [];
  if (node.shadow) {
    const sh = node.shadow;
    shadows.push(`${px(sh.x)} ${px(sh.y)} ${px(sh.blur)} ${px(sh.spread ?? 0)} ${resolveColor(doc, sh.color, m)}`);
  }
  if (node.stroke && node.type !== "text") shadows.push(...strokeShadows(doc, node.stroke, m));
  return shadows;
}

/** Orden canónico de los lados de un borde. */
export const STROKE_SIDES: readonly StrokeSide[] = ["top", "right", "bottom", "left"];

/** Lados efectivos de un borde: únicos, en orden canónico; `sides` ausente o vacío = los cuatro. */
export function strokeSides(stroke: Pick<Stroke, "sides">): StrokeSide[] {
  const set = new Set(stroke.sides ?? []);
  const sides = STROKE_SIDES.filter((side) => set.has(side));
  return sides.length ? sides : [...STROKE_SIDES];
}

/**
 * Borde con los lados indicados, normalizado: lados únicos en orden canónico; `[]` o los cuatro lados
 * equivalen al borde completo y se guardan sin `sides`.
 */
export function withSides(stroke: Stroke, sides: readonly StrokeSide[]): Stroke {
  const { sides: _old, ...rest } = stroke;
  const set = new Set(sides);
  const normalized = STROKE_SIDES.filter((side) => set.has(side));
  return normalized.length === 0 || normalized.length === STROKE_SIDES.length ? rest : { ...rest, sides: normalized };
}

/**
 * Borde interior como sombras `inset` (no ocupa espacio): una para los cuatro lados
 * o una por lado en `stroke.sides` (top `inset 0 W 0 0 C`, bottom `inset 0 -W 0 0 C`, …).
 */
export function strokeShadows(doc: RenderResources, stroke: Stroke, modes?: ThemeModes): string[] {
  const width = resolveNumber(doc, stroke.width, 1, modes);
  const color = resolveColor(doc, stroke.color, modes);
  const sides = [...new Set((stroke.sides ?? []).filter((side) => Object.hasOwn(SIDE_OFFSET, side)))];
  if (sides.length === 0 || sides.length === 4) return [`inset 0 0 0 ${px(width)} ${color}`];
  // Por lado, un ancho negativo invertiría el lado: se trata como 0.
  return sides.map((side) => {
    const w = Math.max(0, width);
    return `inset ${SIDE_OFFSET[side](px(w), px(-w)).join(" ")} 0 0 ${color}`;
  });
}

export function cssText(style: Css): string {
  return Object.entries(style)
    .map(([k, v]) => `${k.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase())}:${v}`)
    .join(";");
}

/** PascalCase de lucide a partir de `arrow-right` o `ArrowRight`. Solo letras y números: se usa como identificador en el TSX. */
export function iconKey(name: string): string {
  const key = name
    .replace(/[^A-Za-z0-9\s_-]/g, "")
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((p) => p[0].toUpperCase() + p.slice(1))
    .join("");
  return /^[A-Z][A-Za-z0-9]*$/.test(key) ? key : "CircleHelp";
}

/** Familia tipográfica segura (resuelve $variables); si no es válida, la de por defecto. */
export function safeFont(doc: RenderResources, value: string | undefined, modes?: ThemeModes): string {
  const v = value === undefined ? DEFAULT_FONT : resolveValue(doc, value, modes);
  const family = typeof v === "string" && isSafeFont(v) && !v.startsWith("$") ? v : DEFAULT_FONT;
  noteFont(family);
  return family;
}

/** URL de imagen segura (resuelve $variables) o undefined. */
export function safeSrc(doc: RenderResources, value: string | undefined, modes?: ThemeModes): string | undefined {
  if (!value) return undefined;
  const v = resolveValue(doc, value, modes);
  if (typeof v === "string" && isSafeSrc(v) && !v.startsWith("$")) return mapImageSrc(v, value);
  return mapRejectedSrc(typeof v === "string" ? v : undefined, value);
}

/** Expand layout shorthands before diffing viewport snapshots: a later longhand reset must not undo its shorthand. */
export function longhandStyle(style: Css): Css {
  const { flex, overflow, ...css } = style;
  if (flex !== undefined) {
    const [grow, shrink, basis] = String(flex).split(" ");
    Object.assign(css, { flexGrow: grow!, flexShrink: shrink!, flexBasis: basis! });
  }
  if (overflow !== undefined) Object.assign(css, { overflowX: overflow, overflowY: overflow });
  return css;
}
