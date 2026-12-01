/**
 * Rellenos, trazo y efectos de Pen → pintura de Jav (spec 064 · constructor 1). Puro.
 *
 * Contrato: las funciones exportadas leen el nodo crudo de Pen (`PenObj`) con `penShared` y devuelven props
 * de Jav; nunca escriben en el nodo de salida (el orquestador `penConvert` hace `Object.assign`).
 * - Orden: Pen pinta en orden de documento (el ÚLTIMO arriba); en Jav el índice 0 es la capa de ARRIBA.
 * - Se escribe con `compactFill`/`compactStrokes`/`compactShadows` y los topes `MAX_*` de `core/model/paints.ts`.
 * - Las imágenes solo salen de `ctx.images` (carpeta elegida por la persona); sin ella, marcador gris y aviso.
 * - Los degradados de Pen viven en la caja normalizada (0–1): para el lineal hace falta el tamaño de la caja. El
 *   orquestador pasa la caja ya resuelta (incluido un `fit_content` calculable); si un lado sigue dependiendo del
 *   layout se supone igual al otro y un giro no recto se avisa como aproximado.
 */
import { compactFill, compactStrokes, MAX_FILLS, MAX_IMAGE_FILLS, MAX_STOPS } from "../model/paints.ts";
import { isSafeSrc } from "../model/safe.ts";
import type { NodeInput } from "../model/schema.ts";
import type { BlendMode, Fill, GradientStop, ImageFit, ImagePaint, Paint, Stroke } from "../model/types.ts";
import { penCornerRadius, penCropTransform, penImageCrop } from "./penGeometry.ts";
import { penEffects, penStrokes } from "./penStroke.ts";
import { clamp, isObj, penColor, penEnabled, penNum, penStr, str, type PenCtx, type PenObj } from "./penShared.ts";

/** Marcador de imagen que falta (contenido del documento, no token del editor). */
export const PEN_IMAGE_PLACEHOLDER = "#D9D9D9";

export const PEN_PAINT_WARN = {
  images: "Las imágenes de Pen no vienen en el portapapeles: quedan como marcadores grises.",
  imageMissing: "Algunas imágenes de Pen no estaban en la carpeta elegida: quedan como marcadores grises.",
  imageBudget: "Las imágenes de Pen no caben en el documento: algunas quedan como marcadores grises.",
  tooManyFills: `Capas con más rellenos de los que admite Jav (${MAX_FILLS}, ${MAX_IMAGE_FILLS} imágenes): se quitaron los de abajo.`,
  blend: "Modos de fusión de Pen sin equivalente en Jav (linearBurn, linearDodge): se usó el más parecido.",
  radialRotation: "Un degradado radial de Pen girado se aproximó (Jav no gira los degradados radiales).",
  mesh: "Los degradados de malla de Pen se aproximaron con un color plano.",
  shader: "Los shaders de Pen (rellenos y efectos) no se traducen y se omitieron.",
  strokePaint: "Trazos de Pen con degradado o imagen: se usó un color plano.",
  dash: "El patrón de trazo discontinuo de Pen se aproximó al de Jav.",
  dashSides: "Jav no admite trazo discontinuo con un grosor distinto por lado: quedó continuo.",
  vectorAlign: "Jav centra siempre el trazo de los trazados y polígonos: la alineación interior/exterior de Pen se perdió.",
  shadowBlend: "Jav no tiene modo de fusión por sombra: esas sombras de Pen se pintan en modo normal.",
  gradientBox: "Degradado girado en una capa de tamaño automático: su ángulo se aproximó.",
} as const;

/** Props que escribe `penPaintProps`. Un `rectangle` cuya capa de arriba es una imagen recortada pasa a `image`. */
export type PenPaintProps = Pick<NodeInput, "fill" | "stroke" | "shadow" | "blur" | "backdropBlur"> &
  Partial<Pick<NodeInput, "type" | "src" | "crop" | "fit" | "radius">>;

/** Caja en px; `exact: false` si algún lado se supuso (depende del layout). */
type Box = { w: number; h: number; exact?: boolean };

// Nombres de Pen (camelCase) → BLEND_MODES de Jav; linearBurn/linearDodge (suma) no existen: el más parecido.
const BLENDS: Readonly<Record<string, BlendMode>> = {
  darken: "darken", multiply: "multiply", linearBurn: "multiply", colorBurn: "color-burn", light: "lighten",
  screen: "screen", linearDodge: "screen", colorDodge: "color-dodge", overlay: "overlay", softLight: "soft-light",
  hardLight: "hard-light", difference: "difference", exclusion: "exclusion", hue: "hue", saturation: "saturation",
  color: "color", luminosity: "luminosity",
};

function penBlend(v: unknown, ctx: PenCtx): BlendMode | undefined {
  const b = penStr(v, ctx);
  if (!b || !Object.hasOwn(BLENDS, b)) return undefined;
  if (b === "linearBurn" || b === "linearDodge") ctx.warn(PEN_PAINT_WARN.blend);
  return BLENDS[b];
}

/** `opacity` y `blendMode` de una capa en la forma de Jav (sin claves neutras). */
function paintBase(p: PenObj, ctx: PenCtx): { opacity?: number; blendMode?: BlendMode } {
  const out: { opacity?: number; blendMode?: BlendMode } = {};
  const o = penNum(p.opacity, ctx);
  if (o !== undefined && o < 1) out.opacity = Math.max(0, o);
  const b = penBlend(p.blendMode, ctx);
  if (b && b !== "normal") out.blendMode = b;
  return out;
}

// ── Color (solo para recortar paradas y aproximar mallas; Pen da hex) ──
type Rgba = [number, number, number, number];
function parseHex(c: string): Rgba | null {
  const m = /^#([0-9a-f]{3,8})$/i.exec(c);
  if (!m) return null;
  let h = m[1]!;
  if (h.length === 3 || h.length === 4) h = [...h].map((x) => x + x).join("");
  if (h.length !== 6 && h.length !== 8) return null;
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
  return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1];
}
const hex2 = (v: number) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0");
const toHex = ([r, g, b, a]: Rgba) => `#${hex2(r)}${hex2(g)}${hex2(b)}${a < 1 ? hex2(a * 255) : ""}`.toUpperCase();

/** Mezcla con alfa premultiplicado (como interpola CSS los degradados); si algún color no es hex, el más cercano. */
function mix(a: string, b: string, t: number): string {
  const x = parseHex(a), y = parseHex(b);
  if (!x || !y) return t < 0.5 ? a : b;
  const alpha = x[3] + (y[3] - x[3]) * t;
  if (alpha <= 0) return toHex([0, 0, 0, 0]);
  const ch = (i: number) => (x[i]! * x[3] + (y[i]! * y[3] - x[i]! * x[3]) * t) / alpha;
  return toHex([ch(0), ch(1), ch(2), alpha]);
}

/** Color de unas paradas ordenadas en `t` (con relleno de los extremos, como Pen y CSS). */
function colorAt(stops: readonly GradientStop[], t: number): string {
  if (t <= stops[0]!.position) return stops[0]!.color;
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1]!, b = stops[i]!;
    if (t <= b.position) return b.position - a.position < 1e-9 ? b.color : mix(a.color, b.color, (t - a.position) / (b.position - a.position));
  }
  return stops[stops.length - 1]!.color;
}

const r4 = (v: number) => Math.round(v * 10000) / 10000 || 0;

/** Paradas en cualquier posición → paradas en [0, 1] que pintan lo mismo (Jav exige 0–1). */
function clipStops(stops: GradientStop[]): GradientStop[] {
  const inside = stops.filter((s) => s.position >= 0 && s.position <= 1);
  if (inside.length === stops.length) return stops.map((s) => ({ color: s.color, position: r4(s.position) }));
  // Solo hace falta una parada en el borde por donde se cortó (antes y después de las paradas, CSS rellena igual que Pen).
  const out = inside.map((s) => ({ color: s.color, position: r4(s.position) }));
  if (stops[0]!.position < 0 && (!out.length || out[0]!.position > 0)) out.unshift({ color: colorAt(stops, 0), position: 0 });
  if (stops[stops.length - 1]!.position > 1 && (!out.length || out[out.length - 1]!.position < 1)) out.push({ color: colorAt(stops, 1), position: 1 });
  if (out.length === 1) out.push({ ...out[0]!, position: out[0]!.position < 1 ? 1 : 0 });
  out.sort((a, b) => a.position - b.position);
  return out.slice(0, MAX_STOPS);
}

function readStops(p: PenObj, ctx: PenCtx): GradientStop[] {
  return (Array.isArray(p.colors) ? p.colors.slice(0, MAX_STOPS) : [])
    .filter(isObj)
    .map((s, i) => ({ s: { color: penColor(s.color, ctx), position: penNum(s.position, ctx) ?? 0 }, i }))
    .filter((x): x is { s: GradientStop; i: number } => !!x.s.color)
    .sort((a, b) => a.s.position - b.s.position || a.i - b.i)
    .map((x) => x.s);
}

/**
 * Lineal de Pen → CSS. Pen: en la caja normalizada, `rotation` antihoraria (0° arriba, 90° izquierda) da la
 * dirección d del primer color al último, centrada en `center` y de longitud `size.height`. El valor en un punto
 * es lineal en px, con gradiente g = (dx / w, dy / h) / L; su dirección da el ángulo CSS y su módulo, junto con
 * la línea de CSS para la caja (|w·sen α| + |h·cos α|, centrada), da dónde cae cada parada.
 */
function linearCss(stops: GradientStop[], rot: number, center: [number, number], len: number, box: Box): { angle: number; stops: GradientStop[] } {
  const t = (rot * Math.PI) / 180;
  const dx = -Math.sin(t), dy = -Math.cos(t);
  const L = Math.max(1e-3, len);
  const gx = dx / (box.w * L), gy = dy / (box.h * L);
  const g = Math.hypot(gx, gy);
  const ux = gx / g, uy = gy / g;
  const deg = (((Math.atan2(ux, -uy) * 180) / Math.PI) % 360 + 360) % 360;
  const angle = (Math.round(deg * 100) / 100) % 360;
  const cssLen = Math.abs(box.w * ux) + Math.abs(box.h * uy);
  const atCenter = ((0.5 - center[0]) * dx + (0.5 - center[1]) * dy) / L + 0.5;
  const mapped = stops.map((s) => ({ color: s.color, position: (s.position - atCenter) / (g * cssLen) + 0.5 }));
  return { angle, stops: clipStops(mapped) };
}

function gradient(p: PenObj, ctx: PenCtx, box: Box): Paint | undefined {
  const raw = readStops(p, ctx);
  if (raw.length === 0) return undefined;
  // Una sola parada pinta un color plano.
  if (raw.length === 1) return { type: "solid", color: raw[0]!.color, ...paintBase(p, ctx) };
  const kind = str(p.gradientType) ?? "linear";
  const c = isObj(p.center) ? p.center : {};
  const center: [number, number] = [penNum(c.x, ctx) ?? 0.5, penNum(c.y, ctx) ?? 0.5];
  const s = isObj(p.size) ? p.size : {};
  const size: [number, number] = [penNum(s.width, ctx) ?? 1, penNum(s.height, ctx) ?? 1];
  const rot = penNum(p.rotation, ctx) ?? 0;
  const base = paintBase(p, ctx);
  const jc: [number, number] = [r4(clamp(center[0], 0, 1)), r4(clamp(center[1], 0, 1))];
  const withCenter = jc[0] === 0.5 && jc[1] === 0.5 ? {} : { center: jc };
  if (kind === "radial") {
    // Pen da diámetros normalizados; Jav, radios. Girar la elipse 90° cambia los ejes; otro giro solo se aproxima.
    const q = (((rot % 180) + 180) % 180);
    const swap = q > 45 && q < 135;
    if (q % 90 !== 0 && Math.abs(size[0] - size[1]) > 1e-3) ctx.warn(PEN_PAINT_WARN.radialRotation);
    const [sw, sh] = swap ? [size[1], size[0]] : size;
    const radii: [number, number] = [r4(clamp(sw / 2, 0.001, 4)), r4(clamp(sh / 2, 0.001, 4))];
    const withSize = radii[0] === 0.5 && radii[1] === 0.5 ? {} : { size: radii };
    return { type: "radial", stops: clipStops(raw), ...withCenter, ...withSize, ...base };
  }
  // Angular: Pen gira en sentido antihorario el inicio del primer color; CSS `from` es horario.
  if (kind === "angular") return { type: "angular", stops: clipStops(raw), angle: r4((360 - (rot % 360)) % 360), ...withCenter, ...base };
  if (box.exact === false && rot % 90 !== 0) ctx.warn(PEN_PAINT_WARN.gradientBox);
  const lin = linearCss(raw, rot, center, size[1], box);
  return { type: "linear", angle: lin.angle, stops: lin.stops, ...base };
}

/** Capa de imagen: de la carpeta elegida (gastando el presupuesto) o el marcador con aviso. */
function image(p: PenObj, ctx: PenCtx): ImagePaint | string {
  const url = str(p.url) ?? "";
  const found = url && ctx.images ? ctx.images.get(url) : null;
  if (!ctx.images || !found || typeof found.src !== "string" || !isSafeSrc(found.src)) {
    ctx.warn(ctx.images ? PEN_PAINT_WARN.imageMissing : PEN_PAINT_WARN.images);
    return PEN_IMAGE_PLACEHOLDER;
  }
  if (found.src.length > ctx.images.budget.chars) {
    ctx.warn(PEN_PAINT_WARN.imageBudget);
    return PEN_IMAGE_PLACEHOLDER;
  }
  ctx.images.budget.chars -= found.src.length;
  const mode = str(p.mode);
  const fit: ImageFit | undefined = mode === "contain" || mode === "stretch" ? mode : undefined;
  return { type: "image", src: found.src, ...(fit ? { fit } : {}), ...paintBase(p, ctx) };
}

/** Malla: Jav no la tiene; el promedio de sus colores es lo más parecido en una sola capa. */
function mesh(p: PenObj, ctx: PenCtx): Paint | undefined {
  ctx.warn(PEN_PAINT_WARN.mesh);
  const cs = (Array.isArray(p.colors) ? p.colors.slice(0, 256) : []).map((c) => penColor(c, ctx)).filter((c): c is string => !!c);
  if (!cs.length) return undefined;
  const rgba = cs.map(parseHex).filter((c): c is Rgba => !!c);
  const color = rgba.length ? toHex(rgba.reduce((a, c) => a.map((v, i) => v + c[i]! / rgba.length) as Rgba, [0, 0, 0, 0])) : cs[0]!;
  return { type: "solid", color, ...paintBase(p, ctx) };
}

/**
 * Caja en px del nodo: la resuelta por el orquestador o, si no, la numérica del JSON. Un lado que depende del
 * layout (fit/fill) se supone igual al otro (cuadrada si faltan los dos) y la caja queda como no exacta.
 */
function boxOf(raw: PenObj, ctx: PenCtx, resolved: { w?: unknown; h?: unknown } = {}): Box {
  const pos = (v: unknown) => {
    const n = typeof v === "number" ? v : penNum(v, ctx);
    return n !== undefined && Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const w = pos(resolved.w) ?? pos(raw.width), h = pos(resolved.h) ?? pos(raw.height);
  return { w: w ?? h ?? 1, h: h ?? w ?? 1, exact: w !== undefined && h !== undefined };
}

/** Una capa de relleno de Pen → pintura de Jav (o `undefined` si está apagada o no se entiende). `box`: caja en px. */
export function penPaint(p: unknown, ctx: PenCtx, box: Box = { w: 1, h: 1 }): string | Paint | undefined {
  if (typeof p === "string") return penColor(p, ctx);
  if (!isObj(p) || !penEnabled(p, ctx)) return undefined;
  if (p.type === "color") {
    const c = penColor(p.color, ctx);
    const blend = penBlend(p.blendMode, ctx);
    return c && blend && blend !== "normal" ? { type: "solid", color: c, blendMode: blend } : c;
  }
  if (p.type === "gradient") return gradient(p, ctx, box);
  if (p.type === "image") return image(p, ctx);
  if (p.type === "mesh_gradient") return mesh(p, ctx);
  if (p.type === "shader") ctx.warn(PEN_PAINT_WARN.shader);
  return undefined;
}

const asPaint = (p: string | Paint): Paint => (typeof p === "string" ? { type: "solid", color: p } : p);

/** Capas (crudas y traducidas), la de ARRIBA primero, dentro de los topes de Jav. */
function layers(v: unknown, ctx: PenCtx, box: Box): { raw: unknown; paint: Paint }[] {
  const list = (Array.isArray(v) ? v.slice(0, 64) : v === undefined ? [] : [v]).reverse();
  const out: { raw: unknown; paint: Paint }[] = [];
  let images = 0;
  for (const raw of list) {
    const p = penPaint(raw, ctx, box);
    if (!p) continue;
    const paint = asPaint(p);
    if (out.length >= MAX_FILLS || (paint.type === "image" && images >= MAX_IMAGE_FILLS)) {
      ctx.warn(PEN_PAINT_WARN.tooManyFills);
      continue;
    }
    if (paint.type === "image") images++;
    out.push({ raw, paint });
  }
  return out;
}

/** `fill` (uno o lista) de Pen → `Fill` de Jav con la capa de ARRIBA primero, o `undefined` si no queda ninguna. */
export function penFill(v: unknown, ctx: PenCtx, box: Box = { w: 1, h: 1 }): Fill | undefined {
  return compactFill(layers(v, ctx, box).map((l) => l.paint)) ?? undefined;
}

/** Color plano que mejor representa una capa (sin tocar imágenes ni gastar su presupuesto). */
function flatColor(p: unknown, ctx: PenCtx): { color: string; approx: boolean } | undefined {
  if (typeof p === "string") {
    const c = penColor(p, ctx);
    return c ? { color: c, approx: false } : undefined;
  }
  if (!isObj(p) || !penEnabled(p, ctx)) return undefined;
  if (p.type === "color") {
    const c = penColor(p.color, ctx);
    return c ? { color: c, approx: false } : undefined;
  }
  if (p.type === "gradient") {
    const s = readStops(p, ctx);
    return s.length ? { color: colorAt(s, 0.5), approx: true } : undefined;
  }
  return undefined;
}

/** Colores planos de las capas de un relleno, la de ARRIBA primero (texto, iconos y trazos de Jav). */
export function flatColors(v: unknown, ctx: PenCtx): { color: string; approx: boolean }[] {
  const list = (Array.isArray(v) ? v.slice(0, 64) : v === undefined ? [] : [v]).reverse();
  return list.map((p) => flatColor(p, ctx)).filter((c): c is { color: string; approx: boolean } => !!c);
}

/** Color sólido de la capa de ARRIBA de un relleno (texto e iconos de Jav solo admiten un color). */
export function penSolid(v: unknown, ctx: PenCtx): string | undefined {
  return flatColors(v, ctx)[0]?.color;
}

/**
 * Un `rectangle` cuya capa de ARRIBA es una imagen recortada (sin opacidad ni fusión) pasa a nodo `image` de Jav,
 * el único con `crop`. Se decide solo con el JSON de Pen, haya o no imagen: así el pegado sin carpeta y el que
 * llega después con las imágenes tienen el mismo tipo (sin imagen, el marcador queda como relleno de arriba).
 */
function imageNode(raw: PenObj, ls: { raw: unknown; paint: Paint }[], box: Box, ctx: PenCtx): Partial<PenPaintProps> | null {
  const top = ls[0];
  if (raw.type !== "rectangle" || !top || !isObj(top.raw) || top.raw.type !== "image") return null;
  const t = penCropTransform(top.raw.transform, ctx);
  const o = penNum(top.raw.opacity, ctx);
  const blend = penStr(top.raw.blendMode, ctx);
  if (!t || (o !== undefined && o < 1) || (blend && blend !== "normal")) return null;
  const out: Partial<PenPaintProps> = { type: "image" };
  const r = penCornerRadius(raw, ctx);
  if (r !== undefined) out.radius = r;
  if (top.paint.type !== "image") return out;
  ls.shift();
  out.src = top.paint.src;
  const found = ctx.images?.get(str(top.raw.url) ?? "");
  const numeric = box.exact ? box : null;
  const crop = found ? penImageCrop(t, str(top.raw.mode), found, numeric, ctx) : null;
  if (crop) out.crop = crop;
  else if (top.paint.fit) out.fit = top.paint.fit;
  return out;
}

/**
 * Relleno, trazo y efectos del nodo. No se llama para `group` (Pen: un grupo solo tiene efectos). `size`: ancho y
 * alto ya resueltos por el orquestador (números, o `hug`/`fill` si dependen del layout).
 */
export function penPaintProps(raw: PenObj, ctx: PenCtx, size: { w?: unknown; h?: unknown } = {}): PenPaintProps {
  const box = boxOf(raw, ctx, size);
  const ls = layers(raw.fill, ctx, box);
  const out: PenPaintProps = { ...imageNode(raw, ls, box, ctx) };
  const f = compactFill(ls.map((l) => l.paint));
  if (f) out.fill = f as string;
  const s = penStrokes(raw, ctx);
  if (s) out.stroke = compactStrokes(s) as Stroke;
  return Object.assign(out, penEffects(raw, ctx));
}
