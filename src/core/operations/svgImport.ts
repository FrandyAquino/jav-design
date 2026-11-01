/**
 * SVG → nodos Jav (spec 023 · D2, D3). Puro: lo usan el editor (pegar/soltar) y el servidor
 * (`jav_import_svg`). El resultado es un `NodeInput` (frame raíz) que pasa por `applyOps` como cualquier
 * lote; aun así la conversión no confía en sí misma: colores con `isSafeColor`, `src` con `isSafeSrc` +
 * magic bytes, nombres con `oneLine` y coordenadas acotadas. Nunca pide nada a la red.
 *
 * Errores: `SvgImportError` con la causa sola («crearía 1240 capas (máx. 1000)»); quien lo muestra antepone
 * «No se pudo importar «X»: ». Avisos: ya agrupados y en español, máx. 8.
 */
import { MAX_CANVAS_IMAGE_BYTES } from "../agents/chat.ts";
import { oneLine } from "../agents/variants.ts";
import { sniffImage } from "../model/imageInfo.ts";
import { isPathDataError, parsePathData, pathBounds, roundTo2 } from "../model/path.ts";
import { isSafeColor, isSafeSrc } from "../model/safe.ts";
import type { NodeInput } from "../model/schema.ts";
import {
  affineDet, affineKind, applyAffine, applyAffinePoint, decomposeNoSkew, IDENTITY, multiplyAffine, parseLength,
  parseTransform, parseViewBox, rectRadii, rotationScale, shapeToPaths,
  translateAffine, viewBoxMatrix, type Affine,
} from "../model/svgGeometry.ts";
import { formatCount, parseSvgXml, SvgImportError, type SvgElement } from "../model/svgXml.ts";
import { normalizeRotation, rotatedAabb } from "../model/transform.ts";
import type { SubPath } from "../model/types.ts";
import { MAX_COORD, MAX_PATH_DATA, MAX_PATH_POINTS, MAX_SUBPATHS, pathPointTotal } from "../model/vector.ts";
import type { Op } from "./ops.ts";
import {
  clamp, computeStyle, declared, INITIAL, parseSvgColor, parseSvgCss, toHex, unitValue,
  type Computed, type ElementStyle, type Styler,
} from "./svgStyle.ts";

export { SvgImportError };
// Colores y CSS viven en svgStyle.ts; se reexportan para quien ya los importaba de aquí.
export { parseSvgColor, parseSvgCss };

export const MAX_SVG_NODES = 1000; // nodos Jav creados (el lote admite 2000)
export const MAX_SVG_POINTS = 50_000; // puntos sumando todos los trazados
export const MAX_SVG_USE_DEPTH = 4;
/** Avisos como mucho (los más importantes primero). */
export const MAX_SVG_WARNINGS = 8;
/** Nombres de capa (`<title>`, `id`, `data-name`) como mucho. */
const NAME_MAX = 60;
/** Trabajo máximo antes de cortar (defensa contra `use` exponencial): elementos convertidos y puntos. */
const WORK_NODES = MAX_SVG_NODES * 20;
const WORK_POINTS = MAX_SVG_POINTS * 4;

export interface SvgImportOptions {
  name?: string;
  x?: number;
  y?: number;
}

export interface SvgImportResult {
  /** Frame raíz listo para una op `insert` (sin ids: los pone applyOps). */
  node: NodeInput;
  /** Avisos en español, ya agrupados («2 textos no se importaron»), máx. 8. */
  warnings: string[];
  stats: { nodes: number; points: number; skipped: number };
}

// ── Avisos ───────────────────────────────────────────────────────────────────────────────────

interface Counters {
  texts: number;
  externalImages: number;
  badImages: number;
  skewedImages: number;
  gradients: Set<string>;
  unsupported: Map<string, number>;
  styleRules: boolean;
  bigPaths: number;
  manySubpaths: number;
  badPaths: number;
  scripts: number;
  foreign: number;
  links: number;
  badTransforms: number;
  badColors: number;
  outOfRange: number;
  useExternal: number;
  useCycles: number;
  useDeep: number;
  nestedClip: number;
}

const newCounters = (): Counters => ({
  texts: 0, externalImages: 0, badImages: 0, skewedImages: 0, gradients: new Set(), unsupported: new Map(),
  styleRules: false, bigPaths: 0, manySubpaths: 0, badPaths: 0, scripts: 0, foreign: 0, links: 0,
  badTransforms: 0, badColors: 0, outOfRange: 0, useExternal: 0, useCycles: 0, useDeep: 0, nestedClip: 0,
});

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many.replace("N", formatCount(n)));

function warningsOf(c: Counters): string[] {
  const out: string[] = [];
  if (c.scripts) out.push(plural(c.scripts, "Se ignoró un script", "Se ignoraron N scripts"));
  if (c.foreign) out.push("Se ignoró contenido incrustado (foreignObject)");
  if (c.texts) out.push(plural(c.texts, "1 texto no se importó", "N textos no se importaron"));
  if (c.externalImages) out.push(plural(c.externalImages, "1 imagen externa no se importó", "N imágenes externas no se importaron"));
  if (c.gradients.size) {
    out.push(plural(c.gradients.size, "1 degradado se importó como color sólido", "N degradados se importaron como color sólido"));
  }
  if (c.unsupported.size) {
    const total = [...c.unsupported.values()].reduce((a, b) => a + b, 0);
    const names = [...c.unsupported.keys()];
    const list = names.slice(0, 3).join(", ") + (names.length > 3 ? "…" : "");
    out.push(
      plural(total, `1 elemento no compatible se ignoró (${list})`, `N elementos no compatibles se ignoraron (${list})`),
    );
  }
  if (c.styleRules) out.push("Se ignoraron reglas de estilo que no se admiten");
  if (c.bigPaths) {
    out.push(plural(c.bigPaths, `1 trazado superaba ${MAX_PATH_POINTS} puntos y no se importó`, `N trazados superaban ${MAX_PATH_POINTS} puntos y no se importaron`));
  }
  if (c.manySubpaths) {
    out.push(plural(c.manySubpaths, `1 trazado superaba ${MAX_SUBPATHS} subtrayectos y no se importó`, `N trazados superaban ${MAX_SUBPATHS} subtrayectos y no se importaron`));
  }
  if (c.badPaths) out.push(plural(c.badPaths, "1 trazado no válido no se importó", "N trazados no válidos no se importaron"));
  if (c.badTransforms) {
    out.push(plural(c.badTransforms, "1 elemento con un transform no válido no se importó", "N elementos con un transform no válido no se importaron"));
  }
  if (c.badImages) {
    out.push(plural(c.badImages, "1 imagen incrustada no válida o de más de 3 MB no se importó", "N imágenes incrustadas no válidas o de más de 3 MB no se importaron"));
  }
  if (c.skewedImages) out.push(plural(c.skewedImages, "1 imagen sesgada no se importó", "N imágenes sesgadas no se importaron"));
  if (c.badColors) out.push(plural(c.badColors, "1 color no válido se quitó", "N colores no válidos se quitaron"));
  if (c.outOfRange) out.push(plural(c.outOfRange, "1 elemento fuera de rango no se importó", "N elementos fuera de rango no se importaron"));
  const uses = c.useExternal + c.useCycles + c.useDeep;
  if (uses) {
    const why = [c.useExternal ? "externas o rotas" : "", c.useCycles ? "circulares" : "", c.useDeep ? `de más de ${MAX_SVG_USE_DEPTH} niveles` : ""]
      .filter(Boolean)
      .join(", ");
    out.push(plural(uses, `Se ignoró 1 referencia <use> (${why})`, `Se ignoraron N referencias <use> (${why})`));
  }
  if (c.links) out.push(plural(c.links, "Se quitó 1 enlace (su contenido sí se importó)", "Se quitaron N enlaces (su contenido sí se importó)"));
  if (c.nestedClip) out.push("Un svg anidado recortaría su contenido; se importó sin recorte");
  return out.slice(0, MAX_SVG_WARNINGS);
}

// ── Conversión ───────────────────────────────────────────────────────────────────────────────

/** Elementos que no pintan por sí mismos y se saltan sin aviso. */
const SILENT = new Set([
  "defs", "symbol", "style", "title", "desc", "metadata", "lineargradient", "radialgradient", "stop",
  // Metadatos de editores (Inkscape, Sketch…).
  "namedview", "grid", "guide", "perspective", "path-effect", "rdf", "work", "format", "type",
]);
/** Nombre visible de los elementos no compatibles (el árbol los guarda en minúsculas). */
const DISPLAY_NAMES: Readonly<Record<string, string>> = {
  clippath: "clipPath", animatetransform: "animateTransform", animatemotion: "animateMotion", textpath: "textPath",
  fegaussianblur: "feGaussianBlur", lineargradient: "linearGradient", radialgradient: "radialGradient",
};
const displayName = (name: string) => DISPLAY_NAMES[name] ?? name;
const TEXT_ELEMENTS = new Set(["text", "tspan", "textpath"]);
const SHAPES = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon"]);
const ANIMATIONS = new Set(["animate", "animatetransform", "animatemotion", "set", "animatecolor"]);
const DATA_IMAGE_TYPES = new Set(["png", "jpeg", "jpg", "webp", "gif"]);

interface Ctx {
  ctm: Affine;
  style: Computed;
  useDepth: number;
  /** Elementos que se están convirtiendo (ancestros, también a través de `use`): detecta ciclos. */
  chain: SvgElement[];
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
const r3 = (v: number) => Math.round(v * 1000) / 1000 || 0;
const inRange = (...vs: number[]) => vs.every((v) => Number.isFinite(v) && Math.abs(v) <= MAX_COORD);

function layerName(el: SvgElement): string | undefined {
  for (const key of ["label", "data-name", "id"]) {
    const v = el.attrs[key];
    if (v === undefined) continue;
    const name = oneLine(v, NAME_MAX);
    if (name) return name;
  }
  return undefined;
}

/** Caja visual (sin girar → girada) de un nodo ya convertido, en coordenadas del frame. */
function nodeBox(node: NodeInput): Box | null {
  if (node.type === "group") return unionBoxes((node.children ?? []).map(nodeBox));
  const w = typeof node.width === "number" ? node.width : 0;
  const h = typeof node.height === "number" ? node.height : 0;
  const x = node.x ?? 0, y = node.y ?? 0;
  if (!node.rotation) return { x, y, w, h };
  const a = rotatedAabb(w, h, node.rotation);
  return { x: x + w / 2 - a.w / 2, y: y + h / 2 - a.h / 2, w: a.w, h: a.h };
}

function unionBoxes(boxes: (Box | null)[]): Box | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const b of boxes) {
    if (!b) continue;
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  return minX === Infinity ? null : { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** Base64 → bytes (sin espacios); `null` si trae algo que no es base64. */
function decodeBase64(b64: string): Uint8Array | null {
  const code = (c: number) =>
    c >= 65 && c <= 90 ? c - 65 : c >= 97 && c <= 122 ? c - 71 : c >= 48 && c <= 57 ? c + 4 : c === 43 ? 62 : c === 47 ? 63 : -1;
  let end = b64.length;
  while (end > 0 && b64.charCodeAt(end - 1) === 61) end--;
  if (b64.length - end > 2) return null;
  const out = new Uint8Array(Math.floor((end * 3) / 4));
  let buf = 0, bits = 0, o = 0;
  for (let k = 0; k < end; k++) {
    const v = code(b64.charCodeAt(k));
    if (v < 0) return null;
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (buf >> bits) & 0xff;
    }
  }
  return out.subarray(0, o);
}

class Converter {
  readonly c = newCounters();
  nodes = 0;
  points = 0;
  skipped = 0;
  private work = 0;
  private readonly ids = new Map<string, SvgElement>();
  private readonly styler: Styler;

  constructor(root: SvgElement) {
    let css = "";
    const index = (el: SvgElement) => {
      const id = el.attrs.id;
      if (id !== undefined && !this.ids.has(id)) this.ids.set(id, el);
      if (el.name === "style" && el.text) css += el.text + "\n";
      for (const child of el.children) index(child);
    };
    index(root);
    this.styler = { rules: css ? parseSvgCss(css, this.c) : [] };
  }

  rootStyle(root: SvgElement): ElementStyle {
    return computeStyle(root, INITIAL, this.styler);
  }

  private skip(count = 1) {
    this.skipped += count;
  }

  private created(n = 1) {
    this.nodes += n;
    if (this.nodes > WORK_NODES) {
      throw new SvgImportError(`crearía más de ${formatCount(WORK_NODES)} capas (máx. ${formatCount(MAX_SVG_NODES)})`);
    }
  }

  /** Hijos de un contenedor → nodos (aplanados donde no hace falta un grupo). */
  children(el: SvgElement, ctx: Ctx): NodeInput[] {
    const out: NodeInput[] = [];
    for (const child of el.children) out.push(...this.element(child, ctx));
    return out;
  }

  element(el: SvgElement, ctx: Ctx): NodeInput[] {
    if (++this.work > WORK_NODES) {
      throw new SvgImportError(`crearía más de ${formatCount(WORK_NODES)} capas (máx. ${formatCount(MAX_SVG_NODES)})`);
    }
    const name = el.name;
    if (SILENT.has(name)) return [];
    if (name === "script") {
      this.c.scripts++;
      this.skip();
      return [];
    }
    if (name === "foreignobject") {
      this.c.foreign++;
      this.skip();
      return [];
    }
    if (TEXT_ELEMENTS.has(name)) {
      this.c.texts++;
      this.skip();
      return [];
    }
    const isKnown = name === "g" || name === "a" || name === "svg" || name === "use" || name === "image" || SHAPES.has(name);
    if (!isKnown) {
      const label = displayName(name);
      this.c.unsupported.set(label, (this.c.unsupported.get(label) ?? 0) + 1);
      this.skip();
      return [];
    }

    const es = computeStyle(el, ctx.style, this.styler);
    if (!es.display) return [];
    const t = parseTransform(el.attrs.transform);
    if (!t) {
      this.c.badTransforms++;
      this.skip();
      return [];
    }
    const ctm = multiplyAffine(ctx.ctm, t);
    const next: Ctx = { ctm, style: es.style, useDepth: ctx.useDepth, chain: [...ctx.chain, el] };

    switch (name) {
      case "g":
        return this.container(this.children(el, next), es.opacity, layerName(el) ?? "Grupo");
      case "a":
        this.c.links++;
        return this.container(this.children(el, next), es.opacity, layerName(el) ?? "Grupo");
      case "svg":
        return this.nestedSvg(el, next, es, null);
      case "use":
        return this.use(el, next, es);
      case "image": {
        const node = this.image(el, ctm, es);
        return node ? [node] : [];
      }
      default: {
        for (const child of el.children) {
          if (ANIMATIONS.has(child.name)) {
            const label = displayName(child.name);
            this.c.unsupported.set(label, (this.c.unsupported.get(label) ?? 0) + 1);
            this.skip();
          }
        }
        if (!es.style.visible) return [];
        const node = this.shape(el, ctm, es);
        return node ? [node] : [];
      }
    }
  }

  /** `g` con más de un hijo o con opacidad → grupo; uno solo sin opacidad → se aplana; vacío → nada. */
  private container(children: NodeInput[], opacity: number, name: string): NodeInput[] {
    if (children.length === 0) return [];
    if (children.length === 1 && opacity >= 1) return children;
    this.created();
    const group: NodeInput = { type: "group", name, children };
    if (opacity < 1) group.opacity = r3(opacity);
    return [group];
  }

  /**
   * `svg` anidado (o `symbol`/`svg` por `use`): `x`/`y` + `viewBox`, sin recorte (aviso si recortaría).
   * `size` = ancho y alto que impone un `use`.
   */
  private nestedSvg(el: SvgElement, ctx: Ctx, es: ElementStyle, size: { w: number | null; h: number | null } | null): NodeInput[] {
    const x = parseLength(el.attrs.x) ?? 0;
    const y = parseLength(el.attrs.y) ?? 0;
    const vb = parseViewBox(el.attrs.viewBox);
    const w = size?.w ?? parseLength(el.attrs.width);
    const h = size?.h ?? parseLength(el.attrs.height);
    let m = multiplyAffine(ctx.ctm, translateAffine(x, y));
    if (vb) m = multiplyAffine(m, viewBoxMatrix(vb, w ?? vb[2], h ?? vb[3], el.attrs.preserveAspectRatio));
    const children = this.children(el, { ...ctx, ctm: m });
    if (w !== null && h !== null && w > 0 && h > 0) {
      const content = unionBoxes(children.map(nodeBox));
      const corners = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([px, py]) => applyAffinePoint(ctx.ctm, px!, py!));
      const xs = corners.map((p) => p.x), ys = corners.map((p) => p.y);
      const vx = Math.min(...xs), vy = Math.min(...ys), vx2 = Math.max(...xs), vy2 = Math.max(...ys);
      if (content && (content.x < vx - 0.5 || content.y < vy - 0.5 || content.x + content.w > vx2 + 0.5 || content.y + content.h > vy2 + 0.5)) {
        this.c.nestedClip++;
      }
    }
    return this.container(children, es.opacity, layerName(el) ?? "Grupo");
  }

  private use(el: SvgElement, ctx: Ctx, es: ElementStyle): NodeInput[] {
    const href = (el.attrs.href ?? "").trim();
    if (!href) return [];
    const target = href.startsWith("#") ? this.ids.get(href.slice(1)) : undefined;
    if (!target) {
      this.c.useExternal++;
      this.skip();
      return [];
    }
    if (ctx.chain.includes(target)) {
      this.c.useCycles++;
      this.skip();
      return [];
    }
    if (ctx.useDepth >= MAX_SVG_USE_DEPTH) {
      this.c.useDeep++;
      this.skip();
      return [];
    }
    const x = parseLength(el.attrs.x) ?? 0;
    const y = parseLength(el.attrs.y) ?? 0;
    const inner: Ctx = { ...ctx, ctm: multiplyAffine(ctx.ctm, translateAffine(x, y)), useDepth: ctx.useDepth + 1 };
    let nodes: NodeInput[];
    if (target.name === "symbol" || target.name === "svg") {
      const ts = computeStyle(target, es.style, this.styler);
      if (!ts.display) return [];
      const size = { w: parseLength(el.attrs.width), h: parseLength(el.attrs.height) };
      // Un `symbol` no tiene x/y propios: su viewport empieza en el `use`.
      const attrs = Object.assign(Object.create(null) as Record<string, string>, target.attrs);
      if (target.name === "symbol") {
        delete attrs.x;
        delete attrs.y;
      }
      nodes = this.nestedSvg({ ...target, attrs }, { ...inner, style: ts.style, chain: [...inner.chain, target] }, ts, size);
    } else {
      nodes = this.element(target, inner);
    }
    return this.container(nodes, es.opacity, layerName(el) ?? layerName(target) ?? "Grupo");
  }

  /** Pintura → color hex (o `null` = sin pintura). Degradados: color de su primera parada, con aviso. */
  private paint(raw: string, opacity: number, style: Computed): string | null {
    const v = raw.trim();
    const lower = v.toLowerCase();
    if (lower === "none") return null;
    if (lower.startsWith("url(")) {
      const close = v.indexOf(")");
      if (close < 0) return null;
      const ref = v.slice(4, close).trim().replace(/^["']|["']$/g, "");
      const fallback = v.slice(close + 1).trim();
      const target = ref.startsWith("#") ? this.ids.get(ref.slice(1)) : undefined;
      if (target && (target.name === "lineargradient" || target.name === "radialgradient")) {
        const stop = this.firstStop(target);
        if (stop) {
          this.c.gradients.add(ref);
          return this.color(stop.color, stop.opacity * opacity, style);
        }
      } else if (target) {
        const label = displayName(target.name);
        if (!this.c.unsupported.has(label)) this.c.unsupported.set(label, 1);
      }
      return fallback ? this.color(fallback, opacity, style) : null;
    }
    return this.color(v, opacity, style);
  }

  private color(raw: string, opacity: number, style: Computed): string | null {
    let v = raw.trim();
    if (v.toLowerCase() === "none") return null;
    if (v.toLowerCase() === "currentcolor") v = style.color.toLowerCase() === "currentcolor" ? "black" : style.color;
    const rgba = parseSvgColor(v);
    if (!rgba) {
      this.c.badColors++;
      return null;
    }
    const hex = toHex(rgba, opacity);
    return isSafeColor(hex) ? hex : null;
  }

  /** Primera parada de un degradado (siguiendo `href` a otro degradado, máx. 4 saltos). */
  private firstStop(gradient: SvgElement): { color: string; opacity: number } | null {
    let g: SvgElement | undefined = gradient;
    for (let hop = 0; g && hop < 5; hop++) {
      const stop = g.children.find((c) => c.name === "stop");
      if (stop) {
        const d = declared(stop, this.styler);
        return { color: d["stop-color"] ?? "black", opacity: unitValue(d["stop-opacity"]) ?? 1 };
      }
      const href: string | undefined = g.attrs.href;
      g = href?.startsWith("#") ? this.ids.get(href.slice(1)) : undefined;
    }
    return null;
  }

  /** Relleno, borde y opacidad comunes. `kind` decide qué claves admite el nodo. */
  private paintProps(node: NodeInput, el: SvgElement, ctm: Affine, es: ElementStyle, kind: "path" | "box") {
    const s = es.style;
    if (el.name !== "line") {
      const fill = this.paint(s.fill, s.fillOpacity, s);
      if (fill) node.fill = fill;
    }
    const stroke = this.paint(s.stroke, s.strokeOpacity, s);
    const width = r2(s.strokeWidth * Math.sqrt(Math.abs(affineDet(ctm))));
    if (stroke && width > 0) {
      node.stroke = { color: stroke, width, ...(kind === "box" ? { align: "center" as const } : {}), ...(s.dashed ? { style: "dashed" as const } : {}) };
      if (kind === "path") {
        if (s.cap !== "butt") node.strokeCap = s.cap;
        if (s.join !== "miter") node.strokeJoin = s.join;
      }
    }
    if (kind === "path" && s.fillRule === "evenodd") node.fillRule = "evenodd";
    if (es.opacity < 1) node.opacity = r3(es.opacity);
    const name = layerName(el);
    if (name) node.name = name;
  }

  private shape(el: SvgElement, ctm: Affine, es: ElementStyle): NodeInput | null {
    const native = this.nativeShape(el, ctm);
    if (native) {
      if (!inRange(native.x ?? 0, native.y ?? 0, native.width as number, native.height as number)) {
        this.c.outOfRange++;
        this.skip();
        return null;
      }
      this.created();
      this.paintProps(native, el, ctm, es, "box");
      return native;
    }
    let paths: SubPath[] | null;
    if (el.name === "path") {
      const d = el.attrs.d;
      if (d === undefined || !d.trim()) return null;
      try {
        paths = parsePathData(d, { maxLength: MAX_PATH_DATA, maxPoints: MAX_PATH_POINTS, maxSubpaths: MAX_SUBPATHS });
      } catch (e) {
        if (!isPathDataError(e)) throw e;
        if (e.message.includes("puntos en el trazado")) this.c.bigPaths++;
        else if (e.message.includes("subtrayectos")) this.c.manySubpaths++;
        else this.c.badPaths++;
        this.skip();
        return null;
      }
    } else {
      paths = shapeToPaths(el);
      if (paths && pathPointTotal(paths) > MAX_PATH_POINTS) {
        this.c.bigPaths++;
        this.skip();
        return null;
      }
    }
    if (!paths) return null;
    // Un subtrayecto de un solo punto (un `M` suelto) no dibuja nada.
    paths = paths.filter((sub) => sub.points.length >= 2);
    if (paths.length === 0) return null;
    const node = this.pathNode(applyAffine(paths, ctm));
    if (!node) {
      this.c.outOfRange++;
      this.skip();
      return null;
    }
    const count = pathPointTotal(node.paths!);
    this.points += count;
    if (this.points > WORK_POINTS) {
      throw new SvgImportError(`tiene más de ${formatCount(WORK_POINTS)} puntos (máx. ${formatCount(MAX_SVG_POINTS)})`);
    }
    this.created();
    this.paintProps(node, el, ctm, es, "path");
    return node;
  }

  /** Subtrayectos en coordenadas del frame → nodo `path` con caja, `viewBox = [0, 0, w, h]` y puntos relativos. */
  private pathNode(paths: SubPath[]): NodeInput | null {
    const b = pathBounds(paths);
    if (!b || !inRange(b.x, b.y, b.w, b.h, b.x + b.w, b.y + b.h)) return null;
    let { x, y, w, h } = b;
    // Línea horizontal o vertical: ese eje mide 1 (como la herramienta Línea), con el trazo centrado.
    if (w < 0.01) {
      x -= 0.5;
      w = 1;
    }
    if (h < 0.01) {
      y -= 0.5;
      h = 1;
    }
    const shifted = roundTo2(applyAffine(paths, translateAffine(-x, -y)));
    const width = r2(w), height = r2(h);
    return { type: "path", x: r2(x), y: r2(y), width, height, viewBox: [0, 0, width, height], paths: shifted };
  }

  /**
   * `rect`, `circle` y `ellipse` como nodos nativos cuando no se pierde nada (D2): traslación + escala
   * positiva, o giro con escala uniforme (+ `rotation`). Un rect con esquinas elípticas tras escalar → `null` (path).
   */
  private nativeShape(el: SvgElement, ctm: Affine): NodeInput | null {
    let box: Box, rx = 0, ry = 0;
    const type: "rect" | "ellipse" = el.name === "rect" ? "rect" : "ellipse";
    if (el.name === "rect") {
      const x = parseLength(el.attrs.x ?? "0"), y = parseLength(el.attrs.y ?? "0");
      const w = parseLength(el.attrs.width), h = parseLength(el.attrs.height);
      if (x === null || y === null || w === null || h === null || w <= 0 || h <= 0) return null;
      box = { x, y, w, h };
      ({ rx, ry } = rectRadii(el, w, h));
    } else if (el.name === "circle" || el.name === "ellipse") {
      const cx = parseLength(el.attrs.cx ?? "0"), cy = parseLength(el.attrs.cy ?? "0");
      const erx = el.name === "circle" ? parseLength(el.attrs.r) : parseLength(el.attrs.rx);
      const ery = el.name === "circle" ? erx : parseLength(el.attrs.ry);
      if (cx === null || cy === null || erx === null || ery === null || erx <= 0 || ery <= 0) return null;
      box = { x: cx - erx, y: cy - ery, w: 2 * erx, h: 2 * ery };
    } else return null;

    const kind = affineKind(ctm);
    if (kind === "translate-scale") {
      const [a, , , d, e, f] = ctm;
      const node: NodeInput = { type, x: r2(a * box.x + e), y: r2(d * box.y + f), width: r2(a * box.w), height: r2(d * box.h) };
      if (type === "rect" && (rx > 0 || ry > 0)) {
        const sx = rx * a, sy = ry * d;
        if (Math.abs(sx - sy) > 0.01) return null;
        node.radius = r2(sx);
      }
      return node;
    }
    if (kind === "rotate-uniform") {
      if (type === "rect" && Math.abs(rx - ry) > 1e-6) return null;
      const { scale, rotation } = rotationScale(ctm);
      const c = applyAffinePoint(ctm, box.x + box.w / 2, box.y + box.h / 2);
      const w = box.w * scale, h = box.h * scale;
      const node: NodeInput = { type, x: r2(c.x - w / 2), y: r2(c.y - h / 2), width: r2(w), height: r2(h) };
      const rot = normalizeRotation(rotation);
      if (rot !== 0) node.rotation = rot;
      if (type === "rect" && rx > 0) node.radius = r2(rx * scale);
      return node;
    }
    return null;
  }

  /** `<image>`: solo `data:image/(png|jpeg|webp|gif);base64` válidas (magic bytes) de ≤ 3 MB y sin sesgo. */
  private image(el: SvgElement, ctm: Affine, es: ElementStyle): NodeInput | null {
    if (!es.style.visible) return null;
    const href = (el.attrs.href ?? "").trim();
    if (!href) return null;
    const comma = href.indexOf(",");
    const head = comma < 0 ? "" : href.slice(0, comma).toLowerCase().replace(/\s+/g, "");
    const mime = head.startsWith("data:image/") && head.endsWith(";base64") ? head.slice(11, -7) : null;
    if (!mime || !DATA_IMAGE_TYPES.has(mime)) {
      this.c.externalImages++;
      this.skip();
      return null;
    }
    // Los data URI de SVG suelen venir partidos en líneas. Una sola clase de carácter: lineal.
    const payload = href.slice(comma + 1).replace(/[ \t\r\n]/g, "");
    const bytes = payload.length * 0.75 <= MAX_CANVAS_IMAGE_BYTES + 3 ? decodeBase64(payload) : null;
    const info = bytes && bytes.length <= MAX_CANVAS_IMAGE_BYTES ? sniffImage(bytes) : null;
    const src = info ? `data:image/${info.type};base64,${payload}` : "";
    if (!info || !isSafeSrc(src)) {
      this.c.badImages++;
      this.skip();
      return null;
    }
    const x = parseLength(el.attrs.x ?? "0") ?? 0, y = parseLength(el.attrs.y ?? "0") ?? 0;
    let w = parseLength(el.attrs.width), h = parseLength(el.attrs.height);
    if (w === null && h === null) {
      w = info.width;
      h = info.height;
    } else if (w === null) w = (h! * info.width) / info.height;
    else if (h === null) h = (w * info.height) / info.width;
    if (!(w! > 0) || !(h! > 0)) return null;
    const parts = decomposeNoSkew(ctm);
    if (!parts) {
      this.c.skewedImages++;
      this.skip();
      return null;
    }
    const c = applyAffinePoint(ctm, x + w! / 2, y + h! / 2);
    const W = w! * parts.sx, H = h! * parts.sy;
    if (!inRange(c.x, c.y, W, H)) {
      this.c.outOfRange++;
      this.skip();
      return null;
    }
    const par = (el.attrs.preserveAspectRatio ?? "").trim().toLowerCase();
    const fit = par.startsWith("none") ? "stretch" : par.includes("slice") ? "cover" : "contain";
    const node: NodeInput = { type: "image", src, fit, x: r2(c.x - W / 2), y: r2(c.y - H / 2), width: r2(W), height: r2(H) };
    const rot = normalizeRotation(parts.rotation);
    if (rot !== 0) node.rotation = rot;
    if (parts.flipY) node.flipY = true;
    if (es.opacity < 1) node.opacity = r3(es.opacity);
    const name = layerName(el);
    if (name) node.name = name;
    this.created();
    return node;
  }
}

function clampSize(v: number): number {
  return r2(clamp(v, 1, MAX_COORD));
}

/** Convierte el texto de un SVG en un frame con vectores editables; lanza `SvgImportError` (causa sin prefijo). */
export function svgToNode(text: string, options: SvgImportOptions = {}): SvgImportResult {
  const root = parseSvgXml(text);
  const conv = new Converter(root);
  const rootEs = conv.rootStyle(root);

  const vb = parseViewBox(root.attrs.viewBox);
  const positive = (v: number | null) => (v !== null && v > 0 ? v : null);
  let W = positive(parseLength(root.attrs.width));
  let H = positive(parseLength(root.attrs.height));
  if (vb) {
    if (W === null && H === null) {
      W = vb[2];
      H = vb[3];
    } else if (W === null) W = (H! * vb[2]) / vb[3];
    else if (H === null) H = (W * vb[3]) / vb[2];
  }
  const ctm = vb && W !== null && H !== null ? viewBoxMatrix(vb, W, H, root.attrs.preserveAspectRatio) : IDENTITY;
  let children = rootEs.display ? conv.children(root, { ctm, style: rootEs.style, useDepth: 0, chain: [root] }) : [];
  if (children.length === 0) throw new SvgImportError("no tiene nada que importar");

  let width: number, height: number;
  if (W !== null && H !== null) {
    width = W;
    height = H;
  } else {
    const content = unionBoxes(children.map(nodeBox)) ?? { x: 0, y: 0, w: 100, h: 100 };
    if (W === null && H === null) {
      // Sin tamaño ni viewBox: la caja del contenido, empezando en (0, 0).
      if (content.x !== 0 || content.y !== 0) {
        const dx = -content.x, dy = -content.y;
        children = children.map((n) => ({ ...n, x: r2((n.x ?? 0) + dx), y: r2((n.y ?? 0) + dy) }));
      }
      width = content.w;
      height = content.h;
    } else {
      width = W ?? content.x + content.w;
      height = H ?? content.y + content.h;
    }
  }
  // El frame raíz también cuenta como capa.
  conv.nodes += 1;
  if (conv.nodes > MAX_SVG_NODES) {
    throw new SvgImportError(`crearía ${formatCount(conv.nodes)} capas (máx. ${formatCount(MAX_SVG_NODES)})`);
  }
  if (conv.points > MAX_SVG_POINTS) {
    throw new SvgImportError(`tiene ${formatCount(conv.points)} puntos (máx. ${formatCount(MAX_SVG_POINTS)})`);
  }

  const title = root.children.find((c) => c.name === "title")?.text;
  const name = oneLine(options.name ?? "", NAME_MAX) || (title ? oneLine(title, NAME_MAX) : "") || "SVG";
  const finite = (v: number | undefined) => (typeof v === "number" && Number.isFinite(v) ? clamp(v, -MAX_COORD, MAX_COORD) : 0);
  const node: NodeInput = {
    type: "frame",
    name,
    x: r2(finite(options.x)),
    y: r2(finite(options.y)),
    width: clampSize(width),
    height: clampSize(height),
    clip: true,
    children,
  };
  // La opacidad del viewport compone todos los hijos juntos, también donde se solapan.
  if (rootEs.opacity < 1) node.opacity = r3(rootEs.opacity);
  return { node, warnings: warningsOf(conv.c), stats: { nodes: conv.nodes, points: conv.points, skipped: conv.skipped } };
}

/** Op `insert` del frame importado (un lote, un ⌘Z) en `parent` (o la raíz de la página con `null`). */
export function svgImportOp(text: string, options: SvgImportOptions, parent: string | null): { op: Op; warnings: string[] } {
  const { node, warnings } = svgToNode(text, options);
  return { op: { op: "insert", parent, node }, warnings };
}
