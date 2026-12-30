import { getFontEmbedCSS } from "html-to-image";
import { embedImages } from "html-to-image/es/embed-images.js";
import { embedResources } from "html-to-image/es/embed-resources.js";
import { checkCanvasDimensions } from "html-to-image/es/util.js";
import { loadImage, releaseCanvas, releaseImage, selectionLayoutScale, type RasterOptions } from "./rasterize.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
const HTML_NS = "http://www.w3.org/1999/xhtml";
const MAX_STYLESHEET_CHARS = 2_000_000;
const UNSUPPORTED = "script,iframe,canvas,video,audio,input,textarea,select,object,embed";

export interface SelectionRasterOptions extends RasterOptions {
  signal?: AbortSignal;
  cooperative?: boolean;
  stylesRead?: (sheets: readonly SheetSource[]) => void;
}

/** Devuelve el control al bucle de eventos, también en ventanas sin rAF. */
export async function yieldCapture(signal?: AbortSignal) {
  signal?.throwIfAborted();
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  signal?.throwIfAborted();
}
export class SelectionRasterUnsupportedError extends Error {
  override name = "SelectionRasterUnsupportedError";
}

/** Libera al llamador al abortar; absorbe resultados tardíos sin permitir dibujar/subir después. */
function abortable<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    if (signal.aborted) cancel();
    else signal.addEventListener("abort", cancel, { once: true });
    work.then(
      value => { signal.removeEventListener("abort", cancel); if (signal.aborted) reject(signal.reason); else resolve(value); },
      error => { signal.removeEventListener("abort", cancel); reject(error); },
    );
  });
}

/** Solo herencia del contenedor: los descendientes conservan estilos inline y reglas compartidas. */
const INHERITED = [
  "color", "direction", "font-family", "font-size", "font-style", "font-weight", "font-stretch",
  "font-variant", "font-feature-settings", "font-variation-settings", "font-kerning", "font-optical-sizing",
  "letter-spacing", "line-height", "text-align", "text-indent", "text-transform", "text-rendering",
  "white-space", "word-spacing", "writing-mode", "-webkit-font-smoothing", "-webkit-text-size-adjust",
];

function mirrorTheme(source: Element, target: Element) {
  for (const attr of source.attributes) {
    if (attr.name === "class" || attr.name === "lang" || attr.name === "dir" || attr.name.startsWith("data-")) target.setAttribute(attr.name, attr.value);
  }
}

/** Las consultas de viewport se fijan al estado de la página, no al tamaño lógico de la imagen. */
function rulesText(rules: CSSRuleList): string {
  const result: string[] = [];
  for (const rule of Array.from(rules)) {
    if (rule.type === CSSRule.FONT_FACE_RULE) continue;
    if (rule instanceof CSSImportRule) {
      if (rule.media.length && !matchMedia(rule.media.mediaText).matches) continue;
      // Aplanarlo perdería layer/supports y la base de sus URLs; el camino canónico conserva ese contrato.
      throw new SelectionRasterUnsupportedError("La captura rápida requiere hojas sin @import activo");
    } else if (rule instanceof CSSMediaRule) {
      if (matchMedia(rule.conditionText).matches) result.push(rulesText(rule.cssRules));
    } else if (rule instanceof CSSStyleRule) {
      // CSSStyleRule también expone cssRules en navegadores con nesting: no perder sus declaraciones propias.
      const nested = "cssRules" in rule ? rule.cssRules : undefined;
      result.push(nested?.length ? `${rule.selectorText}{${rule.style.cssText}\n${rulesText(nested)}}` : rule.cssText);
    } else if ("cssRules" in rule && rule.type !== CSSRule.KEYFRAMES_RULE) {
      const group = rule as CSSGroupingRule;
      const prefix = group.cssText.slice(0, group.cssText.indexOf("{") + 1);
      result.push(`${prefix}${rulesText(group.cssRules)}}`);
    } else result.push(rule.cssText);
  }
  return result.join("\n");
}

export interface SheetSource { readonly text: string; readonly href: string | null }

/** Valida todas las hojas antes de clonar o iniciar recursos: un fallback no debe dejar descargas innecesarias. */
export function stylesheetSources(doc: Document, signal?: AbortSignal): SheetSource[] {
  const result: SheetSource[] = [];
  let length = 0;
  for (const sheet of Array.from(doc.styleSheets)) {
    signal?.throwIfAborted();
    if (sheet.disabled || (sheet.media.length && !matchMedia(sheet.media.mediaText).matches)) continue;
    let text: string;
    try { text = rulesText(sheet.cssRules); }
    catch (error) {
      if (error instanceof SelectionRasterUnsupportedError) throw error;
      throw new SelectionRasterUnsupportedError("La captura rápida no puede leer una hoja de estilos");
    }
    length += text.length;
    if (length > MAX_STYLESHEET_CHARS) throw new SelectionRasterUnsupportedError("Las hojas de estilo superan el límite de la captura rápida");
    result.push({ text, href: sheet.href });
  }
  return result;
}

async function sharedCss(sheets: readonly SheetSource[], cacheBust: boolean, signal?: AbortSignal): Promise<string> {
  const result: string[] = [];
  for (const sheet of sheets) {
    signal?.throwIfAborted();
    result.push(await abortable(embedResources(sheet.text, sheet.href, { cacheBust }), signal));
  }
  return result.join("\n");
}

/**
 * Captura rápida de una región Jav ya preparada: no modifica el DOM de entrada ni el serializador general.
 * Conserva las hojas compartidas completas, sin copiar cientos de estilos computados a cada elemento.
 * Controles vivos/canvas/iframes requieren el camino canónico; el llamador decide el fallback.
 */
export async function selectionRasterCanvas(node: HTMLElement, options: SelectionRasterOptions): Promise<HTMLCanvasElement> {
  const { signal } = options;
  const cacheBust = options.cacheBust ?? false;
  signal?.throwIfAborted();
  if (node.matches(UNSUPPORTED) || node.querySelector(UNSUPPORTED)) throw new SelectionRasterUnsupportedError("Contenido no admitido por la captura rápida");
  if (node.shadowRoot) throw new SelectionRasterUnsupportedError("La captura rápida no admite shadow DOM");
  for (const el of node.querySelectorAll("*")) {
    if (el.shadowRoot) throw new SelectionRasterUnsupportedError("La captura rápida no admite shadow DOM");
  }
  for (const use of Array.from(node.querySelectorAll("use"))) {
    const href = use.getAttribute("href") ?? use.getAttribute("xlink:href");
    if (!href?.startsWith("#") || (node.id !== href.slice(1) && !node.querySelector(`[id="${CSS.escape(href.slice(1))}"]`))) {
      throw new SelectionRasterUnsupportedError("El símbolo SVG depende de una definición externa a la captura");
    }
  }
  const doc = node.ownerDocument;
  const sheets = stylesheetSources(doc, signal);
  options.stylesRead?.(sheets);
  if (options.cooperative) await yieldCapture(signal);
  const clone = node.cloneNode(true) as HTMLElement;
  const inherited = getComputedStyle(node);
  for (const prop of INHERITED) clone.style.setProperty(prop, inherited.getPropertyValue(prop));
  const custom = Array.from(inherited).filter(prop => prop.startsWith("--")).map(prop => [prop, inherited.getPropertyValue(prop)] as const);
  const svg = doc.createElementNS(SVG_NS, "svg");
  const scale = selectionLayoutScale(options, inherited);
  const width = options.width * scale, height = options.height * scale;
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  mirrorTheme(doc.documentElement, svg);
  for (const [prop, value] of custom) svg.style.setProperty(prop, value);
  const foreign = doc.createElementNS(SVG_NS, "foreignObject");
  foreign.setAttribute("width", "100%"); foreign.setAttribute("height", "100%");
  const body = doc.createElementNS(HTML_NS, "body");
  mirrorTheme(doc.body, body);
  body.style.cssText = `margin:0!important;padding:0!important;position:static!important;width:${options.width}px!important;height:${options.height}px!important;overflow:hidden!important;background:transparent!important`;
  if (scale !== 1) body.style.zoom = String(scale);
  // No pasar signal a resourceToDataURL: esa librería convierte AbortError en una imagen vacía cacheada.
  // La espera sí se cancela; una descarga compartida tardía solo puede completar su caché, nunca la captura.
  // embedImages crea varias promesas por descendiente. Las regiones que solo
  // contienen texto y formas sin URL no necesitan recorrer ese árbol otra vez.
  const resources = 'img,image,[style*="url" i]';
  const needsImages = !options.cooperative || clone.matches(resources) || !!clone.querySelector(resources);
  const [css, fonts] = await abortable(Promise.all([
    sharedCss(sheets, cacheBust, signal), getFontEmbedCSS(node, { cacheBust }), needsImages ? embedImages(clone, { cacheBust }) : undefined,
  ]), signal);
  signal?.throwIfAborted();
  const style = doc.createElementNS(HTML_NS, "style");
  style.textContent = `${css}\n${fonts}`;
  body.append(style, clone); foreign.append(body); svg.append(foreign);
  if (options.cooperative) await yieldCapture(signal);
  const xml = new XMLSerializer().serializeToString(svg);
  signal?.throwIfAborted();
  // Una imagen que llega tras cancelar también se suelta: nadie la va a pintar.
  const loading = loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`);
  let image: HTMLImageElement;
  try {
    image = await abortable(loading, signal);
  } catch (error) {
    loading.then(releaseImage, () => {});
    throw error;
  }
  // Pintada o no, se suelta el documento interno del SVG y su decodificado (docs/perf/QUICKWINS.md · Q6); el lienzo,
  // solo si no se entrega.
  const canvas = doc.createElement("canvas");
  try {
    signal?.throwIfAborted();
    canvas.width = (options.canvasWidth ?? options.width) * options.pixelRatio;
    canvas.height = (options.canvasHeight ?? options.height) * options.pixelRatio;
    checkCanvasDimensions(canvas);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No se pudo preparar el lienzo de la captura");
    if (options.backgroundColor) { context.fillStyle = options.backgroundColor; context.fillRect(0, 0, canvas.width, canvas.height); }
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } catch (error) {
    releaseCanvas(canvas);
    throw error;
  } finally {
    releaseImage(image);
  }
}
