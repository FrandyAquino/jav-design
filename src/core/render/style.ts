import { resolveColor, resolveNumber, resolveValue } from "./resolve.ts";
import { applyTheme, defaultModes } from "./theme.ts";
import { isSafeFont, isSafeSrc } from "../model/safe.ts";
import type { JavDocument, JavNode, ParentLayout, Size, Stroke, StrokeSide, ThemeModes } from "../model/types.ts";

export type Css = Record<string, string | number>;

export const DEFAULT_FONT = "Inter";

const px = (n: number) => `${Math.round(n * 100) / 100}px`;

const ALIGN: Record<string, string> = { start: "flex-start", center: "center", end: "flex-end", stretch: "stretch" };
const JUSTIFY: Record<string, string> = { start: "flex-start", center: "center", end: "flex-end", between: "space-between" };
const VERTICAL: Record<string, string | undefined> = { middle: "center", bottom: "flex-end" };
const TRANSFORMS = { uppercase: 1, lowercase: 1, capitalize: 1 };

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
  switch (node.type) {
    case "text":
      return "hug";
    case "icon":
      return 24;
    case "image":
      return axis === "width" ? 240 : 160;
    case "frame":
      return node.layout && node.layout !== "none" ? "hug" : 100;
    default:
      return 100;
  }
}

export function parentLayoutOf(parent: JavNode | null): ParentLayout {
  if (!parent) return "root";
  return parent.layout ?? "none";
}

/**
 * Traduce un nodo Jav a CSS. Lo usan el canvas y el exportador HTML. `modes` son los modos heredados del
 * padre (sin ellos, los predeterminados); el `theme` del propio nodo se aplica aquí.
 */
export function nodeStyle(doc: JavDocument, node: JavNode, parentLayout: ParentLayout, modes?: ThemeModes): Css {
  const s: Css = { boxSizing: "border-box" };
  const m = node.theme ? applyTheme(doc, modes ?? defaultModes(doc), node.theme) : modes;
  const num = (v: unknown, fallback = 0) => resolveNumber(doc, v, fallback, m);
  const absolute = parentLayout === "root" || parentLayout === "none";

  if (absolute) {
    s.position = "absolute";
    s.left = px(node.x ?? 0);
    s.top = px(node.y ?? 0);
  } else {
    s.position = "relative";
    s.flexShrink = 0;
  }

  const width = node.width ?? defaultSize(node, "width");
  const height = node.height ?? defaultSize(node, "height");

  if (typeof width === "number") s.width = px(width);
  else if (width === "fill") {
    if (parentLayout === "horizontal") Object.assign(s, { flex: "1 1 0px", minWidth: 0 });
    else if (parentLayout === "vertical") s.alignSelf = "stretch";
    else s.width = "100%";
  } else s.width = node.type === "text" ? "max-content" : "fit-content";

  if (typeof height === "number") s.height = px(height);
  else if (height === "fill") {
    if (parentLayout === "vertical") Object.assign(s, { flex: "1 1 0px", minHeight: 0 });
    else if (parentLayout === "horizontal") s.alignSelf = "stretch";
    else s.height = "100%";
  }

  if (node.visible === false) s.display = "none";
  if (node.opacity !== undefined && node.opacity < 1) s.opacity = node.opacity;
  if (node.clip) s.overflow = "hidden";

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

  if (node.type !== "text" && node.type !== "icon" && node.fill) {
    const fill = resolveColor(doc, node.fill, m)!;
    s.background = fill;
  }
  const src = safeSrc(doc, node.src, m);
  if (node.type === "image" && src) {
    s.backgroundImage = `url("${src.replace(/"/g, "%22")}")`;
    s.backgroundSize = node.fit ?? "cover";
    s.backgroundPosition = "center";
    s.backgroundRepeat = "no-repeat";
  }

  if (node.type === "ellipse") s.borderRadius = "50%";
  else if (node.radius !== undefined) {
    s.borderRadius = Array.isArray(node.radius)
      ? node.radius.map((v) => px(num(v))).join(" ")
      : px(num(node.radius));
  }

  const shadows: string[] = [];
  if (node.shadow) {
    const sh = node.shadow;
    shadows.push(`${px(sh.x)} ${px(sh.y)} ${px(sh.blur)} ${px(sh.spread ?? 0)} ${resolveColor(doc, sh.color, m)}`);
  }
  if (node.stroke && node.type !== "text") shadows.push(...strokeShadows(doc, node.stroke, m));
  if (shadows.length) s.boxShadow = shadows.join(", ");

  if (node.type === "text") {
    s.fontFamily = `"${safeFont(doc, node.fontFamily, m)}", "Inter Variable", system-ui, sans-serif`;
    s.fontSize = px(num(node.fontSize, 16));
    s.fontWeight = num(node.fontWeight, 400);
    const leading = num(node.lineHeight, 1.4);
    // Un interlineado ≤ 0 o no finito no es CSS útil: vuelve al de por defecto (igual que la exportación React).
    s.lineHeight = Number.isFinite(leading) && leading > 0 ? leading : 1.4;
    const tracking = num(node.letterSpacing);
    if (tracking) s.letterSpacing = px(tracking);
    s.color = resolveColor(doc, node.color ?? node.fill, m) ?? "#111111";
    s.textAlign = node.textAlign ?? "left";
    s.whiteSpace = width === "hug" ? "pre" : "pre-wrap";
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
    s.color = resolveColor(doc, node.color ?? node.fill, m) ?? "currentColor";
    s.display = s.display === "none" ? "none" : "flex";
  }
  return s;
}

/**
 * Desplazamiento [x, y] de la sombra interior de cada lado, con `w` el ancho y `m` el ancho negativo.
 * Compartido por `strokeShadows` (CSS, separado por espacios) y la exportación a Tailwind (por `_`).
 */
export const SIDE_OFFSET: Record<StrokeSide, (w: string, m: string) => [string, string]> = {
  top: (w) => ["0", w],
  bottom: (_w, m) => ["0", m],
  left: (w) => [w, "0"],
  right: (_w, m) => [m, "0"],
};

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
export function strokeShadows(doc: JavDocument, stroke: Stroke, modes?: ThemeModes): string[] {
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
export function safeFont(doc: JavDocument, value: string | undefined, modes?: ThemeModes): string {
  const v = value === undefined ? DEFAULT_FONT : resolveValue(doc, value, modes);
  return typeof v === "string" && isSafeFont(v) && !v.startsWith("$") ? v : DEFAULT_FONT;
}

/** URL de imagen segura (resuelve $variables) o undefined. */
export function safeSrc(doc: JavDocument, value: string | undefined, modes?: ThemeModes): string | undefined {
  if (!value) return undefined;
  const v = resolveValue(doc, value, modes);
  return typeof v === "string" && isSafeSrc(v) && !v.startsWith("$") ? v : undefined;
}
