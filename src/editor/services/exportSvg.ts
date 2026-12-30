import { cssItems, rangeCovers, svgDocument, svgGradient, svgImage, svgTag, svgTextCodes, xml, type SvgFontFace } from "../../core/export/svg.ts";
import { outputDimensions, type ExportSize, type FileTarget } from "../../core/export/batch.ts";
import { pageById } from "../../core/model/pages.ts";
import { resolveColor } from "../../core/render/resolve.ts";
import { linearMatrixOf } from "../lib/dom.ts";
import { waitForIcons } from "../lib/canvasIcons.ts";
import { useEditor } from "../state/store.ts";
import { waitForFonts } from "./fonts.ts";
import { screenshot, withStage } from "./screenshot.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
const MAX_ELEMENTS = 6000;
const MAX_TEXT = 24_000;
const MAX_RESOURCE_BYTES = 20 * 1024 * 1024;
const FONT_MIMES = { woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf" } as const;
const passiveImage = /^data:image\/(?:png|jpeg|gif|webp|avif|bmp);base64,[A-Za-z0-9+/]+={0,2}$/i;
const cssUrl = /^url\((?:"([^"]*)"|'([^']*)'|([^)]*))\)$/;
const number = (v: string) => Number.parseFloat(v) || 0;
const visible = (el: HTMLElement) => el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible";

function handled<T>(promise: Promise<T>) {
  // Otra capa puede fallar antes de que esta llegue al Promise.all.
  void promise.catch(() => {});
  return promise;
}

type Box = { x: number; y: number; width: number; height: number };
type Scene = { box: Box; body: string; fonts: SvgFontFace[]; warnings: string[] };

class UnsupportedSvg extends Error {}

async function resource(url: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (url.startsWith("data:")) {
    const data = /^data:([a-z0-9/+.-]+);base64,([A-Za-z0-9+/]+=*)$/i.exec(url);
    if (!data || data[2]!.length * 3 / 4 > MAX_RESOURCE_BYTES) throw new UnsupportedSvg("recurso incrustado inválido o demasiado grande");
    return new Blob([Uint8Array.from(atob(data[2]!), c => c.charCodeAt(0))], { type: data[1] });
  }
  const resolved = new URL(url, location.href);
  if (resolved.origin !== location.origin) throw new UnsupportedSvg("recurso de origen externo");
  const response = await fetch(resolved, { signal, credentials: "same-origin", redirect: "error" }).catch(() => {
    signal.throwIfAborted();
    throw new UnsupportedSvg("no se pudo cargar un recurso de la capa");
  });
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > MAX_RESOURCE_BYTES) throw new UnsupportedSvg("recurso inaccesible o demasiado grande");
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_RESOURCE_BYTES) throw new UnsupportedSvg("recurso demasiado grande");
      chunks.push(new Uint8Array(value));
    }
  } finally {
    await reader.cancel();
  }
  return new Blob(chunks, { type: response.headers.get("content-type") ?? "" });
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function embeddedFonts(families: Set<string>, content: string, signal: AbortSignal): Promise<SvgFontFace[]> {
  if (!families.size) return [];
  // Solo los alfabetos y estilos que el dibujo usa: una fuente entera (cirílico, griego…) pesaba más que el propio SVG.
  const used = svgTextCodes(content), italic = /font-style="(?:italic|oblique)/.test(content);
  const faces: { face: SvgFontFace; url: string; mime: string }[] = [];
  const upright = new Set<string>();
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const rule of rules) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const family = rule.style.getPropertyValue("font-family").replace(/^['"]|['"]$/g, "");
      if (!families.has(family.toLowerCase()) || !/^[A-Za-z0-9 ._-]{1,64}$/.test(family)) continue;
      const slanted = /^(?:italic|oblique)/.test(rule.style.getPropertyValue("font-style"));
      if (!slanted) upright.add(family.toLowerCase());
      if (!rangeCovers(rule.style.getPropertyValue("unicode-range"), used)) continue;
      const source = /url\(\s*(['"]?)(.*?)\1\s*\)\s*format\(\s*['"]?(woff2?|truetype|opentype)/i.exec(rule.style.getPropertyValue("src"));
      if (!source) continue;
      const kind = source[3] === "truetype" ? "ttf" : source[3] === "opentype" ? "otf" : source[3] as "woff" | "woff2";
      faces.push({ face: { family, data: "", weight: rule.style.getPropertyValue("font-weight") || "normal",
        style: rule.style.getPropertyValue("font-style") || "normal", unicodeRange: rule.style.getPropertyValue("unicode-range") },
      url: new URL(source[2]!, sheet.href ?? location.href).href, mime: FONT_MIMES[kind] });
    }
  }
  const loaded: SvgFontFace[] = [];
  let bytes = 0;
  for (const { face, url, mime } of faces) {
    // Sin cursiva en el dibujo sobra la cara cursiva, salvo que la familia no tenga otra: el navegador pinta con ella.
    if (!italic && /^(?:italic|oblique)/.test(face.style ?? "") && upright.has(face.family.toLowerCase())) continue;
    try {
      const blob = await resource(url, signal);
      bytes += blob.size;
      if (bytes > MAX_RESOURCE_BYTES) throw new UnsupportedSvg("las fuentes superan el tamaño admitido");
      loaded.push({ ...face, data: await dataUrl(blob.slice(0, blob.size, mime)) });
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof UnsupportedSvg && bytes > MAX_RESOURCE_BYTES) throw error;
    }
  }
  return loaded;
}

function roundedPath(w: number, h: number, corners: string[], inset = 0) {
  const radii = corners.map(s => {
    const [x, y = x] = s.split(" ");
    return [Math.max(0, (x?.endsWith("%") ? number(x) * w / 100 : number(x ?? "")) - inset),
      Math.max(0, (y?.endsWith("%") ? number(y) * h / 100 : number(y ?? "")) - inset)];
  });
  const [[ax, ay], [bx, by], [cx, cy], [dx, dy]] = radii as [[number, number], [number, number], [number, number], [number, number]];
  const right = w - inset, bottom = h - inset;
  const factor = Math.min(1, (w - 2 * inset) / (ax + bx || 1), (w - 2 * inset) / (cx + dx || 1),
    (h - 2 * inset) / (ay + dy || 1), (h - 2 * inset) / (by + cy || 1));
  const [a, b, c, d, e, f, g, i] = [ax, ay, bx, by, cx, cy, dx, dy].map(r => Math.max(0, r * factor)) as [number, number, number, number, number, number, number, number];
  return `M${inset + a},${inset} H${right - c} A${c},${d} 0 0 1 ${right},${inset + d} V${bottom - f} A${e},${f} 0 0 1 ${right - e},${bottom} H${inset + g} A${g},${i} 0 0 1 ${inset},${bottom - i} V${inset + b} A${a},${b} 0 0 1 ${inset + a},${inset} Z`;
}

function cssPath(value: string) {
  const path = /^path\((?:(evenodd|nonzero),\s*)?["'](.*)["']\)$/.exec(value);
  if (!path) throw new UnsupportedSvg("recorte CSS especial");
  return svgTag("path", { d: path[2], "clip-rule": path[1] });
}

function angularPaint(css: string, width: number, height: number) {
  const match = /^conic-gradient\((.*)\)$/.exec(css);
  if (!match) return null;
  const [head, ...rest] = cssItems(match[1]!);
  const geometry = /^(?:from (-?[\d.]+)deg)?(?:\s*at ([\d.]+)% ([\d.]+)%)?$/.exec(head!);
  const stops = geometry ? rest : [head!, ...rest];
  const scale = Math.min(2, 1600 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(width * scale));
  canvas.height = Math.max(1, Math.ceil(height * scale));
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const gradient = ctx.createConicGradient((Number(geometry?.[1] ?? 0) - 90) * Math.PI / 180,
      canvas.width * (Number(geometry?.[2] ?? 50) / 100), canvas.height * (Number(geometry?.[3] ?? 50) / 100));
    for (const [i, stop] of stops.entries()) {
      const point = /^(.*?)(?:\s+([\d.]+)(%|deg))?$/.exec(stop);
      if (!point?.[1]) return null;
      const offset = point[2] === undefined ? i / (stops.length - 1) : Number(point[2]) / (point[3] === "deg" ? 360 : 100);
      gradient.addColorStop(offset, point[1]);
    }
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return svgImage(canvas.toDataURL(), 0, 0, width, height);
  } catch {
    return null;
  } finally {
    canvas.width = canvas.height = 0;
  }
}

function svgChild(el: Element, color: string, family: (value: string) => string, id: (value: string) => string): string {
  if (el.hasAttribute("data-jav-hit")) return "";
  if (el.namespaceURI !== SVG_NS || !["svg", "g", "path", "line", "circle", "ellipse", "polyline", "polygon", "rect", "defs", "text", "textPath"].includes(el.localName)) {
    throw new UnsupportedSvg("elemento SVG interno no admitido");
  }
  const attrs = Object.fromEntries([...el.attributes].map(a => [a.name, a.value === "currentColor" ? color : a.value]));
  if (attrs.id) attrs.id = id(attrs.id);
  if (attrs.href?.startsWith("#")) attrs.href = "#" + id(attrs.href.slice(1));
  if (attrs["font-family"]) attrs["font-family"] = family(attrs["font-family"]);
  if (el.localName === "svg") {
    attrs.width = String(el.clientWidth || attrs.width);
    attrs.height = String(el.clientHeight || attrs.height);
    // Las vistas de trazados dejan sobresalir su borde hasta el recorte de la capa.
    if (el instanceof SVGSVGElement && el.style.getPropertyValue("overflow") === "visible") attrs.overflow = "visible";
  }
  const body = [...el.childNodes].map(child => child instanceof Element ? svgChild(child, color, family, id) : xml(child.textContent ?? "")).join("");
  return svgTag(el.localName, attrs, body || undefined);
}

function textMarkup(el: HTMLElement, cs: CSSStyleDeclaration, rect: DOMRect, family: string) {
  const textHost = el.firstElementChild instanceof HTMLElement ? el.firstElementChild : el;
  if (textHost !== el && getComputedStyle(textHost).webkitLineClamp !== "none") throw new UnsupportedSvg("texto truncado");
  const text = textHost.firstChild;
  if (!(text instanceof Text) || !text.length) return "";
  if (text.length > MAX_TEXT || cs.textTransform !== "none" || cs.direction !== "ltr") throw new UnsupportedSvg("composición de texto especial");
  const metrics = document.createElement("canvas").getContext("2d");
  if (!metrics) throw new UnsupportedSvg("no se pudo medir el texto");
  metrics.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const ascent = metrics.measureText("Hg").fontBoundingBoxAscent;
  const range = document.createRange();
  const lines: { value: string; x: number; top: number }[] = [];
  // Justificado, el navegador reparte el espacio entre palabras: cada una conserva su posición medida.
  const justified = cs.textAlign === "justify";
  const parts = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text.data);
  for (const { segment, index } of parts) {
    if (/\r|\n/.test(segment)) continue;
    range.setStart(text, index);
    range.setEnd(text, index + segment.length);
    const box = range.getBoundingClientRect();
    const line = lines.at(-1);
    if (line && Math.abs(line.top - box.top) < 0.1 && !(justified && /\s$/.test(line.value) && /\S/.test(segment))) line.value += segment;
    else lines.push({ value: segment, top: box.top, x: box.left });
  }
  return svgTag("text", { fill: cs.color, "font-family": family, "font-size": number(cs.fontSize), "font-weight": cs.fontWeight,
    "font-style": cs.fontStyle, "letter-spacing": number(cs.letterSpacing), "text-decoration": cs.textDecorationLine },
  lines.map(line => svgTag("tspan", { x: line.x - rect.left, y: line.top - rect.top + ascent }, xml(line.value))).join(""));
}

const position = (v: string, space: number) => v.endsWith("%") ? number(v) / 100 * space : number(v);
async function paintImage(url: string, size: string, offset: string, width: number, height: number, signal: AbortSignal) {
  const blob = passiveImage.test(url) ? null : await resource(url, signal);
  const href = blob ? await dataUrl(blob) : url;
  if (!passiveImage.test(href)) throw new UnsupportedSvg("imagen en un formato que requiere rasterización");
  let w: number, h: number;
  if (size === "cover" || size === "contain" || /auto/.test(size)) {
    const bitmap = await createImageBitmap(blob ?? await resource(href, signal));
    try {
      const factor = size === "cover" ? Math.max(width / bitmap.width, height / bitmap.height) : Math.min(width / bitmap.width, height / bitmap.height);
      w = bitmap.width * factor;
      h = bitmap.height * factor;
    } finally { bitmap.close(); }
    if (size.includes("auto") && size !== "auto") throw new UnsupportedSvg("tamaño de imagen especial");
  } else {
    const [sx, sy = sx] = size.split(" ");
    w = position(sx!, width); h = position(sy!, height);
  }
  const [px, py = "50%"] = offset.split(" ");
  return svgImage(href, position(px!, width - w), position(py, height - h), w, h);
}

async function inspectScene(world: HTMLElement, target: FileTarget, signal: AbortSignal): Promise<Scene> {
  const roots = target.id ? [world.querySelector<HTMLElement>(`[data-jav-id="${CSS.escape(target.id)}"]`)] : [...world.children];
  const elements = roots.filter((el): el is HTMLElement => el instanceof HTMLElement && visible(el));
  if (!elements.length) throw new Error("No hay capas visibles para exportar");
  const [fontReady, iconsReady] = await Promise.all([waitForFonts(world, 3000), waitForIcons(world)]);
  signal.throwIfAborted();
  const warnings = [...(!fontReady ? ["No se confirmó la carga de todas las fuentes."] : []), ...(!iconsReady ? ["Algunos iconos siguen cargando."] : [])];
  const bounds = elements.map(el => el.getBoundingClientRect());
  const x = Math.min(...bounds.map(r => r.left)), y = Math.min(...bounds.map(r => r.top));
  const box = { x: 0, y: 0, width: Math.max(...bounds.map(r => r.right)) - x, height: Math.max(...bounds.map(r => r.bottom)) - y };
  const all = new Set<HTMLElement>();
  for (const root of elements) {
    all.add(root);
    for (const child of root.querySelectorAll<HTMLElement>("[data-jav-id], [data-jav-paint]")) all.add(child);
    for (let parent = root.parentElement; parent && parent !== world; parent = parent.parentElement) all.add(parent);
  }
  if (all.size > MAX_ELEMENTS) throw new UnsupportedSvg("la escena supera el límite de capas vectoriales");
  const rootTransforms = new Map(elements.map(el => [el, linearMatrixOf(el)]));
  const saved = new Map<HTMLElement, { value: string; priority: string; matrix: string; origin: string }>();
  for (const el of all) {
    const style = getComputedStyle(el);
    if (style.transform === "none") continue;
    saved.set(el, { value: el.style.transform, priority: el.style.getPropertyPriority("transform"), matrix: style.transform, origin: style.transformOrigin });
  }

  const defs: string[] = [];
  const families = new Set<string>();
  const primaryFamilies = new Set<string>();
  let imageQueue = Promise.resolve();
  let imageBytes = 0;
  const imageWork = new AbortController();
  const imageSignal = AbortSignal.any([signal, imageWork.signal]);
  let serial = 0;
  const nextId = () => `jav-${++serial}`;
  const family = (value: string) => {
    const names = cssItems(value).map(n => n.replace(/^['"]|['"]$/g, ""));
    const first = names[0];
    if (first) primaryFamilies.add(first.toLowerCase());
    for (const name of names) families.add(name.toLowerCase());
    return names.map(n => n.includes(" ") ? `"${n}"` : n).join(", ");
  };
  const clip = (shape: string) => {
    const id = nextId();
    defs.push(svgTag("clipPath", { id }, shape));
    return `url(#${id})`;
  };

  async function render(el: HTMLElement, parent: { left: number; top: number }, rootIndex?: number): Promise<string> {
    if (!visible(el)) return "";
    const cs = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const w = rect.width, h = rect.height;
    if (cs.filter !== "none" || cs.backdropFilter !== "none" || cs.mixBlendMode !== "normal"
      || cs.backgroundBlendMode.split(",").some(mode => mode.trim() !== "normal") || cs.maskImage !== "none") throw new UnsupportedSvg("fusión, desenfoque o máscara avanzada");
    if (el.dataset.javType === "table" || el.querySelector(":scope > canvas, :scope > [data-jav-code-surface]")) throw new UnsupportedSvg("contenido interactivo o tabla");
    const corners = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius];
    const shape = svgTag("path", { d: roundedPath(w, h, corners) });
    const attrs: Record<string, string | number> = { opacity: cs.opacity };
    const own = saved.get(el);
    let tx = rect.left - parent.left, ty = rect.top - parent.top;
    let transform = "";
    if (rootIndex !== undefined) {
      const original = bounds[rootIndex]!;
      tx = original.left - x + (original.width - w) / 2;
      ty = original.top - y + (original.height - h) / 2;
      const [a, b, c, d] = rootTransforms.get(el)!;
      if (a !== 1 || b || c || d !== 1) transform = ` translate(${w / 2} ${h / 2}) matrix(${a} ${b} ${c} ${d} 0 0) translate(${-w / 2} ${-h / 2})`;
    } else if (own) {
      const [ox, oy] = own.origin.split(" ").map(number);
      transform = ` translate(${ox} ${oy}) ${own.matrix} translate(${-ox!} ${-oy!})`;
    }
    attrs.transform = `translate(${tx} ${ty})${transform}`;
    if (cs.clipPath !== "none") attrs["clip-path"] = clip(cssPath(cs.clipPath));

    const paint: Promise<string>[] = [];
    if (cs.backgroundColor !== "rgba(0, 0, 0, 0)") paint.push(Promise.resolve(svgTag("path", { d: roundedPath(w, h, corners), fill: cs.backgroundColor })));
    const images = cssItems(cs.backgroundImage), sizes = cssItems(cs.backgroundSize), positions = cssItems(cs.backgroundPosition);
    if (w > 0 && h > 0) images.forEach((image, i) => {
      if (image === "none") return;
      const id = nextId();
      const gradient = svgGradient(image, id, w, h);
      const foreground = cs.backgroundColor === "rgba(0, 0, 0, 0)" ? 0 : 1;
      if (gradient && sizes[i % sizes.length] === "auto") {
        defs.push(gradient);
        void paint.splice(foreground, 0, Promise.resolve(svgTag("path", { d: roundedPath(w, h, corners), fill: `url(#${id})` })));
      } else {
        const url = cssUrl.exec(image);
        if (url && cssItems(cs.backgroundRepeat)[i % cssItems(cs.backgroundRepeat).length] !== "no-repeat") throw new UnsupportedSvg("imagen repetida");
        const work = imageQueue.then(async () => {
          imageSignal.throwIfAborted();
          const raster = url
            ? await paintImage(url[1] ?? url[2] ?? url[3]!, sizes[i % sizes.length]!, positions[i % positions.length]!, w, h, imageSignal)
            : sizes[i % sizes.length] === "auto" && angularPaint(image, w, h);
          if (!raster) throw new UnsupportedSvg("repetición o pintura especial");
          imageBytes += raster.length;
          if (imageBytes > MAX_RESOURCE_BYTES) throw new UnsupportedSvg("los recursos incrustados superan el tamaño admitido");
          if (!url && !warnings.includes("Se incrustó una imagen ráster para representar el degradado angular.")) {
            warnings.push("Se incrustó una imagen ráster para representar el degradado angular.");
          }
          return raster;
        });
        imageQueue = work.then(() => {});
        void handled(imageQueue);
        void paint.splice(foreground, 0, handled(work));
      }
    });

    const stroke = cssItems(cs.boxShadow).reverse().map(shadow => {
      if (shadow === "none") return "";
      const parsed = /^(inset )?(.*?) (-?[\d.]+)px (-?[\d.]+)px ([\d.]+)px (-?[\d.]+)px(?: (inset))?$/.exec(shadow);
      if (!parsed || number(parsed[5]!) !== 0) throw new UnsupportedSvg("sombra difuminada");
      const [, inset, color, sx, sy, , spread, after] = parsed;
      const thickness = number(spread!) || Math.abs(number(sx!) + number(sy!));
      if (!thickness) return "";
      const inside = Boolean(inset || after);
      if (number(sx!) || number(sy!)) {
        if (!inside || number(spread!)) throw new UnsupportedSvg("borde exterior por lado");
        return svgTag("rect", { x: number(sx!) < 0 ? w - thickness : 0, y: number(sy!) < 0 ? h - thickness : 0,
          width: number(sx!) ? thickness : w, height: number(sy!) ? thickness : h, fill: color });
      }
      return svgTag("path", { d: roundedPath(w, h, corners, inside ? thickness / 2 : -thickness / 2), fill: "none", stroke: color, "stroke-width": thickness });
    }).join("");
    const border = ["top", "right", "bottom", "left"].map((side, i) => {
      const width = number(cs.getPropertyValue(`border-${side}-width`));
      if (!width) return "";
      const [x1, y1, x2, y2] = [[0, width / 2, w, width / 2], [w - width / 2, 0, w - width / 2, h],
        [0, h - width / 2, w, h - width / 2], [width / 2, 0, width / 2, h]][i]!;
      const kind = cs.getPropertyValue(`border-${side}-style`);
      return svgTag("line", { x1, y1, x2, y2, stroke: cs.getPropertyValue(`border-${side}-color`), "stroke-width": width,
        "stroke-dasharray": kind === "dashed" ? `${3 * width} ${2 * width}` : kind === "dotted" ? `0 ${2 * width}` : undefined,
        "stroke-linecap": kind === "dotted" ? "round" : undefined });
    }).join("");
    const outlineWidth = cs.outlineStyle === "none" ? 0 : number(cs.outlineWidth);
    const outline = outlineWidth ? svgTag("path", { d: roundedPath(w, h, corners, -number(cs.outlineOffset) - outlineWidth / 2),
      stroke: cs.outlineColor, fill: "none", "stroke-width": outlineWidth,
      "stroke-dasharray": cs.outlineStyle === "dotted" ? `0 ${2 * outlineWidth}` : cs.outlineStyle === "dashed" ? `${3 * outlineWidth} ${2 * outlineWidth}` : undefined,
      "stroke-linecap": cs.outlineStyle === "dotted" ? "round" : undefined }) : "";

    const color = cs.color;
    const text = el.dataset.javType === "text" ? textMarkup(el, cs, rect, family(cs.fontFamily)) : "";
    const innerClip = cs.overflowX !== "visible" || cs.overflowY !== "visible" ? clip(shape) : undefined;
    const paintClip = paint.length || border ? clip(shape) : undefined;
    const refs = new Map<string, string>();
    const id = (value: string) => {
      if (!refs.has(value)) refs.set(value, nextId());
      return refs.get(value)!;
    };
    const children = [...el.children].map(child => {
      if (child instanceof HTMLElement && (child.hasAttribute("data-jav-id") || child.hasAttribute("data-jav-paint"))) return handled(render(child, rect));
      if (child.namespaceURI === SVG_NS) return svgChild(child, color, family, id);
      if (el.dataset.javType === "text") return "";
      throw new UnsupportedSvg("contenido HTML sin equivalente vectorial");
    });
    const [paints, contents] = await Promise.all([Promise.all(paint), Promise.all(children)]);
    const background = paints.length || border ? svgTag("g", { "clip-path": paintClip }, paints.join("") + border) : "";
    return svgTag("g", attrs, background + stroke + outline + svgTag("g", { "clip-path": innerClip }, text + contents.join("")));
  }

  let rendering: Promise<string>[];
  try {
    for (const el of saved.keys()) el.style.setProperty("transform", "matrix(1, 0, 0, 1, 0, 0)", "important");
    rendering = elements.map((el, i) => render(el, { left: x, top: y }, i));
  } finally {
    for (const [el, old] of saved) el.style.setProperty("transform", old.value, old.priority);
  }
  let content: string;
  try { content = (await Promise.all(rendering)).join(""); }
  finally { imageWork.abort(); }
  const fonts = await embeddedFonts(families, content, signal);
  if ([...primaryFamilies].some(name => !fonts.some(face => face.family.toLowerCase() === name || name === "inter" && face.family.toLowerCase() === "inter variable"))) {
    warnings.push("Una o más fuentes no están disponibles para incrustar. El SVG usa una fuente de reserva.");
  }
  const doc = useEditor.getState().doc;
  const page = doc && pageById(doc, target.page);
  const canvas = getComputedStyle(document.documentElement).getPropertyValue("--color-canvas").trim();
  const background = !target.id ? svgTag("rect", { width: box.width, height: box.height,
    fill: (doc && page ? resolveColor(doc, page.background) : undefined) ?? (canvas || "#101014") }) : "";
  return { box, body: (defs.length ? svgTag("defs", {}, defs.join("")) : "") + background + content, fonts, warnings };
}

export async function exportSvg(target: FileTarget, size: ExportSize, signal: AbortSignal) {
  let scene: Scene;
  try {
    scene = await withStage(target.page, target.name, world => inspectScene(world, target, signal), signal);
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof UnsupportedSvg)) throw error;
    const shot = await screenshot({ id: target.id, page: target.page, format: "png" }, signal, size);
    const box = { x: 0, y: 0, width: shot.width / shot.scale, height: shot.height / shot.scale };
    scene = { box, fonts: [], body: svgImage(`data:image/png;base64,${shot.data}`, 0, 0, box.width, box.height),
      warnings: [`SVG con imagen ráster para conservar la apariencia: ${error.message}.`, ...(shot.warnings ?? [])] };
  }
  signal.throwIfAborted();
  const dimensions = outputDimensions(size, scene.box.width, scene.box.height);
  const warnings = [...scene.warnings, ...(dimensions.reduced ? ["Se redujo el tamaño a un máximo de 4000 px por lado."] : [])];
  return { text: svgDocument(scene.box, scene.body, { ...dimensions, fonts: scene.fonts, warnings }), warnings };
}
