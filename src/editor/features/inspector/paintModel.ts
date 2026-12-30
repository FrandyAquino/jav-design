// Lógica pura de la sección «Relleno» y del editor de pintura (spec 012 · A, B, F). Lee con paints.ts y
// devuelve siempre el `fill` compacto (D9) listo para un `update`.
import { MAX_CANVAS_IMAGE_BYTES } from "../../../core/agents/chat.ts";
import { compactFill, isCssGradient, MAX_FILLS, MAX_IMAGE_FILLS, paintsOf, stopsOf } from "../../../core/model/paints.ts";
import { MAX_SHADER_COLORS, MIN_SHADER_COLORS, SHADER_DEFAULTS } from "../../../core/model/shaders.ts";
import { sniffImage } from "../../../core/model/imageInfo.ts";
import { isSafeSrc } from "../../../core/model/safe.ts";
import { resolveValue } from "../../../core/render/resolve.ts";
import {
  BLEND_MODES,
  type BlendMode,
  type Fill,
  type GradientPaint,
  type ImageFit,
  type JavDocument,
  type Paint,
  type Shader,
  type Texture,
  type TexturePaint,
  type ThemeModes,
} from "../../../core/model/types.ts";
import { parseCssGradient } from "./gradientModel.ts";

export type PaintType = Paint["type"];
/** Lo que muestra una fila: `css` es una sólida cuyo valor (o su variable) es un degradado escrito como CSS. */
export type FillRowKind = PaintType | "css";

/** Color de un relleno nuevo o de una imagen convertida a otro tipo. */
export const DEFAULT_PAINT_COLOR = "#D9D9D9";
/** Peso máximo de una imagen de relleno (como los adjuntos). */
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

export const PAINT_TYPE_LABELS: Readonly<Record<PaintType, string>> = {
  solid: "Sólido",
  linear: "Lineal",
  radial: "Radial",
  angular: "Angular",
  texture: "Textura",
  shader: "Sombreador",
  image: "Imagen",
};

export const TEXTURE_LABELS: Readonly<Record<Texture, string>> = {
  grain: "Grano",
  dots: "Puntos",
  grid: "Rejilla",
  lines: "Líneas",
  checker: "Damero",
  rays: "Rayos",
  rings: "Anillos",
};

export const SHADER_LABELS: Readonly<Record<Shader, string>> = {
  mesh: "Malla de color",
  aurora: "Aurora",
  smoke: "Humo",
  marble: "Mármol",
  liquid: "Metal líquido",
  silk: "Seda",
  waves: "Ondas",
  contour: "Curvas de nivel",
  caustics: "Agua",
  ink: "Tinta",
  halftone: "Semitono",
  holo: "Holograma",
};

/** Cambia de trama: conserva color y capa, y vuelve a las medidas de fábrica (px y grados no son comparables). */
export function withTexture(paint: TexturePaint, texture: Texture): TexturePaint {
  const color = texture === "grain" && !/^#[0-9a-f]{6}$/i.test(paint.color ?? "") ? undefined : paint.color;
  return { ...baseOf(paint), type: "texture", texture, ...(color !== undefined && { color }) };
}

export const FIT_OPTIONS: readonly { value: ImageFit; label: string; tip: string }[] = [
  { value: "cover", label: "Rellenar", tip: "Cubre toda la capa; recorta lo que sobra" },
  { value: "contain", label: "Ajustar", tip: "Se ve entera; puede dejar huecos" },
  { value: "stretch", label: "Estirar", tip: "Ocupa toda la capa deformándose" },
];

/** Nombres de los modos de fusión (F), en el orden de `BLEND_MODES`. */
export const BLEND_LABELS: Readonly<Record<BlendMode, string>> = {
  normal: "Normal",
  multiply: "Multiplicar",
  screen: "Trama",
  overlay: "Superponer",
  darken: "Oscurecer",
  lighten: "Aclarar",
  "color-dodge": "Sobreexponer color",
  "color-burn": "Subexponer color",
  "hard-light": "Luz fuerte",
  "soft-light": "Luz suave",
  difference: "Diferencia",
  exclusion: "Exclusión",
  hue: "Tono",
  saturation: "Saturación",
  color: "Color",
  luminosity: "Luminosidad",
};
export const BLEND_OPTIONS: readonly { value: BlendMode; label: string }[] = BLEND_MODES.map((m) => ({ value: m, label: BLEND_LABELS[m] }));

const GRADIENT_NAMES: Readonly<Record<GradientPaint["type"], string>> = { linear: "lineal", radial: "radial", angular: "angular" };

export interface FillRow {
  index: number;
  paint: Paint;
  kind: FillRowKind;
  /** Texto de la columna de valor: `#FFFFFF`, `$jav.surface`, «Lineal», «Imagen · Rellenar», «Degradado CSS». */
  label: string;
  ariaLabel: string;
  /** Tip del valor (el CSS de un degradado escrito a mano). */
  tip?: string;
  hidden: boolean;
  /** Opacidad en % (0–100). */
  opacity: number;
  /** Degradado escrito como CSS con opacidad: la opacidad no se aplica (B). */
  opacityIgnored: boolean;
}

const pct = (o: number | undefined) => Math.round(Math.min(1, Math.max(0, o ?? 1)) * 100);
const upperHex = (c: string) => (/^#[0-9a-f]{3,8}$/i.test(c) ? c.toUpperCase() : c);

/** ¿Una sólida es en realidad un degradado CSS (directo o a través de su variable, en los modos del nodo)? */
function solidIsCss(doc: JavDocument, color: string, modes?: ThemeModes) {
  if (isCssGradient(color)) return true;
  if (!color.startsWith("$")) return false;
  const v = resolveValue(doc, color, modes);
  return typeof v === "string" && isCssGradient(v);
}

/** Filas de la sección «Relleno», la de arriba primero. */
export function fillRows(node: { fill?: Fill }, doc: JavDocument, modes?: ThemeModes): FillRow[] {
  return paintsOf(node.fill).map((paint, index) => {
    const n = index + 1;
    const base = { index, paint, hidden: paint.visible === false, opacity: pct(paint.opacity), opacityIgnored: false };
    if (paint.type === "solid") {
      if (solidIsCss(doc, paint.color, modes)) {
        const literal = isCssGradient(paint.color);
        return {
          ...base,
          kind: "css",
          label: literal ? "Degradado CSS" : paint.color,
          ariaLabel: `Editar relleno ${n}: degradado CSS`,
          tip: literal ? paint.color : undefined,
          opacityIgnored: paint.opacity !== undefined && paint.opacity < 1,
        };
      }
      const label = upperHex(paint.color);
      return { ...base, kind: "solid", label, ariaLabel: `Editar relleno ${n}: ${label}` };
    }
    if (paint.type === "image") {
      const fit = FIT_OPTIONS.find((f) => f.value === (paint.fit ?? "cover"))?.label ?? "Rellenar";
      return { ...base, kind: "image", label: `Imagen · ${fit}`, ariaLabel: `Editar relleno ${n}: imagen` };
    }
    if (paint.type === "texture") {
      const name = TEXTURE_LABELS[paint.texture];
      return { ...base, kind: "texture", label: `Textura · ${name}`, ariaLabel: `Editar relleno ${n}: textura ${name.toLowerCase()}` };
    }
    if (paint.type === "shader") {
      const name = SHADER_LABELS[paint.shader];
      return { ...base, kind: "shader", label: name, ariaLabel: `Editar relleno ${n}: sombreador ${name.toLowerCase()}` };
    }
    return { ...base, kind: paint.type, label: PAINT_TYPE_LABELS[paint.type], ariaLabel: `Editar relleno ${n}: degradado ${GRADIENT_NAMES[paint.type]}` };
  });
}

/** Motivo por el que no se puede añadir otro relleno (tip del botón deshabilitado). */
export function addPaintBlocker(fill: Fill | undefined): string | null {
  return paintsOf(fill).length >= MAX_FILLS ? `Máximo ${MAX_FILLS} rellenos` : null;
}

/** Añade arriba una sólida: `$jav.surface` si es el primer relleno y existe esa variable; si no, #D9D9D9. */
export function addPaint(fill: Fill | undefined, doc: JavDocument): Fill | null {
  const paints = paintsOf(fill);
  if (paints.length >= MAX_FILLS) return compactFill(paints);
  const color = paints.length === 0 && doc.variables["jav.surface"]?.type === "color" ? "$jav.surface" : DEFAULT_PAINT_COLOR;
  return compactFill([{ type: "solid", color }, ...paints]);
}

/** Quita una capa; quitar la última deja `null` (sin relleno). */
export function removePaint(fill: Fill | undefined, index: number): Fill | null {
  return compactFill(paintsOf(fill).filter((_, i) => i !== index));
}

/** Índice al que iría la capa `index` movida `delta` puestos, o `null` si se sale de la lista. */
export function moveTarget(count: number, index: number, delta: number): number | null {
  const to = index + delta;
  return index >= 0 && index < count && to >= 0 && to < count && to !== index ? to : null;
}

/** Mueve una capa (⌥↑ = −1, ⌥↓ = +1, o arrastrando). Fuera de rango, el `fill` no cambia. */
export function movePaint(fill: Fill | undefined, index: number, delta: number): Fill | null {
  const paints = paintsOf(fill);
  const to = moveTarget(paints.length, index, delta);
  if (to === null) return compactFill(paints);
  const [moved] = paints.splice(index, 1);
  paints.splice(to, 0, moved);
  return compactFill(paints);
}

/** Texto de la región `aria-live` tras mover: «Relleno movido a la posición 2 de 3». */
export const moveAnnouncement = (to: number, count: number) => `Relleno movido a la posición ${to + 1} de ${count}`;

export function replacePaint(fill: Fill | undefined, index: number, paint: Paint): Fill | null {
  const paints = paintsOf(fill);
  if (index < 0 || index >= paints.length) return compactFill(paints);
  paints[index] = paint;
  return compactFill(paints);
}

const patchPaint = (fill: Fill | undefined, index: number, fn: (p: Paint) => Paint) => {
  const p = paintsOf(fill)[index];
  return p ? replacePaint(fill, index, fn(p)) : compactFill(paintsOf(fill));
};

/** Ojo: oculta o vuelve a mostrar (visible: false ↔ sin clave). */
export function togglePaint(fill: Fill | undefined, index: number): Fill | null {
  return patchPaint(fill, index, (p) => {
    const { visible, ...rest } = p;
    return (visible === false ? rest : { ...rest, visible: false }) as Paint;
  });
}

/** Opacidad en % (se ajusta a 0–100; 100 quita la clave). */
export function setPaintOpacity(fill: Fill | undefined, index: number, percent: number): Fill | null {
  if (!Number.isFinite(percent)) return compactFill(paintsOf(fill));
  const o = Math.round(Math.min(100, Math.max(0, percent))) / 100;
  return patchPaint(fill, index, (p) => ({ ...p, opacity: o }) as Paint);
}

/** Modo de fusión de una capa («Normal» quita la clave al compactar). */
export function setPaintBlend(fill: Fill | undefined, index: number, mode: BlendMode): Fill | null {
  return patchPaint(fill, index, (p) => ({ ...p, blendMode: mode }) as Paint);
}

/** Opacidad, fusión y ojo de una capa: se conservan al cambiar de tipo. */
function baseOf(p: Paint): Pick<Paint, "opacity" | "blendMode" | "visible"> {
  const out: Pick<Paint, "opacity" | "blendMode" | "visible"> = {};
  if (p.opacity !== undefined) out.opacity = p.opacity;
  if (p.blendMode !== undefined) out.blendMode = p.blendMode;
  if (p.visible !== undefined) out.visible = p.visible;
  return out;
}

/**
 * Convierte una capa a otro tipo (B). Sólida → degradado: `[color, transparent]` (un degradado CSS se intenta
 * leer con sus paradas); degradado → sólida: el color de la primera parada; degradado ↔ degradado: conserva
 * paradas, ángulo y centro; imagen → otro: #D9D9D9. → imagen devuelve `null`: no se envía nada hasta elegir una.
 */
export function convertPaint(paint: Paint, type: PaintType): Paint | null {
  if (paint.type === type) return paint;
  if (type === "image") return null;
  const base = baseOf(paint);
  if (paint.type === "image") return convertPaint({ type: "solid", color: DEFAULT_PAINT_COLOR, ...base }, type);
  // Una trama solo tiene un color: pasa por la sólida en los dos sentidos.
  if (paint.type === "texture") return convertPaint({ type: "solid", color: paint.color ?? "#000000", ...base }, type);
  // Sombreador ↔ degradado conserva la paleta; a los demás tipos llega su primer color.
  if (paint.type === "shader") {
    const colors = paint.colors ?? SHADER_DEFAULTS[paint.shader];
    if (type === "solid" || type === "texture") return convertPaint({ type: "solid", color: colors[0]!, ...base }, type);
    return convertPaint({ type: "linear", stops: colors.map((color, i) => ({ color, position: i / (colors.length - 1) })), ...base }, type);
  }
  if (type === "shader") {
    const colors = (paint.type === "solid" ? [] : stopsOf(paint).map((s) => s.color)).filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, MAX_SHADER_COLORS);
    return { type, shader: "mesh", ...(colors.length >= MIN_SHADER_COLORS && { colors }), ...base };
  }
  if (type === "texture") {
    const color = paint.type === "solid" ? paint.color : (stopsOf(paint)[0]?.color ?? "#000000");
    return { type, texture: "dots", color: isCssGradient(color) || color === "transparent" ? "#000000" : color, ...base };
  }
  if (type === "solid") {
    const first = paint.type === "solid" ? paint.color : (stopsOf(paint)[0]?.color ?? DEFAULT_PAINT_COLOR);
    return { type: "solid", color: first, ...base };
  }
  if (paint.type === "solid") {
    const parsed = isCssGradient(paint.color) ? parseCssGradient(paint.color) : null;
    if (parsed) return { ...convertPaint(parsed, type), ...base } as GradientPaint;
    const color = isCssGradient(paint.color) ? DEFAULT_PAINT_COLOR : paint.color;
    return { type, stops: [{ color, position: 0 }, { color: "transparent", position: 1 }], ...base };
  }
  const out: GradientPaint = { type, stops: stopsOf(paint), ...base };
  if (paint.tile) out.tile = paint.tile;
  if (paint.colorSpace) out.colorSpace = paint.colorSpace;
  if (paint.angle !== undefined && type !== "radial") out.angle = paint.angle;
  if (paint.center && type !== "linear") out.center = paint.center;
  if (paint.size && type === "radial") out.size = paint.size;
  return out;
}

export const IMAGE_ERRORS = {
  notImage: "El archivo no es una imagen (PNG, JPEG, GIF, WebP o AVIF).",
  tooBig: `La imagen pesa más de ${MAX_CANVAS_IMAGE_BYTES / (1024 * 1024)} MB.`,
  badUrl: "Dirección no válida: usa https://… o elige un archivo.",
  full: `Esta capa ya tiene ${MAX_IMAGE_FILLS} imágenes.`,
} as const;

/** AVIF: caja `ftyp` con marca `avif`/`avis` (sniffImage no lo cubre). */
function isAvif(b: Uint8Array) {
  const s = (i: number, n: number) => String.fromCharCode(...b.slice(i, i + n));
  return b.length >= 12 && s(4, 4) === "ftyp" && /^avi[fs]$/.test(s(8, 4));
}

/** Tipo MIME de unos bytes de imagen (magic bytes), o `null` si no es una de las admitidas. */
export function imageMime(bytes: Uint8Array): string | null {
  if (isAvif(bytes)) return "image/avif";
  const info = sniffImage(bytes);
  return info ? `image/${info.type}` : null;
}

/** Entrada de una imagen: archivo (sus bytes) o dirección escrita en el campo. */
export type ImageInput = { bytes: Uint8Array } | { url: string };

/**
 * Error de una imagen de relleno con el copy de B, o `null` si vale. `otherImages`: imágenes que ya tiene la
 * capa sin contar la que se está editando.
 */
export function imageError(input: ImageInput, otherImages: number): string | null {
  if (otherImages >= MAX_IMAGE_FILLS) return IMAGE_ERRORS.full;
  if ("url" in input) {
    const url = input.url.trim();
    return /^https?:\/\//i.test(url) && isSafeSrc(url) ? null : IMAGE_ERRORS.badUrl;
  }
  if (!imageMime(input.bytes)) return IMAGE_ERRORS.notImage;
  if (input.bytes.length > MAX_IMAGE_BYTES) return IMAGE_ERRORS.tooBig;
  return null;
}

/** Imágenes de una lista de capas, sin contar la de `except`. */
export const imageCount = (fill: Fill | undefined, except = -1) => paintsOf(fill).filter((p, i) => p.type === "image" && i !== except).length;
