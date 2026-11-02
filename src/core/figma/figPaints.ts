/**
 * Pinturas, bordes, efectos y fusión de Figma → Jav (spec 026 · D8a, T4). Puro.
 *
 * Figma guarda las listas **de abajo arriba**; Jav, con la primera ARRIBA: aquí se invierten. Los topes son
 * los del modelo (`MAX_FILLS`, `MAX_IMAGE_FILLS`, `MAX_STOPS`, `MAX_STROKES`, `MAX_SHADOWS`, `MAX_BLUR`) y
 * se quitan siempre las de más abajo. Todo color sale como hex de 6 u 8 dígitos (siempre pasa `isSafeColor`).
 * `figPaintProps` junta todo en la forma compacta del documento (`compactFill`/`compactStrokes`/`compactShadows`).
 */
import {
  MAX_BLUR, MAX_FILLS, MAX_IMAGE_FILLS, MAX_SHADOWS, MAX_STOPS, MAX_STROKES,
  compactFill, compactShadows, compactStrokes,
} from "../model/paints.ts";
import { isSafeColor, isSafeSrc } from "../model/safe.ts";
import {
  BLEND_MODES, type ArrowHead, type BlendMode, type Fill, type GradientPaint, type GradientStop, type ImageFit,
  type NodeProps, type Paint, type Shadow, type Stroke, type StrokeCap, type StrokeJoin, type StrokeSide,
} from "../model/types.ts";
import {
  arr, bool, field, hashHex, num, readColor, readMatrix, readVector, str,
  type FigMatrix, type FigNodeProps, type WarningKey,
} from "./figTypes.ts";

/** Imágenes ya preparadas por el editor (D9b): hash (40 hex, minúscula) → `data:` y tamaño. */
export interface FigImages {
  get(hash: string): { src: string; width: number; height: number } | null;
  /** true si el archivo trae esa imagen aunque `get` no la dé (no se pudo preparar o pasa de 3 MB). */
  has?(hash: string): boolean;
}

export interface PaintContext {
  /** Caja del nodo en px (para degradados). */
  w: number;
  h: number;
  images: FigImages;
  /**
   * Presupuesto de caracteres de `src` que quedan en el documento (D9b): cada uso de una imagen lo gasta.
   * Si no cabe, marcador y aviso `imageBudget`. Se comparte entre todos los nodos (es mutable a propósito).
   */
  budget: { chars: number };
  /**
   * Avisos. Al pegar (sin imágenes), T3 puede traducir `imageMissing` a `pasteImages` en este callback.
   */
  warn: (key: WarningKey, detail?: string) => void;
}

/** Marcador de imagen que falta o no cabe: el gris de Figma (contenido del documento, no token del editor). */
export const IMAGE_PLACEHOLDER = "#D9D9D9";
/** Relleno de una instancia vacía (D7). */
export const EMPTY_INSTANCE_FILL = "#E5E7EB";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (v: number, d = 2) => {
  const k = 10 ** d;
  return Math.round(v * k) / k || 0;
};
const hex2 = (v: number) => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, "0");

// ---------------------------------------------------------------------------
// Color y fusión

/** `{r,g,b,a}` (0–1, se acotan) × `opacity` → `#rrggbb` o `#rrggbbaa`. Sin r/g/b finitos → `null`. */
export function figColor(c: unknown, opacity = 1): string | null {
  const color = readColor(c);
  if (!color) return null;
  const a = clamp(color.a, 0, 1) * clamp(Number.isFinite(opacity) ? opacity : 1, 0, 1);
  const alpha = hex2(a);
  const out = `#${hex2(color.r)}${hex2(color.g)}${hex2(color.b)}${alpha === "ff" ? "" : alpha}`;
  return isSafeColor(out) ? out : null;
}

const BLEND_SET = new Set<string>(BLEND_MODES);

/** Modo de fusión de Figma → Jav. `NORMAL`/`PASS_THROUGH`/ausente → `undefined`; lineales y desconocidos → aviso. */
export function figBlend(mode: unknown, warn: PaintContext["warn"]): BlendMode | undefined {
  if (typeof mode !== "string" || mode === "NORMAL" || mode === "PASS_THROUGH") return undefined;
  const css = mode.toLowerCase().replace(/_/g, "-");
  if (css !== "normal" && BLEND_SET.has(css)) return css as BlendMode;
  warn("blend");
  return undefined;
}

// ---------------------------------------------------------------------------
// Degradados

type Pt = { x: number; y: number };

/** Inversa de una matriz 2×3; `null` si no es invertible (o no es finita). */
function invert(m: FigMatrix): FigMatrix | null {
  const det = m.m00 * m.m11 - m.m01 * m.m10;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  const m00 = m.m11 / det, m01 = -m.m01 / det, m10 = -m.m10 / det, m11 = m.m00 / det;
  const out = { m00, m01, m10, m11, m02: -(m00 * m.m02 + m01 * m.m12), m12: -(m10 * m.m02 + m11 * m.m12) };
  return Object.values(out).every(Number.isFinite) ? out : null;
}

const apply = (m: FigMatrix, x: number, y: number): Pt => ({ x: m.m00 * x + m.m01 * y + m.m02, y: m.m10 * x + m.m11 * y + m.m12 });

const IDENTITY: FigMatrix = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };

/** Paso del espacio del degradado al de la caja normalizada (0–1). Sin `transform` → identidad. */
function gradientToBox(paint: unknown): FigMatrix | null {
  const t = field(paint, "transform");
  return t === undefined ? IDENTITY : invert(readMatrix(t) ?? IDENTITY);
}

/** Paradas ordenadas, acotadas y como mucho `MAX_STOPS`. Colores sin opacidad de la pintura (va en `opacity`). */
function readStops(paint: unknown): GradientStop[] {
  const out: GradientStop[] = [];
  for (const s of arr(field(paint, "stops")) ?? []) {
    const color = figColor(field(s, "color"));
    const position = num(field(s, "position"));
    if (color && position !== undefined) out.push({ color, position: clamp(position, 0, 1) });
  }
  return out
    .map((s, i) => ({ s, i }))
    .sort((a, b) => a.s.position - b.s.position || a.i - b.i)
    .map(({ s }) => s)
    .slice(0, MAX_STOPS);
}

/** Ángulo CSS (0 = arriba, 90 = derecha) de un vector en px de pantalla (y hacia abajo), en [0, 360). */
const cssAngle = (dx: number, dy: number) => {
  const a = (Math.atan2(dx, -dy) * 180) / Math.PI;
  return round(((a % 360) + 360) % 360);
};

/**
 * Lineal: los extremos `(0, .5)` y `(1, .5)` del espacio del degradado, llevados a px de la caja. CSS mide la
 * línea por las esquinas (largo `L = |w·sen θ| + |h·cos θ|`, centrada), así que cada parada se recoloca
 * proyectando su punto sobre esa línea.
 */
function linearPaint(paint: unknown, stops: GradientStop[], ctx: PaintContext): GradientPaint | null {
  const m = gradientToBox(paint);
  if (!m) return null;
  const w = ctx.w > 0 ? ctx.w : 1, h = ctx.h > 0 ? ctx.h : 1;
  const a = apply(m, 0, 0.5), b = apply(m, 1, 0.5);
  const s = { x: a.x * w, y: a.y * h }, e = { x: b.x * w, y: b.y * h };
  const dx = e.x - s.x, dy = e.y - s.y;
  if (Math.hypot(dx, dy) < 1e-9) return null;
  const angle = cssAngle(dx, dy);
  const rad = (angle * Math.PI) / 180;
  const dir = { x: Math.sin(rad), y: -Math.cos(rad) };
  const L = Math.abs(w * dir.x) + Math.abs(h * dir.y);
  const p0 = { x: w / 2 - (dir.x * L) / 2, y: h / 2 - (dir.y * L) / 2 };
  const proj = (p: Pt) => (p.x - p0.x) * dir.x + (p.y - p0.y) * dir.y;
  const ps = proj(s), pe = proj(e);
  const placed = stops.map((st) => ({ color: st.color, position: round(clamp((ps + st.position * (pe - ps)) / L, 0, 1), 4) }));
  return { type: "linear", stops: placed, angle };
}

/** Radial (y diamante): centro = imagen de `(.5, .5)`; radios = largo de los dos ejes, sin girar. */
function radialPaint(paint: unknown, stops: GradientStop[], ctx: PaintContext): GradientPaint | null {
  const m = gradientToBox(paint);
  if (!m) return null;
  const w = ctx.w > 0 ? ctx.w : 1, h = ctx.h > 0 ? ctx.h : 1;
  const c = apply(m, 0.5, 0.5), ax = apply(m, 1, 0.5), ay = apply(m, 0.5, 1);
  const v1 = { x: (ax.x - c.x) * w, y: (ax.y - c.y) * h }, v2 = { x: (ay.x - c.x) * w, y: (ay.y - c.y) * h };
  const l1 = Math.hypot(v1.x, v1.y), l2 = Math.hypot(v2.x, v2.y);
  // Elipse girada → se aproxima sin girar: el eje más horizontal da el radio en x.
  const [rx, ry] = Math.abs(v1.x) >= Math.abs(v1.y) ? [l1, l2] : [l2, l1];
  const size: [number, number] = [round(clamp(rx / w, 0.01, 4), 4), round(clamp(ry / h, 0.01, 4), 4)];
  const center: [number, number] = [round(clamp(c.x, 0, 1), 4), round(clamp(c.y, 0, 1), 4)];
  return { type: "radial", stops, center, size };
}

/** Angular: centro como el radial; inicio = dirección del eje x del degradado **(a verificar)**. */
function angularPaint(paint: unknown, stops: GradientStop[], ctx: PaintContext): GradientPaint | null {
  const m = gradientToBox(paint);
  if (!m) return null;
  const w = ctx.w > 0 ? ctx.w : 1, h = ctx.h > 0 ? ctx.h : 1;
  const c = apply(m, 0.5, 0.5), ax = apply(m, 1, 0.5);
  const dx = (ax.x - c.x) * w, dy = (ax.y - c.y) * h;
  const center: [number, number] = [round(clamp(c.x, 0, 1), 4), round(clamp(c.y, 0, 1), 4)];
  return { type: "angular", stops, center, angle: Math.hypot(dx, dy) < 1e-9 ? 0 : cssAngle(dx, dy) };
}

// ---------------------------------------------------------------------------
// Rellenos

const FIT: Record<string, ImageFit> = { FILL: "cover", FIT: "contain", STRETCH: "stretch", TILE: "cover" };
const UNSUPPORTED = new Set(["EMOJI", "VIDEO", "NOISE", "TEXTURE", "PATTERN"]);

/** Opacidad (si no es 1), fusión y visibilidad comunes a todas las capas. */
function base(paint: unknown, ctx: PaintContext, withOpacity: boolean): Partial<Pick<Paint, "opacity" | "blendMode" | "visible">> {
  const out: Partial<Pick<Paint, "opacity" | "blendMode" | "visible">> = {};
  const opacity = num(field(paint, "opacity"));
  if (withOpacity && opacity !== undefined && opacity < 1) out.opacity = round(clamp(opacity, 0, 1), 3);
  const blend = figBlend(field(paint, "blendMode"), ctx.warn);
  if (blend) out.blendMode = blend;
  if (bool(field(paint, "visible")) === false) out.visible = false;
  return out;
}

const solid = (color: string, b: Partial<Pick<Paint, "blendMode" | "visible">>): Paint => ({ type: "solid", color, ...b });

/** Una pintura de Figma → capa de Jav, o `null` si no se admite (con su aviso). */
function figPaint(paint: unknown, ctx: PaintContext): Paint | null {
  const type = str(field(paint, "type"), 64);
  const opacity = num(field(paint, "opacity")) ?? 1;
  switch (type) {
    case "SOLID": {
      const color = figColor(field(paint, "color"), opacity);
      return color ? solid(color, base(paint, ctx, false)) : null;
    }
    case "GRADIENT_LINEAR":
    case "GRADIENT_RADIAL":
    case "GRADIENT_ANGULAR":
    case "GRADIENT_DIAMOND": {
      const stops = readStops(paint);
      if (stops.length === 0) return null;
      if (type === "GRADIENT_DIAMOND") ctx.warn("diamond");
      const g =
        stops.length < 2 ? null
        : type === "GRADIENT_LINEAR" ? linearPaint(paint, stops, ctx)
        : type === "GRADIENT_ANGULAR" ? angularPaint(paint, stops, ctx)
        : radialPaint(paint, stops, ctx);
      // Una sola parada o matriz no invertible: la primera parada como sólido.
      if (!g) return solid(figColor(hexToFig(stops[0]!.color), opacity) ?? stops[0]!.color, base(paint, ctx, false));
      return { ...g, ...base(paint, ctx, true) };
    }
    case "IMAGE": {
      const b = base(paint, ctx, true);
      const mode = str(field(paint, "imageScaleMode"), 32) ?? "FILL";
      if (mode === "TILE") ctx.warn("tile");
      const hash = hashHex(field(field(paint, "image"), "hash"));
      const img = hash ? ctx.images.get(hash) : null;
      if (!img || !isSafeSrc(img.src)) {
        // Está en el archivo pero no se pudo preparar (p. ej. > 3 MB sin recompresión): no «falta», no cabe.
        ctx.warn(hash && ctx.images.has?.(hash) ? "imageBudget" : "imageMissing");
        return solid(IMAGE_PLACEHOLDER, { ...(b.visible === false ? { visible: false } : {}) });
      }
      if (img.src.length > ctx.budget.chars) {
        ctx.warn("imageBudget");
        return solid(IMAGE_PLACEHOLDER, { ...(b.visible === false ? { visible: false } : {}) });
      }
      ctx.budget.chars -= img.src.length;
      const fit = FIT[mode] ?? "cover";
      return { type: "image", src: img.src, ...(fit === "cover" ? {} : { fit }), ...b };
    }
    default:
      ctx.warn("unsupportedPaint");
      return null;
  }
}

/** `#rrggbb[aa]` → `{r,g,b,a}` 0–1 (para reaplicar la opacidad de la pintura a una parada). */
function hexToFig(hex: string): { r: number; g: number; b: number; a: number } {
  const v = (i: number) => parseInt(hex.slice(i, i + 2), 16) / 255;
  return { r: v(1), g: v(3), b: v(5), a: hex.length === 9 ? v(7) : 1 };
}

/**
 * `fillPaints` (de abajo arriba) → capas de Jav (la de arriba primero), como mucho `MAX_FILLS` y
 * `MAX_IMAGE_FILLS`: las de más abajo se quitan con aviso `fillsCapped`. Se recorre de arriba abajo para
 * que el presupuesto de imágenes lo gasten primero las que se ven.
 */
export function figFills(paints: unknown, ctx: PaintContext): Paint[] {
  const list = arr(paints) ?? [];
  const out: Paint[] = [];
  let images = 0, capped = false;
  for (let i = list.length - 1; i >= 0; i--) {
    const raw = list[i];
    const type = str(field(raw, "type"), 64);
    if (type && UNSUPPORTED.has(type)) {
      ctx.warn("unsupportedPaint");
      continue;
    }
    if (out.length >= MAX_FILLS || (type === "IMAGE" && images >= MAX_IMAGE_FILLS)) {
      capped = true;
      continue;
    }
    const p = figPaint(raw, ctx);
    if (!p) continue;
    if (p.type === "image") images++;
    out.push(p);
  }
  if (capped) ctx.warn("fillsCapped");
  return out;
}

// ---------------------------------------------------------------------------
// Bordes

/** Primer color visible de una pintura (sólido o primera parada); la imagen no tiene color. */
function paintColor(paint: unknown, warn: PaintContext["warn"]): string | null {
  const type = str(field(paint, "type"), 64);
  const opacity = num(field(paint, "opacity")) ?? 1;
  if (type === "SOLID") return figColor(field(paint, "color"), opacity);
  if (type?.startsWith("GRADIENT_")) {
    const first = readStops(paint)[0];
    if (!first) return null;
    warn("paintSimplified");
    return figColor(hexToFig(first.color), opacity);
  }
  return null;
}

/** Color de un texto (D9a): la capa de relleno visible de más arriba; degradado → su primer color con aviso. */
export function figTextColor(paints: unknown, warn: PaintContext["warn"]): string | undefined {
  const list = arr(paints) ?? [];
  for (let i = list.length - 1; i >= 0; i--) {
    const p = list[i];
    if (bool(field(p, "visible")) === false) continue;
    const type = str(field(p, "type"), 64);
    if (type !== "SOLID" && !type?.startsWith("GRADIENT_")) continue;
    const c = paintColor(p, warn);
    if (c) return c;
  }
  return undefined;
}

const ALIGN: Record<string, Stroke["align"]> = { INSIDE: "inside", CENTER: "center", OUTSIDE: "outside" };

/**
 * `strokePaints` + grosor, alineación, discontinuo y lados → bordes de Jav (el de arriba primero, máx.
 * `MAX_STROKES`). Degradado → color de su primera parada (aviso); imagen → fuera (aviso). Con lados
 * independientes: `sides` = los de grosor > 0 y `width` = el mayor. Un borde discontinuo va en los cuatro lados
 * (regla del esquema), así que con `sides` se queda sólido; y solo el primero se marca discontinuo.
 */
export function figStrokes(node: FigNodeProps, ctx: PaintContext): Stroke[] {
  const list = node.strokePaints ?? [];
  if (list.length === 0) return [];
  let width = node.strokeWeight ?? 1;
  let sides: StrokeSide[] | undefined;
  if (node.borderStrokeWeightsIndependent) {
    const weights: [StrokeSide, number][] = [
      ["top", node.borderTopWeight ?? width], ["right", node.borderRightWeight ?? width],
      ["bottom", node.borderBottomWeight ?? width], ["left", node.borderLeftWeight ?? width],
    ];
    const on = weights.filter(([, v]) => v > 0);
    if (on.length === 0) return [];
    width = Math.max(...on.map(([, v]) => v));
    if (new Set(on.map(([, v]) => v)).size > 1) ctx.warn("strokeSides");
    if (on.length < 4) sides = on.map(([s]) => s);
  }
  if (!(width > 0)) return [];
  width = round(Math.min(width, 1000));
  const align = ALIGN[node.strokeAlign ?? ""] ?? "inside";
  const dashed = !sides && (node.dashPattern?.some((d) => d > 0) ?? false);
  const out: Stroke[] = [];
  let capped = false;
  for (let i = list.length - 1; i >= 0; i--) {
    const p = list[i];
    const type = str(field(p, "type"), 64);
    if (type === "IMAGE") {
      ctx.warn("strokeImage");
      continue;
    }
    if (type && UNSUPPORTED.has(type)) {
      ctx.warn("unsupportedPaint");
      continue;
    }
    const color = paintColor(p, ctx.warn);
    if (!color) {
      if (type && type !== "SOLID" && !type.startsWith("GRADIENT_")) ctx.warn("unsupportedPaint");
      continue;
    }
    if (out.length >= MAX_STROKES) {
      capped = true;
      continue;
    }
    const s: Stroke = { color, width };
    if (sides) s.sides = sides;
    if (align !== "inside") s.align = align;
    if (dashed && out.length === 0) s.style = "dashed";
    if (bool(field(p, "visible")) === false) s.visible = false;
    out.push(s);
  }
  if (capped) ctx.warn("fillsCapped");
  return out;
}

const CAPS: Record<string, StrokeCap> = { NONE: "butt", ROUND: "round", SQUARE: "square" };
const ARROWS: Record<string, ArrowHead> = {
  ARROW_LINES: "line", ARROW_EQUILATERAL: "triangle", TRIANGLE_FILLED: "triangle", CIRCLE_FILLED: "circle", DIAMOND_FILLED: "diamond",
};
const JOINS: Record<string, StrokeJoin> = { MITER: "miter", ROUND: "round", BEVEL: "bevel" };

/**
 * Remates y uniones (solo `path`/`polygon`/`star`; lo decide T3). Una flecha en `strokeCap` del nodo vale para
 * los dos extremos, como en `LineNode.strokeCap` de Figma **(a verificar)**. Valores por defecto, omitidos.
 */
export function figStrokeShape(node: FigNodeProps): Pick<NodeProps, "strokeCap" | "strokeJoin" | "startArrow" | "endArrow"> {
  const out: Pick<NodeProps, "strokeCap" | "strokeJoin" | "startArrow" | "endArrow"> = {};
  const cap = node.strokeCap ?? "";
  if (CAPS[cap] && CAPS[cap] !== "butt") out.strokeCap = CAPS[cap];
  if (ARROWS[cap]) out.startArrow = out.endArrow = ARROWS[cap];
  const join = JOINS[node.strokeJoin ?? ""];
  if (join && join !== "miter") out.strokeJoin = join;
  return out;
}

// ---------------------------------------------------------------------------
// Efectos

/**
 * Sombras (exterior e interior), desenfoque de capa y de fondo. El desenfoque de Figma se pasa como
 * `radius / 2` (Figma exporta `blur(r/2)`, **a verificar**; aislado aquí). Lista invertida como las
 * pinturas; como mucho `MAX_SHADOWS`. Efectos ocultos: sombra con `visible: false`; desenfoque oculto, fuera.
 */
export function figEffects(effects: unknown, warn: PaintContext["warn"]): { shadows: Shadow[]; blur?: number; backdropBlur?: number } {
  const list = arr(effects) ?? [];
  const out: { shadows: Shadow[]; blur?: number; backdropBlur?: number } = { shadows: [] };
  let capped = false;
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    const type = str(field(e, "type"), 64);
    const visible = bool(field(e, "visible")) !== false;
    const radius = clamp(num(field(e, "radius")) ?? 0, 0, MAX_BLUR * 2);
    if (type === "DROP_SHADOW" || type === "INNER_SHADOW") {
      const color = figColor(field(e, "color"));
      if (!color) continue;
      if (out.shadows.length >= MAX_SHADOWS) {
        capped = true;
        continue;
      }
      const offset = readVector(field(e, "offset")) ?? { x: 0, y: 0 };
      const s: Shadow = { x: round(clamp(offset.x, -10_000, 10_000)), y: round(clamp(offset.y, -10_000, 10_000)), blur: round(clamp(radius, 0, MAX_BLUR)), color };
      const spread = num(field(e, "spread"));
      if (spread) s.spread = round(clamp(spread, -10_000, 10_000));
      if (type === "INNER_SHADOW") s.inset = true;
      if (!visible) s.visible = false;
      out.shadows.push(s);
    } else if (type === "FOREGROUND_BLUR" || type === "LAYER_BLUR" || type === "BACKGROUND_BLUR") {
      if (!visible || radius <= 0) continue;
      const v = round(clamp(radius / 2, 0, MAX_BLUR));
      const key = type === "BACKGROUND_BLUR" ? "backdropBlur" : "blur";
      out[key] = Math.max(out[key] ?? 0, v);
    } else {
      warn("unsupportedPaint");
    }
  }
  if (capped) warn("fillsCapped");
  return out;
}

// ---------------------------------------------------------------------------
// Todo junto

export type FigPaintProps = { fill?: Fill; stroke?: Stroke | Stroke[]; shadow?: Shadow | Shadow[] } & Pick<NodeProps, "blur" | "backdropBlur" | "blendMode">;

/**
 * Rellenos, bordes, efectos y fusión del nodo en la forma compacta del documento. Las claves vacías no
 * salen (sin `fill: null`): el nodo es nuevo. `ctx.w/h` deben ser la caja del nodo.
 */
export function figPaintProps(node: FigNodeProps, ctx: PaintContext): FigPaintProps {
  const out: FigPaintProps = {};
  const fill = compactFill(figFills(node.fillPaints, ctx));
  if (fill !== null) out.fill = fill;
  const stroke = compactStrokes(figStrokes(node, ctx));
  if (stroke !== null) out.stroke = stroke;
  const fx = figEffects(node.effects, ctx.warn);
  const shadow = compactShadows(fx.shadows);
  if (shadow !== null) out.shadow = shadow;
  if (fx.blur) out.blur = fx.blur;
  if (fx.backdropBlur) out.backdropBlur = fx.backdropBlur;
  const blend = figBlend(node.blendMode, ctx.warn);
  if (blend) out.blendMode = blend;
  return out;
}
