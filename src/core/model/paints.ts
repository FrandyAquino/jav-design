/**
 * Normalizadores y compactadores de `fill`, `stroke` y `shadow`. Las tres props aceptan la forma de siempre
 * (un color, un objeto) o una lista (la primera, ARRIBA): nadie fuera de aquí debería inspeccionar la forma cruda.
 */
import { effectiveIndexes, SHADER_DEFAULTS } from "./shaders.ts";
import type { Fill, GradientPaint, GradientStop, NodeProps, Paint, PaintProps, Shader, Shadow, SolidPaint, Stroke, Texture } from "./types.ts";

export const MAX_FILLS = 8;
export const MAX_IMAGE_FILLS = 4;
export const MAX_STOPS = 16;
export const MAX_STROKES = 4;
export const MAX_SHADOWS = 8;
export const MAX_BLUR = 250;

/** Paso y grosor de cada trama si no se indican (px; en `rays`, grados). */
export const TEXTURE_DEFAULTS: Readonly<Record<Texture, { size: number; weight: number }>> = {
  grain: { size: 1, weight: 1 },
  dots: { size: 16, weight: 3 },
  grid: { size: 32, weight: 1 },
  lines: { size: 12, weight: 2 },
  checker: { size: 24, weight: 24 },
  rays: { size: 20, weight: 10 },
  rings: { size: 24, weight: 2 },
};

/** Paso máximo: por encima de 40 el grano son manchas y el render ya no lo distingue. */
export const maxTextureSize = (texture: Texture): number => (texture === "grain" ? 40 : 400);

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Capas de relleno, la de arriba primero. Un string es una sólida (puede ser un degradado CSS o `$variable`). */
export function paintsOf(fill: Fill | undefined): Paint[] {
  if (fill === undefined || fill === null) return [];
  const items: unknown[] = Array.isArray(fill) ? fill : [fill];
  const out: Paint[] = [];
  for (const item of items) {
    if (typeof item === "string") out.push({ type: "solid", color: item });
    else if (isObject(item) && typeof item.type === "string") out.push(item as unknown as Paint);
  }
  return out;
}

/** Paradas con posición, ordenadas (estable). Las de tipo string se reparten a partes iguales por su índice. */
export function stopsOf(p: GradientPaint): GradientStop[] {
  const stops = Array.isArray(p.stops) ? p.stops : [];
  const last = Math.max(1, stops.length - 1);
  return stops
    .map((s, i) => (typeof s === "string" ? { color: s, position: i / last } : { color: s.color, position: s.position }))
    .map((s, i) => ({ s, i }))
    .sort((a, b) => a.s.position - b.s.position || a.i - b.i)
    .map(({ s }) => s);
}

export function strokesOf(stroke: PaintProps["stroke"] | null): Stroke[] {
  if (!stroke) return [];
  return (Array.isArray(stroke) ? stroke : [stroke]).filter(isObject) as Stroke[];
}

export function shadowsOf(shadow: PaintProps["shadow"] | null): Shadow[] {
  if (!shadow) return [];
  return (Array.isArray(shadow) ? shadow : [shadow]).filter(isObject) as Shadow[];
}

export const isCssGradient = (color: string) => /gradient\(/i.test(color);

const samePair = (v: unknown, x: number, y: number) => Array.isArray(v) && v[0] === x && v[1] === y;

/** Copia sin las claves en su valor neutro (D9). */
function cleanPaint(p: Paint): Paint {
  const out: Record<string, unknown> = { ...p };
  if (out.opacity === 1) delete out.opacity;
  if (out.blendMode === "normal") delete out.blendMode;
  if (out.visible === true) delete out.visible;
  if (p.type === "image" && out.fit === "cover") delete out.fit;
  if (p.type === "linear" && out.angle === 180) delete out.angle;
  if (p.type === "angular" && out.angle === 0) delete out.angle;
  if (samePair(out.center, 0.5, 0.5)) delete out.center;
  if (samePair(out.size, 0.5, 0.5)) delete out.size;
  return out as unknown as Paint;
}

/** Sólida sin opacidad, fusión ni ocultar: se puede escribir como su color. */
const plainSolid = (p: Paint): p is SolidPaint =>
  p.type === "solid" && Object.keys(p).every((k) => k === "type" || k === "color");

/** Forma más compacta de unas capas: `[]` → null; una sólida limpia → su color; si no, lista (sólidas limpias como string). */
export function compactFill(paints: Paint[]): Fill | null {
  if (paints.length === 0) return null;
  const clean = paints.map(cleanPaint);
  if (clean.length === 1 && plainSolid(clean[0])) return clean[0].color;
  return clean.map((p) => (plainSolid(p) ? p.color : p));
}

function cleanStroke(s: Stroke): Stroke {
  const out = { ...s };
  if (out.align === "inside") delete out.align;
  if (out.style === "solid") delete out.style;
  if (out.visible === true) delete out.visible;
  return out;
}

function cleanShadow(s: Shadow): Shadow {
  const out = { ...s };
  if (out.inset === false) delete out.inset;
  if (out.visible === true) delete out.visible;
  return out;
}

export function compactStrokes(strokes: Stroke[]): Stroke | Stroke[] | null {
  if (strokes.length === 0) return null;
  const clean = strokes.map(cleanStroke);
  return clean.length === 1 ? clean[0] : clean;
}

export function compactShadows(shadows: Shadow[]): Shadow | Shadow[] | null {
  if (shadows.length === 0) return null;
  const clean = shadows.map(cleanShadow);
  return clean.length === 1 ? clean[0] : clean;
}

export interface ColorUse {
  prop: "fill" | "stroke" | "shadow" | "color";
  /** Ruta dentro del valor de la prop (`[]` = la prop entera es el color). */
  path: (string | number)[];
  value: string;
  /** Solo admite un literal (paleta de un sombreador): no se puede cambiar por una variable. */
  literal?: true;
}

/** Cada color usado (fill, paradas, bordes, sombras, color) con su ruta, para pageStyles y búsquedas. */
export function colorUses(node: Pick<NodeProps, "color"> & PaintProps): ColorUse[] {
  const uses: ColorUse[] = [];
  const add = (prop: ColorUse["prop"], path: (string | number)[], value: unknown) => {
    if (typeof value === "string") uses.push({ prop, path, value });
  };
  const paint = (p: unknown, base: (string | number)[]) => {
    if (typeof p === "string") return add("fill", base, p);
    if (!isObject(p)) return;
    if (p.type === "solid" || p.type === "texture") add("fill", [...base, "color"], p.color);
    else if (p.type === "shader") {
      // La paleta que se pinta: la de fábrica si no hay otra y, en los de dos tintas, solo los dos colores que salen.
      const shader = p.shader as Shader;
      const palette: readonly unknown[] = Array.isArray(p.colors) && p.colors.length ? p.colors : (SHADER_DEFAULTS[shader] ?? []);
      for (const i of effectiveIndexes(shader, palette.length)) {
        const c = palette[i];
        if (typeof c === "string") uses.push({ prop: "fill", path: [...base, "colors", i], value: c, literal: true });
      }
    } else if (Array.isArray(p.stops)) {
      p.stops.forEach((s: unknown, i: number) =>
        typeof s === "string" ? add("fill", [...base, "stops", i], s) : isObject(s) && add("fill", [...base, "stops", i, "color"], s.color),
      );
    }
  };
  if (Array.isArray(node.fill)) node.fill.forEach((p, i) => paint(p, [i]));
  else paint(node.fill, []);
  const listed = (prop: "stroke" | "shadow", value: unknown) => {
    if (Array.isArray(value)) value.forEach((v, i) => isObject(v) && add(prop, [i, "color"], v.color));
    else if (isObject(value)) add(prop, ["color"], value.color);
  };
  listed("stroke", node.stroke);
  listed("shadow", node.shadow);
  add("color", [], node.color);
  return uses;
}

/**
 * Copia profunda de `value` con cada color igual a `from` cambiado por `to`. Solo toca posiciones de color
 * (el valor entero, elementos de una lista de capas o de paradas, y claves `color`): `type`, `blendMode`,
 * `sides` o `src` nunca cambian aunque coincidan con el texto (`"color"` es a la vez un nombre CSS válido).
 */
export function replaceColor<T>(value: T, from: string, to: string): T {
  const walk = (v: unknown, colorSlot: boolean): unknown => {
    if (typeof v === "string") return colorSlot && v === from ? to : v;
    if (Array.isArray(v)) return v.map((x) => walk(x, colorSlot));
    if (isObject(v)) {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = walk(x, k === "color" || (k === "stops" && Array.isArray(x)));
      return out;
    }
    return v;
  };
  return walk(value, true) as T;
}
