/**
 * Trazo y efectos de Pen → bordes, sombras y desenfoques de Jav (spec 064). Puro; separado de `penPaints.ts`
 * (rellenos), que lo usa desde `penPaintProps`.
 *
 * Las magnitudes van acotadas: un portapapeles hostil con un trazo o un desenfoque de 1e9 px congelaría el
 * render del canvas aunque Jav lo diera por válido.
 */
import { compactShadows, MAX_BLUR, MAX_SHADOWS, MAX_STROKES } from "../model/paints.ts";
import type { NodeInput } from "../model/schema.ts";
import type { Shadow, Stroke, StrokeSide } from "../model/types.ts";
import { flatColors, PEN_PAINT_WARN } from "./penPaints.ts";
import { clamp, isObj, num, penColor, penEnabled, penNum, penStr, str, type PenCtx, type PenObj } from "./penShared.ts";

/** Topes de trazo y sombras (px). */
export const PEN_STROKE_LIMITS = { maxWidth: 1000, maxShadowBlur: 1000, maxShadowOffset: 10_000 } as const;

const SIDES: StrokeSide[] = ["top", "right", "bottom", "left"];
const VECTORS = new Set(["path", "polygon"]);

/** `strokeDash` → estilo de Jav (discontinuo 3w 2w o punteado 0 2w); avisa si el patrón no es ese. */
function dashStyle(raw: PenObj, width: number, ctx: PenCtx): "dashed" | "dotted" | undefined {
  const d = (Array.isArray(raw.strokeDash) ? raw.strokeDash.slice(0, 32) : []).map(num).filter((n): n is number => n !== undefined && n >= 0);
  if (!d.some((n) => n > 0)) return undefined;
  const dash = d[0]!, gap = d[1] ?? dash;
  const dotted = dash <= 0.01 || (raw.strokeLinecap === "round" && dash <= width);
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.5, b * 0.15);
  const exact = d.length <= 2 && (dotted ? near(gap + (dash > 0.01 ? dash : 0), 2 * width) : near(dash, 3 * width) && near(gap, 2 * width));
  if (!exact) ctx.warn(PEN_PAINT_WARN.dash);
  return dotted ? "dotted" : "dashed";
}

/**
 * Trazo de Pen → bordes de Jav. Pen tiene UN trazo con varios rellenos: cada relleno es un borde de Jav con el
 * mismo grosor (el de arriba primero). Grosor por lado: un borde por grosor distinto (lados omitidos = 0).
 * Alineación: `inner` → inside, `outer` → outside, `center` o ausente → center (lo que hace Pen con los
 * trazados importados de SVG, que no la escriben; los frames importados de HTML sí escriben `inner`).
 */
export function penStrokes(raw: PenObj, ctx: PenCtx): Stroke[] | undefined {
  const colors = flatColors(raw.stroke, ctx);
  if (!colors.length) return undefined;
  if (colors.some((c) => c.approx) || (Array.isArray(raw.stroke) ? raw.stroke : [raw.stroke]).some((p) => isObj(p) && p.type === "image")) {
    ctx.warn(PEN_PAINT_WARN.strokePaint);
  }
  const al = raw.strokeAlignment;
  const align = al === "inner" ? undefined : al === "outer" ? "outside" : "center";
  if (VECTORS.has(str(raw.type) ?? "") && (al === "inner" || al === "outer")) ctx.warn(PEN_PAINT_WARN.vectorAlign);
  const w = raw.strokeWidth;
  const groups: { width: number; sides?: StrokeSide[] }[] = [];
  if (isObj(w)) {
    const byWidth = new Map<number, StrokeSide[]>();
    for (const side of SIDES) {
      const v = penNum(w[side], ctx);
      if (v && v > 0) {
        const width = Math.min(PEN_STROKE_LIMITS.maxWidth, v);
        byWidth.set(width, [...(byWidth.get(width) ?? []), side]);
      }
    }
    for (const [width, sides] of byWidth) groups.push(sides.length === 4 ? { width } : { width, sides });
  } else {
    const width = Math.min(PEN_STROKE_LIMITS.maxWidth, penNum(w, ctx) ?? 1);
    if (width > 0) groups.push({ width });
  }
  if (!groups.length) return undefined;
  let style: "dashed" | "dotted" | undefined;
  if (Array.isArray(raw.strokeDash)) {
    if (groups.length === 1 && !groups[0]!.sides) style = dashStyle(raw, groups[0]!.width, ctx);
    else if (raw.strokeDash.some((n) => typeof n === "number" && n > 0)) ctx.warn(PEN_PAINT_WARN.dashSides);
  }
  // Jav admite un solo borde discontinuo: con varios rellenos, el de arriba.
  const used = style ? colors.slice(0, 1) : colors;
  const out: Stroke[] = [];
  for (const { color } of used) {
    for (const g of groups) {
      out.push({ color, width: g.width, ...(g.sides ? { sides: g.sides } : {}), ...(align ? { align } : {}), ...(style ? { style } : {}) });
    }
  }
  return out.slice(0, MAX_STROKES);
}

/** Efectos de Pen (en orden; el último, arriba) → sombras, desenfoque de capa y de fondo de Jav. */
export function penEffects(raw: PenObj, ctx: PenCtx): Pick<NodeInput, "shadow" | "blur" | "backdropBlur"> {
  const list = Array.isArray(raw.effect) ? raw.effect.slice(0, 64) : raw.effect ? [raw.effect] : [];
  const shadows: Shadow[] = [];
  const out: Pick<NodeInput, "shadow" | "blur" | "backdropBlur"> = {};
  for (const e of list) {
    if (!isObj(e) || !penEnabled(e, ctx)) continue;
    if (e.type === "shadow") {
      const c = penColor(e.color, ctx);
      if (!c) continue;
      const blend = penStr(e.blendMode, ctx);
      if (blend && blend !== "normal") ctx.warn(PEN_PAINT_WARN.shadowBlend);
      const off = isObj(e.offset) ? e.offset : {};
      const o = (v: unknown) => clamp(penNum(v, ctx) ?? 0, -PEN_STROKE_LIMITS.maxShadowOffset, PEN_STROKE_LIMITS.maxShadowOffset);
      const blur = clamp(penNum(e.blur, ctx) ?? 0, 0, PEN_STROKE_LIMITS.maxShadowBlur);
      shadows.unshift({ x: o(off.x), y: o(off.y), blur, color: c, ...(e.shadowType === "inner" ? { inset: true } : {}) });
    } else if (e.type === "blur" || e.type === "background_blur") {
      const r = penNum(e.radius, ctx) ?? 0;
      const key = e.type === "blur" ? "blur" : "backdropBlur";
      if (r > 0) out[key] = Math.min(MAX_BLUR, Math.max(r, typeof out[key] === "number" ? out[key] : 0));
    } else if (e.type === "shader") ctx.warn(PEN_PAINT_WARN.shader);
  }
  const sh = compactShadows(shadows.slice(0, MAX_SHADOWS));
  if (sh) out.shadow = sh as Shadow;
  return out;
}
