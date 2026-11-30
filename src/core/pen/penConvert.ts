/**
 * Capas copiadas en Pen → un `NodeInput` de Jav listo para un `insert` (con avisos de lo que no se traduce).
 *
 * Pen y Jav comparten casi el mismo modelo (frames con auto layout, `fill_container`, rellenos por capas), así que
 * la traducción es campo a campo. Diferencias que importan:
 * - Un frame sin `layout` es horizontal en Pen; `layout: "none"` es libre.
 * - `fill_container(540)` = llenar, con 540 px si el padre no tiene auto layout.
 * - Las listas de rellenos van de abajo arriba (en Jav, la primera es la de ARRIBA).
 * - Las imágenes son rutas `file://` de la máquina: el editor no las lee y quedan como marcadores grises.
 * Todo es dato hostil: se lee con comprobaciones de tipo, con topes de profundidad y de nodos.
 */
import { FALLBACK_ICON } from "../render/icons.ts";
import { iconCatalogIfLoaded } from "../render/iconSets.ts";
import { figFont } from "../figma/figText.ts";
import { pathBounds, parsePathData } from "../model/path.ts";
import { isSafeColor } from "../model/safe.ts";
import { oneLine } from "../model/text.ts";
import type { NodeInput } from "../model/schema.ts";
import type { Align, Fill, IconSetId, Justify, Paint, Shadow, Size, Stroke, StrokeSide } from "../model/types.ts";

export const PEN_CONVERT_LIMITS = { maxDepth: 64, maxNodes: 2000 } as const;
export const PEN_CONVERT_ERRORS = { tooMany: `lo copiado tiene más de ${PEN_CONVERT_LIMITS.maxNodes} capas; copia menos` } as const;

const PLACEHOLDER = "#D9D9D9";
type Obj = Record<string, unknown>;
type Warn = (message: string) => void;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 100) / 100 : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** Color de Pen (`#RRGGBBAA`…) si Jav lo acepta. Las variables de Pen (`$x`) no viajan en el portapapeles. */
function color(v: unknown, warn: Warn): string | undefined {
  const c = str(v)?.trim();
  if (!c) return undefined;
  if (c.startsWith("$")) {
    warn("Las variables de Pen no viajan al pegar: esos colores se quitaron.");
    return undefined;
  }
  return isSafeColor(c) ? c : undefined;
}

function gradient(p: Obj, warn: Warn): Paint | undefined {
  const stops = (Array.isArray(p.colors) ? p.colors : [])
    .filter(isObj)
    .map((s) => ({ color: color(s.color, warn), position: Math.min(1, Math.max(0, num(s.position) ?? 0)) }))
    .filter((s): s is { color: string; position: number } => !!s.color)
    .slice(0, 16);
  if (stops.length < 2) return undefined;
  const kind = str(p.gradientType);
  const center = isObj(p.center) ? ([num(p.center.x) ?? 0.5, num(p.center.y) ?? 0.5] as [number, number]) : undefined;
  if (kind === "radial") {
    // Pen da el diámetro relativo; Jav, el radio.
    const size = isObj(p.size) ? ([(num(p.size.width) ?? 1) / 2, (num(p.size.height) ?? 1) / 2] as [number, number]) : undefined;
    return { type: "radial", stops, ...(center ? { center } : {}), ...(size ? { size } : {}) };
  }
  if (kind === "angular") return { type: "angular", stops, angle: num(p.rotation) ?? 0, ...(center ? { center } : {}) };
  return { type: "linear", stops, angle: ((num(p.rotation) ?? 0) + 180) % 360 };
}

/** Una capa de relleno de Pen → pintura de Jav (o nada si está apagada o no se entiende). */
function paint(p: unknown, warn: Warn): string | Paint | undefined {
  if (typeof p === "string") return color(p, warn);
  if (!isObj(p) || p.enabled === false) return undefined;
  if (p.type === "color") return color(p.color, warn);
  if (p.type === "gradient") return gradient(p, warn);
  if (p.type === "image") {
    warn("Las imágenes de Pen no vienen en el portapapeles: quedan como marcadores grises.");
    return PLACEHOLDER;
  }
  return undefined;
}

function fillOf(v: unknown, warn: Warn): Fill | undefined {
  const layers = (Array.isArray(v) ? [...v].reverse() : [v]).map((p) => paint(p, warn)).filter((p): p is string | Paint => !!p);
  if (layers.length === 0) return undefined;
  return layers.length === 1 ? layers[0] : layers;
}

/** Primer color sólido de un relleno (texto, iconos y bordes solo admiten un color). */
function solid(v: unknown, warn: Warn): string | undefined {
  const f = fillOf(v, warn);
  const first = Array.isArray(f) ? f[0] : f;
  if (typeof first === "string") return first;
  if (first?.type === "solid") return first.color;
  if (first && first.type !== "image") {
    const s = first.stops[0];
    return typeof s === "string" ? s : s?.color;
  }
  return undefined;
}

const SIDES: StrokeSide[] = ["top", "right", "bottom", "left"];

function strokes(n: Obj, warn: Warn): Stroke[] | undefined {
  const c = solid(n.stroke, warn);
  if (!c) return undefined;
  const align = n.strokeAlignment === "outer" ? "outside" : n.strokeAlignment === "center" ? "center" : undefined;
  const base = (width: number, sides?: StrokeSide[]): Stroke => ({ color: c, width, ...(sides ? { sides } : {}), ...(align ? { align } : {}) });
  const w = n.strokeWidth;
  if (isObj(w)) {
    // Ancho por lado: un borde por cada ancho distinto, con sus lados.
    const byWidth = new Map<number, StrokeSide[]>();
    for (const side of SIDES) {
      const v = num(w[side]);
      if (v && v > 0) byWidth.set(v, [...(byWidth.get(v) ?? []), side]);
    }
    return byWidth.size ? [...byWidth].map(([width, sides]) => base(width, sides.length === 4 ? undefined : sides)) : undefined;
  }
  const width = num(w) ?? 1;
  return width > 0 ? [base(width)] : undefined;
}

function effects(n: Obj, out: NodeInput, warn: Warn): void {
  const list = Array.isArray(n.effect) ? n.effect : n.effect ? [n.effect] : [];
  const shadows: Shadow[] = [];
  for (const e of list) {
    if (!isObj(e) || e.enabled === false) continue;
    if (e.type === "shadow") {
      const c = color(e.color, warn);
      if (!c) continue;
      const off = isObj(e.offset) ? e.offset : {};
      const spread = num(e.spread);
      shadows.push({ x: num(off.x) ?? 0, y: num(off.y) ?? 0, blur: Math.max(0, num(e.blur) ?? 0), color: c, ...(spread ? { spread } : {}), ...(e.shadowType === "inner" ? { inset: true } : {}) });
    } else if (e.type === "blur" && (num(e.radius) ?? 0) > 0) out.blur = Math.min(250, num(e.radius)!);
    else if (e.type === "background_blur" && (num(e.radius) ?? 0) > 0) out.backdropBlur = Math.min(250, num(e.radius)!);
  }
  if (shadows.length) out.shadow = (shadows.length === 1 ? shadows[0] : shadows.slice(0, 8)) as Shadow;
}

/** `fill_container`, `fill_container(540)`, `fit_content`… → tamaño de Jav según el padre tenga auto layout. */
function size(v: unknown, inFlow: boolean): Size | undefined {
  const n = num(v);
  if (n !== undefined) return Math.max(0, n);
  const s = str(v);
  if (!s) return undefined;
  const open = s.indexOf("(");
  const kind = open < 0 ? s : s.slice(0, open);
  const fallback = open < 0 ? undefined : num(Number(s.slice(open + 1, s.indexOf(")", open))));
  if (kind === "fill_container") return inFlow ? "fill" : fallback ?? "hug";
  if (kind === "fit_content") return "hug";
  return undefined;
}

const ALIGN: Record<string, Align> = { start: "start", center: "center", end: "end", stretch: "stretch", baseline: "baseline" };
const JUSTIFY: Record<string, Justify> = { start: "start", center: "center", end: "end", space_between: "between", space_around: "around" };

function padding(v: unknown): NodeInput["padding"] | undefined {
  if (num(v) !== undefined) return num(v);
  if (!Array.isArray(v)) return undefined;
  const p = v.map((x) => num(x) ?? 0);
  return p.length === 2 ? [p[0]!, p[1]!] : p.length === 4 ? [p[0]!, p[1]!, p[2]!, p[3]!] : undefined;
}

function weight(v: unknown): number | undefined {
  if (v === "normal") return 400;
  if (v === "bold") return 700;
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && n >= 100 && n <= 950 ? n : undefined;
}

function textContent(v: unknown): string {
  if (typeof v === "string") return v;
  // Texto con estilos por tramos: se une el contenido (los estilos por tramo no se traducen).
  if (Array.isArray(v)) return v.map((r) => (isObj(r) ? (str(r.content) ?? "") : "")).join("");
  return "";
}

function iconSet(library: unknown): IconSetId | null {
  const l = (str(library) ?? "lucide").toLowerCase();
  if (l.includes("lucide")) return "lucide";
  if (l.includes("material")) return "material";
  if (l.includes("phosphor")) return "phosphor";
  return null;
}

interface Ctx { warn: Warn; count: number }

/** Un nodo de Pen y su subárbol. `parentLayout`: layout del padre (null = raíz o grupo, se coloca con x/y). */
function convert(raw: unknown, parentLayout: "none" | "horizontal" | "vertical" | null, depth: number, ctx: Ctx): NodeInput | null {
  if (!isObj(raw)) return null;
  if (depth > PEN_CONVERT_LIMITS.maxDepth) {
    ctx.warn("Capas demasiado anidadas: se omitieron las más profundas.");
    return null;
  }
  if (++ctx.count > PEN_CONVERT_LIMITS.maxNodes) throw new Error(PEN_CONVERT_ERRORS.tooMany);
  const { warn } = ctx;
  const type = str(raw.type);
  const inFlow = parentLayout === "horizontal" || parentLayout === "vertical";
  const out: NodeInput = { type: "frame" };
  const name = oneLine(str(raw.name) ?? "", 120);
  if (name) out.name = name;
  if (raw.enabled === false) out.visible = false;
  const opacity = num(raw.opacity);
  if (opacity !== undefined && opacity < 1) out.opacity = Math.max(0, opacity);
  const rotation = num(raw.rotation);
  if (rotation) out.rotation = rotation;
  if (inFlow && raw.layoutPosition === "absolute") out.absolute = true;
  if (!inFlow || out.absolute) {
    out.x = num(raw.x) ?? 0;
    out.y = num(raw.y) ?? 0;
  }
  const w = size(raw.width, inFlow), h = size(raw.height, inFlow);

  switch (type) {
    case "frame":
    case "group": {
      out.type = type;
      const layout = type === "group" ? null : raw.layout === "none" ? "none" : raw.layout === "vertical" ? "vertical" : "horizontal";
      if (layout) {
        out.layout = layout;
        // Sin tamaño, un frame con auto layout abraza su contenido.
        out.width = w ?? (layout === "none" ? 100 : "hug");
        out.height = h ?? (layout === "none" ? 100 : "hug");
        if (layout !== "none") {
          if (num(raw.gap)) out.gap = num(raw.gap);
          const a = ALIGN[str(raw.alignItems) ?? ""], j = JUSTIFY[str(raw.justifyContent) ?? ""];
          if (a) out.align = a;
          if (j) out.justify = j;
        }
        const pad = padding(raw.padding);
        if (pad !== undefined && pad !== 0) out.padding = pad;
        // `clip` del JSON de Pen (no es un nodo de Jav: la guardia de overflow vigila lecturas de nodos de Jav).
        if (raw["clip"] === true) out.clip = true;
      }
      break;
    }
    case "rectangle":
      out.type = "rect";
      break;
    case "ellipse":
      out.type = "ellipse";
      if (raw.innerRadius !== undefined || raw.sweepAngle !== undefined) warn("Los arcos y anillos de Pen se pegaron como elipses completas.");
      break;
    case "text": {
      out.type = "text";
      out.text = textContent(raw.content).slice(0, 20_000);
      const c = solid(raw.fill, warn);
      if (c) out.color = c;
      const family = str(raw.fontFamily);
      if (family) {
        const f = figFont(family);
        out.fontFamily = f.family;
        if (f.substituted) warn(`La fuente «${oneLine(family, 40)}» no está en el catálogo: se usó ${f.family}.`);
      }
      if (num(raw.fontSize)) out.fontSize = num(raw.fontSize);
      const fw = weight(raw.fontWeight);
      if (fw) out.fontWeight = fw;
      if (raw.fontStyle === "italic") out.fontStyle = "italic";
      if (num(raw.lineHeight)) out.lineHeight = num(raw.lineHeight);
      if (num(raw.letterSpacing)) out.letterSpacing = num(raw.letterSpacing);
      if (raw.textAlign === "center" || raw.textAlign === "right") out.textAlign = raw.textAlign;
      const va = raw.textAlignVertical;
      if (va === "middle" || va === "bottom") out.verticalAlign = va;
      if (raw.underline === true) out.textDecoration = "underline";
      else if (raw.strikethrough === true) out.textDecoration = "line-through";
      // Sin `textGrowth` el texto crece solo (abraza); con ancho fijo hace salto de línea.
      const growth = str(raw.textGrowth);
      out.width = growth === "fixed-width" || growth === "fixed-width-height" ? (w ?? "hug") : "hug";
      out.height = growth === "fixed-width-height" ? (h ?? "hug") : "hug";
      return out;
    }
    case "icon":
    case "icon_font": {
      out.type = "icon";
      const set = iconSet(raw.library ?? raw.iconFontFamily);
      const nameIcon = str(raw.icon ?? raw.iconFontName) ?? "";
      if (!set) warn("Iconos de una familia que Jav no tiene: se usó Lucide.");
      const s = set ?? "lucide";
      // Con el catálogo cargado se comprueba el nombre; si aún no está, se conserva tal cual (el render lo resuelve).
      const catalog = iconCatalogIfLoaded(s);
      const known = catalog ? catalog.canonical(nameIcon) : nameIcon || null;
      if (!known) warn(`El icono «${oneLine(nameIcon, 40)}» no existe en ${s}: se usó uno genérico.`);
      out.icon = known || FALLBACK_ICON;
      if (s !== "lucide") out.iconSet = s;
      const c = solid(raw.fill, warn);
      if (c) out.color = c;
      out.width = w ?? 24;
      out.height = h ?? 24;
      return out;
    }
    case "path": {
      out.type = "path";
      let paths;
      try {
        paths = parsePathData(str(raw.geometry) ?? "");
      } catch {
        warn("Un trazado de Pen no se pudo leer y se omitió.");
        return null;
      }
      const b = pathBounds(paths);
      if (!b) return null;
      out.paths = paths;
      out.viewBox = [b.x, b.y, Math.max(b.w, 0.01), Math.max(b.h, 0.01)];
      if (raw.fillRule === "evenodd") out.fillRule = "evenodd";
      if (raw.strokeLinecap === "round" || raw.strokeLinecap === "square") out.strokeCap = raw.strokeLinecap;
      if (raw.strokeLinejoin === "round" || raw.strokeLinejoin === "bevel") out.strokeJoin = raw.strokeLinejoin;
      break;
    }
    default:
      warn(`Capas de tipo «${oneLine(type ?? "desconocido", 30)}» no se traducen y se omitieron.`);
      return null;
  }

  if (out.type !== "frame" && out.type !== "group") {
    out.width = typeof w === "number" ? w : w ?? 0;
    out.height = typeof h === "number" ? h : h ?? 0;
  }
  if (out.type !== "group") {
    const f = fillOf(raw.fill, warn);
    if (f) out.fill = f as string;
    const s = strokes(raw, warn);
    if (s) out.stroke = (s.length === 1 ? s[0] : s) as Stroke;
    effects(raw, out, warn);
  }
  const r = raw.cornerRadius;
  if (out.type === "frame" || out.type === "rect") {
    if (num(r)) out.radius = Math.min(9999, num(r)!);
    else if (Array.isArray(r) && r.length === 4) out.radius = r.map((x) => Math.min(9999, num(x) ?? 0)) as [number, number, number, number];
  }
  if ((out.type === "frame" || out.type === "group") && Array.isArray(raw.children)) {
    const layout = out.type === "group" ? null : (out.layout ?? "none");
    const kids = raw.children.map((c) => convert(c, layout, depth + 1, ctx)).filter((c): c is NodeInput => !!c);
    if (kids.length) out.children = kids;
    else if (out.type === "group") return null;
  }
  return out;
}

/**
 * Raíces copiadas en Pen → un nodo en `at` (varias van dentro de un grupo «Pegado de Pen» que conserva sus
 * posiciones relativas). Los ids de Pen se descartan: el editor asigna ids nuevos al pegar.
 */
export function penToPasteNode(roots: readonly unknown[], at: { x: number; y: number }): { node: NodeInput; warnings: string[] } {
  const seen = new Map<string, number>();
  const ctx: Ctx = { warn: (m) => seen.set(m, (seen.get(m) ?? 0) + 1), count: 0 };
  const nodes = roots.map((r) => convert(r, null, 0, ctx)).filter((n): n is NodeInput => !!n);
  if (nodes.length === 0) throw new Error("lo copiado no tiene capas que Jav pueda pegar");
  let node: NodeInput;
  if (nodes.length === 1) node = nodes[0]!;
  else {
    const minX = Math.min(...nodes.map((n) => n.x ?? 0)), minY = Math.min(...nodes.map((n) => n.y ?? 0));
    for (const n of nodes) {
      n.x = (n.x ?? 0) - minX;
      n.y = (n.y ?? 0) - minY;
    }
    node = { type: "group", name: "Pegado de Pen", children: nodes };
  }
  node.x = at.x;
  node.y = at.y;
  const warnings = [...seen].map(([m, n]) => (n > 1 ? `${m} (×${n})` : m));
  return { node, warnings };
}
