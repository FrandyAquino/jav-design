/**
 * Tamaños, auto layout y posición de Pen → Jav (spec 064 · constructor 3). Puro.
 *
 * Contrato: funciones que leen el nodo crudo y devuelven props de Jav; no escriben en el nodo de salida.
 * Reglas de Pen que importan:
 * - Un frame sin `layout` es `horizontal` (Jav: sin layout = libre), con `fit_content` en los dos ejes; `align`
 *   y `justify` empiezan en `start`, igual que en Jav.
 * - `x`/`y` se ignoran en hijos de un layout flex salvo `layoutPosition: "absolute"`.
 * - `fit_content` exige layout en el nodo y no cuenta hijos ocultos, absolutos ni `fill_container` (si ninguno
 *   cuenta, el respaldo `fit_content(N)`); `fill_container` exige layout en el padre (fuera de flujo o absoluto,
 *   el respaldo `fill_container(N)`).
 */
import type { NodeInput } from "../model/schema.ts";
import { overflowPatch } from "../model/overflow.ts";
import type { Align, Justify, Size } from "../model/types.ts";
import { isObj, num, penBool, penEnabled, penNum, penStr, type PenCtx, type PenObj } from "./penShared.ts";
import type { PenLayoutMode, PenSizingSpec } from "./penTypes.ts";
import { PEN_CONVERT_LIMITS } from "./penLimits.ts";

/** Layout del padre visto por un hijo: `null` = raíz o grupo (se coloca con x/y). */
export type PenParentLayout = PenLayoutMode | null;

/** Tope de tamaños y espaciados (dato hostil: nada de cajas de 1e9 px). */
const MAX_SIZE = 100_000;
/** Hijos que se miran para calcular `fit_content` (el orquestador ya acota el total de capas). */
const MAX_FIT_CHILDREN = PEN_CONVERT_LIMITS.maxNodes;

export const isFlow = (parent: PenParentLayout): boolean => parent === "horizontal" || parent === "vertical";

const isAbsolute = (raw: PenObj, ctx: PenCtx): boolean => penStr(raw.layoutPosition, ctx) === "absolute";

/** `"fill_container(540)"`, `"fit_content"`, `120`… → tamaño interpretado (sin resolver contra padre ni hijos). */
export function parsePenSizing(v: unknown, ctx: PenCtx): PenSizingSpec | undefined {
  const n = penNum(v, ctx);
  if (n !== undefined) return { kind: "fixed", value: Math.min(MAX_SIZE, Math.max(0, n)) };
  const s = penStr(v, ctx)?.trim();
  if (!s || s.length > 64) return undefined;
  const open = s.indexOf("(");
  const kind = open < 0 ? s : s.slice(0, open).trim();
  if (kind !== "fill_container" && kind !== "fit_content") return undefined;
  const close = s.indexOf(")", open);
  const inner = open < 0 || close < 0 ? "" : s.slice(open + 1, close).trim();
  const fallback = inner ? num(Number(inner)) : undefined;
  return fallback === undefined ? { kind } : { kind, fallback: Math.min(MAX_SIZE, Math.max(0, fallback)) };
}

/**
 * Tamaño de Pen → `Size` de Jav según el nodo esté en el flujo de un auto layout (`inFlow`: padre horizontal o
 * vertical y el nodo no es absoluto). `fill_container` fuera de flujo da su respaldo o nada (el tipo pone su
 * valor por defecto); `fit_content` da `hug` (en frames lo afina `penFrameLayout`, que ve a los hijos).
 */
export function penSize(v: unknown, inFlow: boolean, ctx: PenCtx): Size | undefined {
  const spec = parsePenSizing(v, ctx);
  if (!spec) return undefined;
  if (spec.kind === "fixed") return spec.value;
  if (spec.kind === "fill_container") return inFlow ? "fill" : spec.fallback;
  return "hug";
}

/** Ancho y alto del nodo (aún sin defaults por tipo). Lo usan el orquestador y `penText`/`penGeometry`. */
export function penBoxSize(raw: PenObj, parent: PenParentLayout, ctx: PenCtx): { w?: Size; h?: Size } {
  // Un absoluto dentro de un layout no llena: usa el respaldo, como fuera de flujo.
  const inFlow = isFlow(parent) && !isAbsolute(raw, ctx);
  return { w: penSize(raw.width, inFlow, ctx), h: penSize(raw.height, inFlow, ctx) };
}

/** `x`/`y`/`absolute`: solo libres (raíz, grupo, frame `none`) o absolutos en flujo llevan posición. */
export function penPlacement(raw: PenObj, parent: PenParentLayout, ctx: PenCtx): Pick<NodeInput, "x" | "y" | "absolute"> {
  const out: Pick<NodeInput, "x" | "y" | "absolute"> = {};
  const inFlow = isFlow(parent);
  if (inFlow && isAbsolute(raw, ctx)) out.absolute = true;
  if (!inFlow || out.absolute) {
    out.x = penNum(raw.x, ctx) ?? 0;
    out.y = penNum(raw.y, ctx) ?? 0;
  }
  return out;
}

const ALIGN: Record<string, Align> = { start: "start", center: "center", end: "end" };
const JUSTIFY: Record<string, Justify> = { start: "start", center: "center", end: "end", space_between: "between", space_around: "around" };

const side = (v: unknown, ctx: PenCtx): number => Math.min(MAX_SIZE, Math.max(0, penNum(v, ctx) ?? 0));

/** `padding` de Pen (todos · [vertical, horizontal] · [arriba, derecha, abajo, izquierda]); negativos = 0. */
export function penPadding(v: unknown, ctx: PenCtx): NodeInput["padding"] | undefined {
  if (!Array.isArray(v)) return penNum(v, ctx) === undefined ? undefined : side(v, ctx);
  if (v.length === 2) return [side(v[0], ctx), side(v[1], ctx)];
  if (v.length === 4) return [side(v[0], ctx), side(v[1], ctx), side(v[2], ctx), side(v[3], ctx)];
  return undefined;
}

/** Padding como [arriba, derecha, abajo, izquierda]. */
function sides(p: NodeInput["padding"] | undefined): [number, number, number, number] {
  if (p === undefined) return [0, 0, 0, 0];
  const n = (x: unknown) => (typeof x === "number" ? x : 0);
  if (!Array.isArray(p)) return [n(p), n(p), n(p), n(p)];
  return p.length === 2 ? [n(p[0]), n(p[1]), n(p[0]), n(p[1])] : [n(p[0]), n(p[1]), n(p[2]), n(p[3])];
}

type Axis = "width" | "height";

/** Un vector de Jav necesita una caja numérica incluso cuando en Pen llena el eje cruzado. */
export function vectorExtent(parent: NodeInput | undefined, axis: Axis): number | undefined {
  const outer = parent?.[axis];
  if (!parent || typeof outer !== "number" || parent.layout !== (axis === "width" ? "vertical" : "horizontal")) return;
  const [top, right, bottom, left] = sides(parent.padding);
  return Math.max(0, outer - (axis === "width" ? left + right : top + bottom));
}

/**
 * Tamaño de un hijo en `axis` como lo ve el `fit_content` de su padre: `"fill"` (no cuenta), un número, o
 * `null` (cuenta pero depende de su contenido: solo el navegador lo sabe). Un texto sin `textGrowth` ignora
 * width/height; con `fixed-width` ignora el alto.
 */
function childSize(c: PenObj, axis: Axis, ctx: PenCtx): "fill" | number | null {
  if (penStr(c.type, ctx) === "text") {
    const growth = penStr(c.textGrowth, ctx);
    if (growth !== "fixed-width" && growth !== "fixed-width-height") return null;
    if (axis === "height" && growth !== "fixed-width-height") return null;
  }
  const spec = parsePenSizing(c[axis], ctx);
  if (spec?.kind === "fill_container") return "fill";
  if (spec?.kind === "fixed") return spec.value;
  // Iconos sin tamaño: 24 en Jav (el orquestador lo fija igual).
  const t = penStr(c.type, ctx);
  return spec === undefined && (t === "icon" || t === "icon_font") ? 24 : null;
}

/**
 * `fit_content` de un frame en `axis`. En flujo: `hug`, salvo que ningún hijo cuente (respaldo o el padding) o
 * que algún hijo sea `fill` (en CSS el contenido de un hijo que llena sí cuenta): entonces, si los que cuentan
 * tienen tamaño numérico, se calcula la suma (eje principal, con `gap`) o el máximo (eje cruzado). En un frame
 * `none` (fit sin layout): el respaldo o la caja que envuelve a los hijos visibles con x/y y tamaño numéricos.
 */
function fitSize(raw: PenObj, layout: PenLayoutMode, axis: Axis, fallback: number | undefined, pad: [number, number, number, number], gap: number, ctx: PenCtx, measure = false): Size {
  const kids = Array.isArray(raw.children) ? raw.children.slice(0, MAX_FIT_CHILDREN).filter(isObj).filter((c) => penEnabled(c, ctx)) : [];
  const padSum = axis === "width" ? pad[1] + pad[3] : pad[0] + pad[2];
  if (layout === "none") {
    if (fallback !== undefined) return fallback;
    let extent = 0;
    for (const c of kids) {
      const s = childSize(c, axis, ctx), pos = penNum(axis === "width" ? c.x : c.y, ctx) ?? 0;
      if (typeof s === "number") extent = Math.max(extent, pos + s);
    }
    return Math.min(MAX_SIZE, Math.round(extent * 100) / 100);
  }
  const counted = kids.filter((c) => !isAbsolute(c, ctx)).map((c) => childSize(c, axis, ctx));
  const sizes = counted.filter((s) => s !== "fill");
  if (sizes.length === 0) return fallback ?? padSum;
  if (sizes.some((s) => s === null) || (!measure && sizes.length === counted.length)) return "hug";
  const nums = sizes as number[];
  const main = (layout === "horizontal") === (axis === "width");
  // El `gap` separa a todos los hijos del flujo, también a los que llenan (que se quedan sin sitio, como en Pen).
  const content = main ? nums.reduce((a, b) => a + b, 0) + gap * (counted.length - 1) : Math.max(...nums);
  return Math.min(MAX_SIZE, Math.round((content + padSum) * 100) / 100);
}

export type PenFrameLayoutProps = Pick<NodeInput, "layout" | "width" | "height" | "gap" | "align" | "justify" | "padding" | "clip">;

/**
 * Layout de un `frame` (también `variants`): dirección (explícita: el defecto de Pen es `horizontal`), tamaño
 * con `fit_content` resuelto según sus hijos, gap, alineaciones, padding y recorte. `w`/`h` vienen de `penBoxSize`.
 */
export function penFrameLayout(raw: PenObj, w: Size | undefined, h: Size | undefined, ctx: PenCtx): PenFrameLayoutProps {
  const mode = penStr(raw.layout, ctx);
  const layout: PenLayoutMode = mode === "none" ? "none" : mode === "vertical" ? "vertical" : "horizontal";
  const out: PenFrameLayoutProps = { layout };
  const pad = penPadding(raw.padding, ctx);
  if (pad !== undefined && (Array.isArray(pad) ? pad.some((p) => p !== 0) : pad !== 0)) out.padding = pad;
  let gap = 0;
  if (layout !== "none") {
    gap = Math.min(MAX_SIZE, penNum(raw.gap, ctx) ?? 0);
    if (gap) out.gap = gap;
    const a = ALIGN[penStr(raw.alignItems, ctx) ?? ""], j = JUSTIFY[penStr(raw.justifyContent, ctx) ?? ""];
    if (a && a !== "start") out.align = a;
    if (j && j !== "start") out.justify = j;
  }
  // `fit_content` (o sin tamaño, que es su defecto) y `fill_container` sin flujo ni respaldo se resuelven aquí.
  const size = (axis: Axis, given: Size | undefined): Size => {
    const spec = parsePenSizing(raw[axis], ctx);
    if (given !== undefined && given !== "hug") return given;
    const fallback = spec?.kind === "fit_content" ? spec.fallback : undefined;
    return fitSize(raw, layout, axis, fallback, sides(out.padding), gap, ctx);
  };
  out.width = size("width", w);
  out.height = size("height", h);
  // `clip` del JSON de Pen (no es un nodo de Jav); se escribe en la forma canónica de Jav.
  if (penBool(raw["clip"], ctx) === true) {
    const { clip } = overflowPatch("hidden");
    if (clip) Object.assign(out, { clip });
  }
  return out;
}

/**
 * Medida en px de un frame que abraza (`hug`) cuando sus hijos tienen tamaño numérico: la misma suma que haría el
 * navegador. Solo sirve para colocar su giro (Pen gira desde la esquina, Jav desde el centro); el frame sigue
 * siendo `hug`. `undefined` en un eje si depende de un texto o de otro contenido.
 */
export function penHugMeasure(raw: PenObj, out: Pick<NodeInput, "layout" | "padding" | "gap">, ctx: PenCtx): { w?: number; h?: number } {
  const layout: PenLayoutMode = out.layout ?? "none";
  const gap = typeof out.gap === "number" ? out.gap : 0;
  const m = (axis: Axis) => {
    const v = fitSize(raw, layout, axis, undefined, sides(out.padding), gap, ctx, true);
    return typeof v === "number" ? v : undefined;
  };
  return { w: m("width"), h: m("height") };
}

/** Layout que ven los hijos de un nodo ya convertido (grupo → `null`, frame sin layout → `none`). */
export function childLayoutOf(out: Pick<NodeInput, "type" | "layout">): PenParentLayout {
  return out.type === "group" ? null : (out.layout ?? "none");
}
