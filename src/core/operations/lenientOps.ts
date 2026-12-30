/**
 * Lotes escritos por un modelo: corrige los deslices de siempre («space-between», "24px", `background`…) y descarta
 * una propiedad suelta que no valida, con aviso, en vez de tirar un lote de 60 capas. Repetir el lote cuesta al modelo
 * medio minuto con el lienzo vacío; el valor corregido o ausente se ve y se arregla en un segundo.
 *
 * No relaja nada: lo corregido vuelve a pasar por `applyOps`, que sigue validando y siendo todo o nada. Nunca toca la
 * identidad ni la estructura (`id`, `type` desconocido, `children`, `ref`, `parent`…): eso sigue siendo un error.
 */
import { JavOpError, type Op } from "./ops.ts";

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);

const TYPES: Record<string, string> = {
  div: "frame", section: "frame", container: "frame", box: "frame", stack: "frame", button: "frame", card: "frame", header: "frame", footer: "frame",
  rectangle: "rect", circle: "ellipse", oval: "ellipse", label: "text", heading: "text", paragraph: "text", span: "text", img: "image",
};
const LAYOUTS: Record<string, string> = { row: "horizontal", hstack: "horizontal", column: "vertical", col: "vertical", vstack: "vertical", stack: "vertical", flex: "horizontal", absolute: "none", free: "none" };
const JUSTIFY: Record<string, string> = {
  "space-between": "between", "space-around": "around", "space-evenly": "around", evenly: "around",
  "flex-start": "start", "flex-end": "end", left: "start", right: "end", top: "start", bottom: "end", middle: "center",
};
const ALIGN: Record<string, string> = { "flex-start": "start", "flex-end": "end", left: "start", right: "end", top: "start", bottom: "end", middle: "center", fill: "stretch" };
const WEIGHTS: Record<string, number> = { thin: 100, extralight: 200, light: 300, regular: 400, normal: 400, medium: 500, semibold: 600, bold: 700, extrabold: 800, black: 900 };
const NUMERIC = new Set(["x", "y", "width", "height", "minWidth", "maxWidth", "minHeight", "maxHeight", "gap", "padding", "radius", "opacity", "rotation", "fontSize", "fontWeight", "lineHeight", "letterSpacing"]);
const RENAMES: Record<string, string> = {
  background: "fill", backgroundColor: "fill", borderRadius: "radius", cornerRadius: "radius", justifyContent: "justify", alignItems: "align",
  boxShadow: "shadow", border: "stroke", d: "paths", content: "text", flexDirection: "layout", direction: "layout",
};

const mapped = (table: Record<string, string>, value: unknown) => (typeof value === "string" && Object.hasOwn(table, value.toLowerCase()) ? table[value.toLowerCase()] : value);

function numeric(key: string, value: unknown, fontSize: unknown): unknown {
  if (typeof value !== "string") return value;
  const text = value.trim();
  if (key === "width" || key === "height") {
    if (/^(100%|stretch|1fr)$/.test(text)) return "fill";
    if (/^(auto|fit-content|max-content)$/.test(text)) return "hug";
  }
  if (key === "fontWeight" && Object.hasOwn(WEIGHTS, text.toLowerCase())) return WEIGHTS[text.toLowerCase()];
  const m = /^(-?\d*\.?\d+)(px|em|deg)?$/.exec(text);
  if (!m) return value;
  const n = Number(m[1]);
  if (m[2] === "em") return key === "letterSpacing" && typeof fontSize === "number" ? Math.round(n * fontSize * 100) / 100 : value;
  return n;
}

function box(value: unknown): unknown {
  if (!isRec(value)) return value;
  const side = (...keys: string[]) => { for (const k of keys) if (typeof value[k] === "number") return value[k]; return 0; };
  return [side("top", "vertical", "y"), side("right", "horizontal", "x"), side("bottom", "vertical", "y"), side("left", "horizontal", "x")];
}

/** Lo que hace falta del documento para entender un valor: variables numéricas y tamaño de texto de una capa. */
export interface LenientContext {
  number(name: string): number | undefined;
  fontSize(id: string): unknown;
}

/**
 * Interlineado y tracking. En Jav el interlineado es un múltiplo del tamaño y el tracking va en px; los modelos copian
 * a menudo la forma de una guía («18/28», «−0.02»). Un interlineado de 28 pintaría líneas de 500 px y rompe la página.
 */
function leading(out: Rec, size: unknown, ctx?: LenientContext) {
  const read = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.startsWith("$") ? ctx?.number(v.slice(1)) : undefined);
  const px = read(size) ?? 16;
  const line = read(out.lineHeight);
  if (line !== undefined && line >= 6) out.lineHeight = Math.round((line / px) * 1000) / 1000;
  if (typeof out.letterSpacing === "number" && out.letterSpacing !== 0 && Math.abs(out.letterSpacing) < 0.1) out.letterSpacing = Math.round(out.letterSpacing * px * 100) / 100;
}

/** Copia con alias y formas de CSS llevadas a las de Jav; lo que ya es válido queda igual. */
function props(input: Rec, isNode: boolean, ctx?: LenientContext, baseSize?: unknown): Rec {
  const out: Rec = {};
  for (const [key, value] of Object.entries(input)) {
    const to = Object.hasOwn(RENAMES, key) ? RENAMES[key]! : key;
    if (to !== key && (Object.hasOwn(input, to) || Object.hasOwn(out, to))) continue;
    out[to] = value;
  }
  if (isNode && typeof out.type === "string") out.type = mapped(TYPES, out.type);
  if ("layout" in out) out.layout = mapped(LAYOUTS, out.layout);
  if ("justify" in out) out.justify = mapped(JUSTIFY, out.justify);
  if ("align" in out) out.align = mapped(ALIGN, out.align);
  if ("padding" in out) out.padding = box(out.padding);
  for (const key of Object.keys(out)) if (NUMERIC.has(key)) out[key] = numeric(key, out[key], out.fontSize);
  if (typeof out.stroke === "string") out.stroke = { color: out.stroke, width: typeof out.strokeWidth === "number" ? out.strokeWidth : 1 };
  if ("strokeWidth" in out && isRec(out.stroke)) delete out.strokeWidth;
  if (out.type === "icon" && typeof out.size === "number") {
    out.width ??= out.size;
    out.height ??= out.size;
    delete out.size;
  }
  if ("lineHeight" in out || "letterSpacing" in out) leading(out, out.fontSize ?? baseSize, ctx);
  if (isNode && Array.isArray(out.children)) out.children = out.children.map((c) => (isRec(c) ? props(c, true, ctx) : c));
  return out;
}

export function normalizeOps(ops: readonly Op[], ctx?: LenientContext): Op[] {
  return ops.map((op) => {
    if (!isRec(op)) return op;
    const next: Rec = { ...op };
    if (isRec(next.node)) next.node = props(next.node, true, ctx);
    // `setInstance` lleva propiedades del componente, con los nombres que le puso su autor: no se tocan.
    if (isRec(next.props) && next.op !== "setInstance") next.props = props(next.props, false, ctx, typeof next.id === "string" ? ctx?.fontSize(next.id) : undefined);
    return next as unknown as Op;
  });
}

/** Propiedades sin las que la capa sería otra cosa: su error se devuelve al modelo. */
const STRUCTURAL = new Set(["type", "id", "as", "children", "ref", "paths", "table", "chart", "overrides", "slot", "slotOf", "variant", "variantSet", "componentProps", "bind", "propValues", "code", "text"]);
const MAX_DROPS = 24;
const ISSUE = /^op\[(\d+)\]: (node|props)((?:\.children\[\d+\])*)(?:\.([A-Za-z]+)[^:]*)?: (.*)$/s;

const omit = (value: Rec, keys: readonly string[]): Rec => Object.fromEntries(Object.entries(value).filter(([k]) => !keys.includes(k)));

/**
 * Copia del lote sin unas claves; null si la ruta no existe o es estructural. Con `inside`, las claves sobran dentro
 * de esa propiedad (`stroke.position`): se quitan ahí y la propiedad se conserva.
 */
function without(ops: readonly Op[], index: number, holder: string, path: string, keys: readonly string[], inside?: string): Op[] | null {
  if (!keys.length || keys.some((k) => STRUCTURAL.has(k)) || (inside && STRUCTURAL.has(inside))) return null;
  const steps = [...path.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
  const strip = (value: unknown, depth: number): unknown => {
    if (!isRec(value)) return null;
    if (depth === steps.length) {
      if (inside) {
        const held = value[inside];
        const layers = (Array.isArray(held) ? held : [held]).filter(isRec);
        if (!layers.some((layer) => keys.some((k) => Object.hasOwn(layer, k)))) return null;
        return { ...value, [inside]: Array.isArray(held) ? held.map((l) => (isRec(l) ? omit(l, keys) : l)) : omit(held as Rec, keys) };
      }
      return keys.some((k) => Object.hasOwn(value, k)) ? omit(value, keys) : null;
    }
    const children = value.children;
    if (!Array.isArray(children)) return null;
    const child = strip(children[steps[depth]!], depth + 1);
    return child === null ? null : { ...value, children: children.map((c, i) => (i === steps[depth] ? child : c)) };
  };
  const op = ops[index] as unknown as Rec | undefined;
  const next = op ? strip(op[holder], 0) : null;
  return next === null ? null : ops.map((o, i) => (i === index ? ({ ...op, [holder]: next } as unknown as Op) : o));
}

/**
 * Ejecuta `apply` con el lote normalizado y, si una propiedad no valida, la quita y vuelve a probar. Devuelve también
 * el lote que valió y qué se quitó. Un error que no es de una propiedad suelta se lanza tal cual.
 */
export function applyLenient<T>(ops: readonly Op[], apply: (ops: Op[]) => T, ctx?: LenientContext): { result: T; ops: Op[]; dropped: string[] } {
  let current = Array.isArray(ops) ? normalizeOps(ops, ctx) : (ops as Op[]);
  const dropped: string[] = [];
  for (;;) {
    try {
      return { result: apply(current), ops: current, dropped };
    } catch (err) {
      const m = err instanceof JavOpError && dropped.length < MAX_DROPS ? ISSUE.exec(err.message) : null;
      if (!m) throw err;
      const [, index, holder, path, key, detail] = m;
      // Claves desconocidas: «Unrecognized key: "marginTop"» (o «keys: "a", "b"») en el propio nodo.
      const unknown = /^Unrecognized keys?: /.test(detail!) ? [...detail!.split(";")[0]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!) : [];
      const keys = unknown.length ? unknown : key ? [key] : [];
      const next = without(current, Number(index), holder!, path!, keys, unknown.length ? key : undefined)
        ?? (key ? without(current, Number(index), holder!, path!, [key]) : null);
      if (!next) throw err;
      current = next;
      dropped.push(`se ignoró ${keys.map((k) => `"${k}"`).join(", ")} en op[${index}]${path ? ` ${path.slice(1)}` : ""}: ${detail!.split(";")[0]!.slice(0, 140)}`);
    }
  }
}
