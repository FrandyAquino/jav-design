import { resolveColor, resolveNumber } from "./resolve.ts";
import type { JavDocument, JavNode, ParentLayout, Size } from "./types.ts";

export type Css = Record<string, string | number>;

export const DEFAULT_FONT = "Inter";

const px = (n: number) => `${Math.round(n * 100) / 100}px`;

const ALIGN: Record<string, string> = { start: "flex-start", center: "center", end: "flex-end", stretch: "stretch" };
const JUSTIFY: Record<string, string> = { start: "flex-start", center: "center", end: "flex-end", between: "space-between" };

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

/** Traduce un nodo Jav a CSS. Lo usan el canvas y el exportador HTML. */
export function nodeStyle(doc: JavDocument, node: JavNode, parentLayout: ParentLayout): Css {
  const s: Css = { boxSizing: "border-box" };
  const num = (v: unknown, fallback = 0) => resolveNumber(doc, v, fallback);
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
    const fill = resolveColor(doc, node.fill)!;
    s.background = fill;
  }
  if (node.type === "image" && node.src) {
    s.backgroundImage = `url("${node.src.replace(/"/g, "%22")}")`;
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
    shadows.push(`${px(sh.x)} ${px(sh.y)} ${px(sh.blur)} ${px(sh.spread ?? 0)} ${resolveColor(doc, sh.color)}`);
  }
  if (node.stroke && node.type !== "text") {
    shadows.push(`inset 0 0 0 ${px(num(node.stroke.width, 1))} ${resolveColor(doc, node.stroke.color)}`);
  }
  if (shadows.length) s.boxShadow = shadows.join(", ");

  if (node.type === "text") {
    s.fontFamily = `"${node.fontFamily ?? DEFAULT_FONT}", "Inter Variable", system-ui, sans-serif`;
    s.fontSize = px(num(node.fontSize, 16));
    s.fontWeight = num(node.fontWeight, 400);
    s.lineHeight = node.lineHeight ?? 1.4;
    if (node.letterSpacing) s.letterSpacing = px(node.letterSpacing);
    s.color = resolveColor(doc, node.color ?? node.fill) ?? "#111111";
    s.textAlign = node.textAlign ?? "left";
    s.whiteSpace = width === "hug" ? "pre" : "pre-wrap";
    s.overflowWrap = "anywhere";
  }
  if (node.type === "icon") {
    s.color = resolveColor(doc, node.color ?? node.fill) ?? "currentColor";
    s.display = s.display === "none" ? "none" : "flex";
  }
  return s;
}

export function cssText(style: Css): string {
  return Object.entries(style)
    .map(([k, v]) => `${k.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase())}:${v}`)
    .join(";");
}

/** PascalCase de lucide a partir de `arrow-right` o `ArrowRight`. */
export function iconKey(name: string): string {
  return name
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((p) => p[0].toUpperCase() + p.slice(1))
    .join("");
}
