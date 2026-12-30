import { outputScale, type ExportSize } from "../../core/export/batch.ts";
import { AGENT_CAPTURE_LIMITS, CAPTURE_LIMITS } from "../../core/agents/toolLimits.ts";
import { measureCaptureLayout, type CaptureLayoutEntry } from "./captureLayout.ts";
import { pageById, pageOf } from "../../core/model/pages.ts";
import { rotatedAabb, type Mat2 } from "../../core/model/transform.ts";
import { EXPORT_MIME, type RasterFormat, type JavDocument } from "../../core/model/types.ts";
import { resolveColor } from "../../core/render/resolve.ts";
import { waitForIcons } from "../lib/canvasIcons.ts";
import { materialize, withMaterialized } from "../lib/canvasMount.ts";
import { STAGE_ATTR, STAGE_WORLD_ATTR, STAGE_MISSING_ATTR } from "../lib/captureStage.ts";
import { linearMatrixOf, linearOfTransform, worldEl } from "../lib/dom.ts";
import { bisectLayer, budgetOverride, LAYER_ELEMENT_BUDGET, planLayers, SINGLE_PASS_MAX, splitWindow, type LayerItem } from "./captureLayers.ts";
import { combinedCaptureWarnings, EXPAND_CAPPED, isolatedCaptureWarnings, scrollHiddenWarnings, type CaptureRootStyle } from "./captureWarnings.ts";
import { syncDocumentFonts, waitForFonts } from "./fonts.ts";
import { handoffRoot } from "./handoffCapture.ts";
import type { JavNode } from "../../core/model/types.ts";
import { rasterCanvas as toCanvas, rasterPng as toPng, canvasPngBlob, paintRasterLayer, releaseCanvas } from "./rasterize.ts";
import { selectionRasterCanvas, SelectionRasterUnsupportedError, yieldCapture, type SelectionRasterOptions, type SheetSource } from "./selectionRaster.ts";
import { SelectionCaptureCache } from "./selectionCaptureCache.ts";
import type { CaptureTimings } from "./sendDiagnostics.ts";
import { EXPAND_CAP, expandClone, hiddenScrolls } from "./scrollExpand.ts";
import { useEditor } from "../state/store.ts";

/** Estilo de los nodos con fusión dentro de `root` (el estilo de nodo va en línea: no recorre todo el árbol). */
function blendedStyles(root: HTMLElement): CaptureRootStyle[] {
  return [...root.querySelectorAll<HTMLElement>('[style*="mix-blend-mode"]')].map((el) => {
    const cs = getComputedStyle(el);
    return { backdropFilter: cs.backdropFilter, webkitBackdropFilter: cs.getPropertyValue("-webkit-backdrop-filter"), mixBlendMode: cs.mixBlendMode };
  });
}

/** Margen máximo de contexto (px de canvas), lado máximo de la imagen (px) y peso máximo de un adjunto. */
export const MAX_CONTEXT = CAPTURE_LIMITS.maxContext;
export const MAX_SIDE = CAPTURE_LIMITS.maxSide;
export const MAX_BYTES = 5 * 1024 * 1024;

/** Petición del servidor (`{ type: "screenshot", reqId, id?, page, scale, context }` sin `type`/`reqId`). */
export interface ScreenshotRequest {
  handoff?: boolean;
  viewportWidth?: number;
  progress?: (stage:string)=>void;
  /** Nodo a capturar. Sin id se captura la página entera (unión de sus raíces, sin contexto). */
  id?: string;
  /** Página donde vive el nodo o página a capturar; puede no ser la visible. */
  page?: string;
  scale?: unknown;
  context?: unknown;
  /**
   * Despliega los frames con scroll del nodo (spec 017 · D10). Solo vale `true`: el servidor lo manda únicamente
   * con `id` y `context` 0 y avisa él mismo (`EXPAND_IGNORED`) si se pidió fuera de eso.
   */
  expand?: unknown;
  /** Formato de la imagen (spec 027 · D3): `png` (por defecto), `jpeg` o `webp`; cualquier otro valor, `png`. */
  format?: unknown;
  /** Lado máximo pedido (solo `jav_screenshot`): entre `AGENT_CAPTURE_LIMITS.minSide` y `MAX_SIDE`; otro valor, `MAX_SIDE`. */
  maxSide?: unknown;
  /** Solo `true`: devuelve `layout` con las capas medidas bajo el nodo (con `id` y sin `expand`). */
  layout?: unknown;
}

/** Formato pedido, o PNG si no es uno que sepa codificar la captura. */
const shotFormat = (f: unknown): RasterFormat => (f === "jpeg" || f === "webp" ? f : "png");

export interface ScreenshotResult {
  /** Imagen (`mimeType`) en base64, sin el prefijo `data:`. */
  data: string;
  /** `image/png`, `image/jpeg` o `image/webp`. */
  mimeType: string;
  width: number;
  height: number;
  context: number;
  /** Posición y tamaño del nodo dentro de la imagen (px de imagen). Ausente al capturar una página. */
  nodeRect?: { x: number; y: number; width: number; height: number };
  /** Escala usada de verdad: menor que la pedida si la imagen pasaba de MAX_SIDE. */
  scale: number;
  /** Tamaño en el lienzo, sin el redondeo de una captura reducida. */
  source?: { width: number; height: number };
  warnings?: string[];
  /** Capas medidas bajo el nodo capturado (px de imagen); solo si se pidió `layout`. */
  layout?: CaptureLayoutEntry[];
}

export interface CaptureBlob {
  blob: Blob;
  width: number;
  height: number;
}

// ── Escenario fuera de pantalla ─────────────────────────────────────────────
// `useEditor().stage` ({ pageId, nonce }) lo pinta `CaptureStage`; aquí solo se activa y se limpia.

/** Un solo montaje a la vez: las capturas de otras páginas se encolan. */
let stageQueue: Promise<unknown> = Promise.resolve();

/**
 * Un frame, o 50 ms si no llega: en un documento oculto (ventana tapada, pestaña de fondo) no hay frames y el montaje
 * del escenario no debe quedarse esperando. Medir fuerza el layout igualmente.
 */
export const captureFrame = (signal?: AbortSignal) => new Promise<void>((r, reject) => {
  signal?.throwIfAborted();
  const done = () => {
    clearTimeout(timer);
    cancelAnimationFrame(raf);
    signal?.removeEventListener("abort", done);
    if (signal?.aborted) reject(signal.reason);
    else r();
  };
  const timer = setTimeout(done, 50);
  const raf = requestAnimationFrame(done);
  signal?.addEventListener("abort", done, { once: true });
});

/** Monta `pageId` fuera de pantalla, espera a que pinte y ejecuta `fn` con su mundo; luego lo desmonta. */
export function withStage<T>(pageId: string, pageName: string, fn: (world: HTMLElement) => Promise<T>, signal?: AbortSignal, root?: JavNode): Promise<T> {
  const run = async () => {
    signal?.throwIfAborted();
    // La revisión puede haber cambiado mientras llegaba el snapshot o se liberaba la cola.
    // En Inicio no hay un Canvas que mantenga las fuentes del documento sincronizadas.
    const doc = useEditor.getState().doc;
    if (doc && document.querySelector("[data-jav-capture-only]")) syncDocumentFonts(doc);
    useEditor.getState().setStage(pageId, root);
    const n = useEditor.getState().stage?.nonce ?? 0;
    const release = () => {
      const current = useEditor.getState().stage;
      if (current?.pageId === pageId && current.nonce === n) useEditor.getState().setStage(null);
    };
    signal?.addEventListener("abort", release, { once: true });
    let cancelWork: (() => void) | undefined;
    try {
      const deadline = performance.now() + 3000;
      let host: HTMLElement | null = null;
      while (!(host = document.querySelector<HTMLElement>(`[${STAGE_ATTR}][data-page="${CSS.escape(pageId)}"][data-nonce="${n}"]`))) {
        signal?.throwIfAborted();
        if (performance.now() > deadline) throw new Error(`no se pudo montar la página «${pageName}» para capturarla`);
        await captureFrame(signal);
      }
      if (host.hasAttribute(STAGE_MISSING_ATTR)) throw new Error(`la página «${pageName}» ya no existe en el documento`);
      // Dos frames: React confirma el árbol y el navegador calcula el layout antes de medir.
      await captureFrame(signal);
      await captureFrame(signal);
      const world = host.querySelector<HTMLElement>(`[${STAGE_WORLD_ATTR}]`);
      if (!world) throw new Error(`no se pudo montar la página «${pageName}» para capturarla`);
      signal?.throwIfAborted();
      if (!signal) return await fn(world);
      // Un raster o una fuente pueden no resolver: abortar debe liberar también la cola, no solo el DOM.
      const cancelled = new Promise<never>((_, reject) => {
        cancelWork = () => reject(signal.reason);
        signal.addEventListener("abort", cancelWork, { once: true });
      });
      return await Promise.race([fn(world), cancelled]);
    } finally {
      if (cancelWork) signal?.removeEventListener("abort", cancelWork);
      signal?.removeEventListener("abort", release);
      release();
    }
  };
  const p = stageQueue.then(run, run);
  stageQueue = p.catch(() => undefined);
  return p;
}

const clampContext = (c: unknown) => (typeof c === "number" && Number.isFinite(c) ? Math.min(Math.max(Math.round(c), 0), MAX_CONTEXT) : 0);
const clampScale = (s: unknown) => (typeof s === "number" && Number.isFinite(s) ? Math.min(Math.max(s, 0.25), 3) : 1);
const clampMaxSide = (s: unknown) => (typeof s === "number" && Number.isFinite(s) ? Math.min(Math.max(Math.round(s), AGENT_CAPTURE_LIMITS.minSide), MAX_SIDE) : MAX_SIDE);

/** Reduce la escala para que ningún lado de la imagen pase de MAX_SIDE. */
function fitScale(width: number, height: number, requested: number | ExportSize, maxSide: number = MAX_SIDE) {
  const scale = typeof requested === "number" ? requested : outputScale(requested, width, height);
  const side = Math.max(width, height) * scale;
  return side > maxSide ? maxSide / Math.max(width, height) : scale;
}

type WorldRect = { x: number; y: number; w: number; h: number };

/**
 * Escala del mundo leída de su `transform` computado (la cámara del store puede ir un frame atrasada).
 * No se mide sobre un nodo: uno girado daría un zoom falso. Sin `transform` (el mundo del escenario), 1.
 */
function zoomOf(world: HTMLElement) {
  const transform = getComputedStyle(world).transform;
  if (!transform || transform === "none") return 1;
  const [a, b] = linearOfTransform(transform);
  const measured = Math.hypot(a, b);
  return measured > 0 && Number.isFinite(measured) ? measured : useEditor.getState().camera.zoom || 1;
}

const isIdentity = (m: Mat2) => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1;

/** Caja visual (AABB) de una caja w×h con la matriz lineal acumulada `m`; `null` sin transformación. */
function visualSize(m: Mat2, w: number, h: number): { w: number; h: number } | null {
  if (isIdentity(m)) return null;
  const aabb = rotatedAabb(w, h, (Math.atan2(m[1], m[0]) * 180) / Math.PI);
  return { w: Math.max(1, Math.round(aabb.w)), h: Math.max(1, Math.round(aabb.h)) };
}

const visible = (el: Element): el is HTMLElement => el instanceof HTMLElement && el.getClientRects().length > 0 && el.offsetWidth > 0 && el.offsetHeight > 0;

function worldMapper(world: HTMLElement, zoom: number) {
  const origin = world.getBoundingClientRect();
  return (r: DOMRect): WorldRect => ({ x: (r.left - origin.left) / zoom, y: (r.top - origin.top) / zoom, w: r.width / zoom, h: r.height / zoom });
}

/** Fondo de la captura: el de la página indicada (si lo tiene); si no, el del editor. */
function canvasBackground(pageId: string | undefined) {
  const doc = useEditor.getState().doc;
  const page = doc && pageId ? pageById(doc, pageId) : undefined;
  const own = doc && page ? resolveColor(doc, page.background) : undefined;
  return own ?? (getComputedStyle(document.documentElement).getPropertyValue("--color-canvas").trim() || "#101014");
}

function offscreenHost() {
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-100000px;top:0;pointer-events:none";
  host.setAttribute("aria-hidden", "true");
  document.body.appendChild(host);
  return host;
}

/** Quita el resaltado de agente y cualquier animación/transición de una copia. */
function* motionTargets(root: HTMLElement) {
  root.querySelectorAll("[data-jav-code-runtime]").forEach(el => el.remove());
  yield root;
  yield* root.querySelectorAll<HTMLElement>("*");
}

function freezeElement(el: HTMLElement) {
  el.classList.remove("jav-flash");
  el.style.animation = "none";
  el.style.transition = "none";
}

function stripMotion(root: HTMLElement) {
  for (const el of motionTargets(root)) freezeElement(el);
}

const base64 = (url: string) => url.slice(url.indexOf(",") + 1);

type EncodeOptions = { pixelRatio: number; width: number; height: number; canvasWidth?: number; canvasHeight?: number; backgroundColor?: string; cacheBust: boolean };

/** Las descargas con tamaño explícito redondean a píxeles y conservan un mínimo de 1 por lado. */
function exportCanvasSize(size: number | ExportSize, width: number, height: number, scale: number) {
  if (typeof size === "number") return undefined;
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  // Los rasterizadores multiplican por pixelRatio y el lienzo trunca a entero.
  return { w, h, canvasWidth: (w + 1e-7) / scale, canvasHeight: (h + 1e-7) / scale };
}

/**
 * Codifica `target` como data URL a partir del lienzo canónico.
 * JPEG no tiene alfa: sin fondo propio se pinta sobre blanco (si no, lo transparente saldría negro).
 */
async function encode(target: HTMLElement, opts: EncodeOptions, format: RasterFormat, signal?: AbortSignal): Promise<string> {
  const canvas = await toCanvas(target, format === "jpeg" ? { ...opts, backgroundColor: opts.backgroundColor ?? "#ffffff" } : opts, signal);
  try {
    return encodeCanvas(canvas, format);
  } finally {
    releaseCanvas(canvas);
  }
}

/**
 * Captura rápida (docs/perf/S1-CAPTURE.md): hojas de estilo compartidas en vez de copiar el estilo calculado de cada
 * elemento, que era ~70 % del tiempo de una página grande. Contenido que no admite (controles vivos, canvas, shadow
 * DOM, `<use>` externos, `@import`) o un SVG que el navegador no decodifica vuelven al camino canónico.
 */
/** QA: `localStorage["jav.captureFast"] = "off"` fuerza el camino canónico (las pruebas de tramos lo ejercitan). */
function fastCapture(): boolean {
  try {
    return globalThis.localStorage?.getItem("jav.captureFast") !== "off";
  } catch {
    return true;
  }
}

export const fastCaptureFallback = (error: unknown) => error instanceof SelectionRasterUnsupportedError || isRasterFailure(error);

function warnFallback(error: unknown) {
  console.warn(`[jav] captura rápida → camino canónico: ${error instanceof Error ? error.message : "el navegador no decodificó la imagen"}`);
}

async function encodeFast(target: HTMLElement, opts: EncodeOptions, format: RasterFormat, signal?: AbortSignal): Promise<string> {
  if (!fastCapture()) return encode(target, opts, format, signal);
  let canvas: HTMLCanvasElement;
  try {
    canvas = await selectionRasterCanvas(target, { ...(format === "jpeg" ? { ...opts, backgroundColor: opts.backgroundColor ?? "#ffffff" } : opts), signal });
  } catch (error) {
    // Cancelada: nunca un segundo render por el camino canónico.
    signal?.throwIfAborted();
    if (!fastCaptureFallback(error)) throw error;
    warnFallback(error);
    return encode(target, opts, format, signal);
  }
  try {
    return encodeCanvas(canvas, format);
  } finally {
    releaseCanvas(canvas);
  }
}

/** Lienzo ya pintado → data URL en `format` (PNG como `toPng`; JPEG y WebP a 0,92). */
function encodeCanvas(canvas: HTMLCanvasElement, format: RasterFormat): string {
  if (format === "png") return canvas.toDataURL();
  const url = canvas.toDataURL(EXPORT_MIME[format], 0.92);
  // Un navegador sin codificador WebP devuelve PNG: mejor fallar que mentir con el tipo.
  if (!url.startsWith(`data:${EXPORT_MIME[format]}`)) throw new Error(`este navegador no sabe codificar ${format.toUpperCase()}`);
  return url;
}

function base64ToBlob(data: string): Blob {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: "image/png" });
}

/**
 * Fuentes (las de los textos de `root`, como mucho 3 s; después, la reserva) e iconos listos antes de
 * capturar; devuelve el aviso si algún icono no llegó a tiempo.
 */
async function settle(root: HTMLElement, label: string, strict = false): Promise<string | null> {
  const [fontsReady, iconsReady] = await Promise.all([waitForFonts(root, 3000), waitForIcons(root)]);
  if (strict && !fontsReady) return "No se confirmó la carga de las fuentes de la referencia.";
  if (iconsReady) return null;
  const warning = "algunos iconos no terminaron de cargar a tiempo (4 s) y pueden faltar en la captura";
  console.warn(`[jav] captura de ${label}: ${warning}`);
  return warning;
}

/**
 * Nodo aislado en el origen (context = 0). Con `expand`, los frames con scroll del clon se despliegan y el
 * tamaño se mide tras el relayout, recortado a `EXPAND_CAP` por eje (`capped`).
 */
async function captureNode(el: HTMLElement, scale: number | ExportSize, expand = false, format: RasterFormat = "png", maxSide: number = MAX_SIDE, signal?: AbortSignal): Promise<ScreenshotResult & { capped?: boolean }> {
  const m = linearMatrixOf(el);
  const own = { w: el.offsetWidth, h: el.offsetHeight };
  // Copia fuera de pantalla en el origen: el original depende de su posición en el canvas y del
  // layout del padre (fill), así que se fija el tamaño medido.
  const host = offscreenHost();
  const clone = el.cloneNode(true) as HTMLElement;
  host.style.color = getComputedStyle(el).color;
  stripMotion(clone);
  Object.assign(clone.style, { position: "relative", left: "0", top: "0", margin: "0", width: `${own.w}px`, height: `${own.h}px`, flex: "none" });
  let target = clone;
  if (!isIdentity(m)) {
    // Girado o volteado (también por un ancestro): el clon lleva la matriz acumulada y va centrado en
    // una caja del tamaño de su AABB (se fija tras medir, abajo), para que no se recorte.
    Object.assign(clone.style, { position: "absolute", transform: `matrix(${m[0]}, ${m[1]}, ${m[2]}, ${m[3]}, 0, 0)`, transformOrigin: "50% 50%" });
    target = document.createElement("div");
    target.style.cssText = "position:relative;overflow:hidden";
    target.appendChild(clone);
  }
  host.appendChild(target);
  try {
    let capped = false;
    if (expand && expandClone(clone).changed) {
      // Leer `offset*` fuerza el relayout con los patches ya puestos.
      const mw = clone.offsetWidth;
      const mh = clone.offsetHeight;
      capped = mw > EXPAND_CAP || mh > EXPAND_CAP;
      own.w = Math.max(1, Math.min(mw, EXPAND_CAP));
      own.h = Math.max(1, Math.min(mh, EXPAND_CAP));
    }
    const visual = visualSize(m, own.w, own.h);
    const width = visual?.w ?? own.w;
    const height = visual?.h ?? own.h;
    if (visual) {
      Object.assign(clone.style, { left: `${(width - own.w) / 2}px`, top: `${(height - own.h) / 2}px` });
      Object.assign(target.style, { width: `${width}px`, height: `${height}px` });
    }
    const s = fitScale(width, height, scale, maxSide);
    const explicit = exportCanvasSize(scale, width, height, s);
    const url = await encodeFast(target, { pixelRatio: s, width, height, ...explicit, cacheBust: true }, format, signal);
    const w = explicit?.w ?? Math.round(width * s);
    const h = explicit?.h ?? Math.round(height * s);
    return { data: base64(url), mimeType: EXPORT_MIME[format], width: w, height: h, context: 0, nodeRect: { x: 0, y: 0, width: w, height: h }, scale: s, source: { width, height }, ...(capped ? { capped } : {}) };
  } finally {
    host.remove();
  }
}

/**
 * Región del mundo (px de canvas) con el fondo del lienzo: se clonan los nodos de primer nivel
 * que la cortan y se desplazan en un host fuera de pantalla. No depende del zoom ni de la UI.
 *
 * Una región con muchos elementos (una página de 50k nodos) no cabe en un solo SVG de html-to-image: cada elemento
 * lleva todo su estilo computado (~14 KB) y el navegador no decodifica la imagen (rechaza con un `Event`). Entonces se
 * pinta por tramos de raíces consecutivas (`captureLayers.ts`), cada uno con la misma geometría y opciones que la
 * pasada única. Cada tramo se dibuja sobre los píxeles ya pintados en el lienzo de salida.
 */
async function captureRegion(world: HTMLElement, zoom: number, region: WorldRect, scale: number | ExportSize, background: string, format: RasterFormat = "png", signal?: AbortSignal, maxSide: number = MAX_SIDE) {
  const { canvas, scale: actualScale } = await regionCanvas(world, zoom, region, scale, background, signal, maxSide);
  const { width, height } = canvas;
  try {
    return { data: base64(encodeCanvas(canvas, format)), mimeType: EXPORT_MIME[format], width, height, scale: actualScale, source: { width: region.w, height: region.h } };
  } finally {
    releaseCanvas(canvas);
  }
}

async function regionCanvas(world: HTMLElement, zoom: number, region: WorldRect, scale: number | ExportSize, background: string, signal?: AbortSignal, maxSide: number = MAX_SIDE, fast = fastCapture(), timing?: CaptureTimings, stylesRead?: SelectionRasterOptions["stylesRead"]) {
  signal?.throwIfAborted();
  const toWorld = worldMapper(world, zoom);
  const s = fitScale(region.w, region.h, scale, maxSide);
  const explicit = exportCanvasSize(scale, region.w, region.h, s);
  // Los clones conservan el color heredado del diseño, no el tema del chrome que rodea al host.
  const color = getComputedStyle(world).color;
  const roots: HTMLElement[] = [];
  for (const child of world.children) {
    if (!visible(child)) continue;
    const b = toWorld(child.getBoundingClientRect());
    if (b.x >= region.x + region.w || b.x + b.w <= region.x || b.y >= region.y + region.h || b.y + b.h <= region.y) continue;
    roots.push(child);
  }
  const clones: HTMLElement[] = [];
  let slice = performance.now(), count = 0;
  for (const child of roots) {
    signal?.throwIfAborted();
    const clone = child.cloneNode(true) as HTMLElement;
    if (!timing) stripMotion(clone);
    else for (const el of motionTargets(clone)) {
      freezeElement(el);
      if (++count % 128 === 0 && performance.now() - slice >= 8) {
        await yieldCapture(signal);
        slice = performance.now();
      }
    }
    clones.push(clone);
  }
  const host = offscreenHost();
  const abort = () => host.remove();
  signal?.addEventListener("abort", abort, { once: true });
  const stage = (roots: readonly HTMLElement[], first = true) => {
    const box = document.createElement("div");
    box.style.cssText = `position:relative;overflow:hidden;width:${region.w}px;height:${region.h}px;background:${first ? background : "transparent"}`;
    box.style.color = color;
    const layer = document.createElement("div");
    layer.style.cssText = `position:absolute;left:0;top:0;transform:translate(${-region.x}px, ${-region.y}px);transform-origin:0 0`;
    for (const r of roots) layer.appendChild(r);
    box.appendChild(layer);
    host.replaceChildren(box);
    return box;
  };
  try {
    if (fast) {
      try {
        const canvas = await selectionRasterCanvas(stage(clones), { pixelRatio: s, width: region.w, height: region.h, ...explicit, backgroundColor: background, cacheBust: true, signal, stylesRead, selectionFonts: !!timing, cooperative: !!timing && count >= 512 });
        if (signal?.aborted) { releaseCanvas(canvas); signal.throwIfAborted(); }
        return { canvas, scale: s };
      } catch (error) {
        signal?.throwIfAborted();
        // Controles vivos, hojas opacas, referencias SVG externas o un SVG que no decodifica: camino canónico (por tramos).
        if (!fastCaptureFallback(error)) throw error;
        warnFallback(error);
      }
    }
    if (timing) timing.fallback = true;
    const items = clones.map(layerItemOf);
    const budget = layerBudget();
    const plan = planLayers(items, budget, budget < LAYER_ELEMENT_BUDGET ? budget : SINGLE_PASS_MAX);
    let canvas: HTMLCanvasElement | null = null;
    if (plan.length <= 1) {
      // Lo de siempre: un solo SVG. Si el navegador no lo puede decodificar, se reintenta por tramos.
      try {
        canvas = await toCanvas(stage(clones), { pixelRatio: s, width: region.w, height: region.h, ...explicit, backgroundColor: background, cacheBust: true, selectionFonts: !!timing }, signal);
      } catch (err) {
        const halves = isRasterFailure(err) ? bisectLayer([0, clones.length], splitWindow(items)) : null;
        if (!halves) throw rasterError(err, region, s, items);
        plan.splice(0, plan.length, ...halves);
      }
    }
    canvas ??= await paintLayers(clones, items, plan, stage, region, s, background, signal, !!timing, explicit);
    // Tamaño real del lienzo (html-to-image trunca `región × escala`), no el redondeado.
    return { canvas, scale: s };
  } finally {
    signal?.removeEventListener("abort", abort);
    host.remove();
  }
}

const PAINT_ORDER_STYLES = '[style*="mix-blend-mode"], [style*="backdrop-filter"], [style*="z-index"]';

/**
 * Peso y dependencias de pintura de una raíz clonada (el estilo de nodo va en línea). `isolation: isolate` en un
 * ancestro dentro de la raíz (o en la raíz, para sus descendientes) encierra la fusión y el `z-index`.
 */
function layerItemOf(root: HTMLElement): LayerItem {
  let readsBackdrop = false;
  let paintsAbove = false;
  const contained = (el: HTMLElement) => {
    for (let p = el === root ? null : el.parentElement; p; p = p.parentElement) {
      if (p.style.isolation === "isolate") return true;
      if (p === root) break;
    }
    return false;
  };
  for (const el of [root, ...root.querySelectorAll<HTMLElement>(PAINT_ORDER_STYLES)]) {
    const st = el.style;
    const blend = !!st.mixBlendMode && st.mixBlendMode !== "normal";
    const backdrop = [st.backdropFilter, st.getPropertyValue("-webkit-backdrop-filter")].some((v) => !!v && v !== "none");
    const z = Number.parseFloat(st.zIndex);
    if (!blend && !backdrop && !(z < 0) && !(z > 0)) continue;
    if (contained(el)) continue;
    if (blend || backdrop || z < 0) readsBackdrop = true;
    if (z > 0) paintsAbove = true;
  }
  return { weight: 1 + root.getElementsByTagName("*").length, readsBackdrop, paintsAbove };
}

/** Tope de elementos por tramo; QA puede bajarlo para comparar tramos con una sola pasada. */
function layerBudget(): number {
  try {
    return budgetOverride(localStorage.getItem("jav.captureLayerBudget"));
  } catch {
    return LAYER_ELEMENT_BUDGET;
  }
}

/** html-to-image rechaza con el `Event` de error de la imagen intermedia cuando el navegador no la decodifica. */
const isRasterFailure = (err: unknown) => typeof Event !== "undefined" && err instanceof Event;

function rasterError(err: unknown, region: WorldRect, s: number, items: readonly LayerItem[]): unknown {
  if (!isRasterFailure(err)) return err;
  const elements = items.reduce((n, it) => n + it.weight, 0);
  const size = `${Math.trunc(region.w * s)}×${Math.trunc(region.h * s)} px`;
  return new Error(`el navegador no pudo rasterizar la captura (${size}, ${elements} elementos que no se pueden separar en tramos); captura un área o un nodo más pequeño`);
}

/**
 * Mantener la misma caja CSS que en una sola pasada. Ajustar su altura tras truncar los píxeles
 * desplazaba la escena a escalas fraccionarias. Las dependencias del fondo se pintan juntas en
 * el primer tramo según splitWindow.
 */
async function paintLayers(
  clones: readonly HTMLElement[],
  items: readonly LayerItem[],
  plan: readonly [number, number][],
  stage: (roots: readonly HTMLElement[], first?: boolean) => HTMLElement,
  region: WorldRect,
  s: number,
  background: string,
  signal?: AbortSignal,
  selectionFonts = false,
  explicit?: ReturnType<typeof exportCanvasSize>,
): Promise<HTMLCanvasElement> {
  const opts = { pixelRatio: s, width: region.w, height: region.h, ...explicit, cacheBust: true, selectionFonts };
  const bounds = splitWindow(items);
  const queue = [...plan];
  let canvas: HTMLCanvasElement | null = null;
  try {
    while (queue.length) {
      signal?.throwIfAborted();
      const range = queue.shift()!;
      const layer = stage(clones.slice(range[0], range[1]), !canvas);
      try {
        if (canvas) await paintRasterLayer(canvas, layer, opts, signal);
        else canvas = await toCanvas(layer, { ...opts, backgroundColor: background }, signal);
      } catch (err) {
        signal?.throwIfAborted();
        const halves = isRasterFailure(err) ? bisectLayer(range, bounds) : null;
        if (!halves) throw rasterError(err, region, s, items.slice(range[0], range[1]));
        queue.unshift(...halves);
      }
    }
    if (!canvas) throw new Error("no hay nada que capturar en la región");
    return canvas;
  } catch (error) {
    if (canvas) releaseCanvas(canvas);
    throw error;
  }
}

/** Nodo con `context` px de canvas alrededor, tal como se ve en el lienzo. */
async function captureWithContext(el: HTMLElement, world: HTMLElement, context: number, scale: number | ExportSize, background: string, format: RasterFormat, signal?: AbortSignal, maxSide: number = MAX_SIDE): Promise<ScreenshotResult> {
  const zoom = zoomOf(world);
  const node = worldMapper(world, zoom)(el.getBoundingClientRect());
  // Girado: la región y `nodeRect` son su AABB (la esquina ya la da `getBoundingClientRect`).
  const visual = visualSize(linearMatrixOf(el), el.offsetWidth, el.offsetHeight);
  const w = visual?.w ?? el.offsetWidth;
  const h = visual?.h ?? el.offsetHeight;
  const shot = await captureRegion(world, zoom, { x: node.x - context, y: node.y - context, w: w + 2 * context, h: h + 2 * context }, scale, background, format, signal, maxSide);
  const c = Math.round(context * shot.scale);
  return { ...shot, context, nodeRect: { x: c, y: c, width: Math.round(w * shot.scale), height: Math.round(h * shot.scale) } };
}

/** Página entera: unión de sus raíces visibles, sin contexto. */
async function capturePage(world: HTMLElement, pageName: string, scale: number | ExportSize, background: string, format: RasterFormat, signal?: AbortSignal, maxSide: number = MAX_SIDE): Promise<ScreenshotResult> {
  const roots = [...world.children].filter(visible);
  if (!roots.length) throw new Error(`la página «${pageName}» no tiene nada visible que capturar`);
  const zoom = zoomOf(world);
  const toWorld = worldMapper(world, zoom);
  const rects = roots.map((r) => toWorld(r.getBoundingClientRect()));
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const region = { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
  const shot = await captureRegion(world, zoom, region, scale, background, format, signal, maxSide);
  return { ...shot, context: 0 };
}

function nodeIn(world: HTMLElement, id: string) {
  const el = world.querySelector<HTMLElement>(`[data-jav-id="${CSS.escape(id)}"]`);
  const box = el ? `caja ${el.offsetWidth}×${el.offsetHeight}, ${el.getClientRects().length} rectángulos` : "";
  if (el && !visible(el)) {
    // Sin caja en todo el documento (el marco del editor no se pinta: pestaña o panel del IDE sin mostrar) no es que
    // el nodo esté oculto: se dice tal cual para no mandar a nadie a «mostrar» una capa que ya está visible.
    if (!document.documentElement.getClientRects().length || !innerWidth || !innerHeight) {
      throw new Error(`el editor no se está pintando ahora (vista ${innerWidth}×${innerHeight}${document.visibilityState === "hidden" ? ", oculta" : ""}); no se puede capturar "${id}" hasta que se muestre`);
    }
    throw new Error(`el nodo "${id}" está oculto o no tiene tamaño; muéstralo antes de capturarlo (${box})`);
  }
  return el;
}

/** ¿La página está montada en el lienzo visible? Los ids son globales: basta con su primera raíz. */
function isVisiblePage(world: HTMLElement | null, rootIds: string[]) {
  return !!world && rootIds.length > 0 && !!world.querySelector(`:scope > [data-jav-id="${CSS.escape(rootIds[0])}"]`);
}

/**
 * Captura PNG (o JPEG/WebP con `format`) para `jav_screenshot`, `jav_export_image` y las descargas. Con `id`, el nodo (y `context` px de canvas alrededor, 0–800);
 * sin `id`, la página `page` entera. Si el nodo o la página no es la visible, se monta en
 * `CaptureStage` fuera de pantalla, sin mover la vista de la persona. Sin overlays ni cursores.
 */
export async function screenshot(req: ScreenshotRequest, signal?: AbortSignal, outputSize?: ExportSize): Promise<ScreenshotResult> {
  signal?.throwIfAborted();
  const scale = outputSize ?? clampScale(req.scale);
  const context = clampContext(req.context);
  const format = shotFormat(req.format);
  const maxSide = clampMaxSide(req.maxSide);
  const doc = useEditor.getState().doc;
  const page = doc && req.page ? pageById(doc, req.page) : undefined;
  const pageName = page?.name ?? req.page ?? "activa";
  const world = worldEl();
  if (!world && !document.querySelector("[data-jav-capture-only]")) throw new Error("El editor aún no está listo para capturar.");
  const id = typeof req.id === "string" && req.id ? req.id : undefined;
  // El servidor solo lo manda con id y context 0; aquí se exige también, por si acaso.
  const expand = req.expand === true && !!id && context === 0;
  // La página se decide aquí (no por el DOM): la del nodo, la pedida o la activa.
  const background = canvasBackground(id && doc ? pageOf(doc, id)?.id : (page?.id ?? useEditor.getState().pageId));

  const run = async (w: HTMLElement): Promise<ScreenshotResult> => {
    if (id) {
      const el = nodeIn(w, id);
      if (!el) throw new Error(`el nodo "${id}" no está renderizado en el editor`);
      // Con contexto entran también los vecinos: se espera a todo el mundo.
      req.progress?.("recursos");
      const warning = await settle(context > 0 ? w : el, `"${id}"`, req.handoff);
      signal?.throwIfAborted();
      req.progress?.("raster");
      const { capped, ...shot }: ScreenshotResult & { capped?: boolean } = await (context > 0 ? captureWithContext(el, w, context, scale, background, format, signal, maxSide) : captureNode(el, scale, expand, format, maxSide, signal));
      // Medido en el original (su sitio del lienzo); con `expand` el clon se relayouta y las cajas ya no valen.
      if (req.layout === true && !expand && shot.nodeRect) shot.layout = measureCaptureLayout(el, shot.nodeRect);
      // Solo el nodo suelto pierde lo que hay detrás (sondeo T2 de la spec 012).
      const cs = context > 0 ? null : getComputedStyle(el);
      const fx = cs ? isolatedCaptureWarnings({ backdropFilter: cs.backdropFilter, webkitBackdropFilter: cs.getPropertyValue("-webkit-backdrop-filter"), mixBlendMode: cs.mixBlendMode }) : combinedCaptureWarnings(blendedStyles(w));
      // Sin `expand`, los frames con scroll salen en su inicio: se dice cuánto queda fuera (medido en el original).
      const scroll = expand ? (capped ? [EXPAND_CAPPED] : []) : scrollHiddenWarnings(hiddenScrolls(el));
      const warnings = [...(warning ? [warning] : []), ...fx, ...scroll];
      if (warnings.length) shot.warnings = warnings;
      return shot;
    }
    const warning = await settle(w, `la página «${pageName}»`);
    const shot = await capturePage(w, pageName, scale, background, format, signal, maxSide);
    const warnings = [...(warning ? [warning] : []), ...combinedCaptureWarnings(blendedStyles(w)), ...scrollHiddenWarnings(hiddenScrolls(w))];
    if (warnings.length) shot.warnings = warnings;
    return shot;
  };

  // El lienzo desmonta las raíces lejanas (culling): antes de leer el DOM se monta lo que la captura necesita y se
  // suelta al terminar, también si falla. Las otras páginas siguen por `CaptureStage`, que las pinta enteras.
  const activePage = useEditor.getState().pageId;
  if (req.handoff && id && doc && page) {
    return withStage(page.id, page.name, run, signal, handoffRoot(doc, page.id, id, req.viewportWidth));
  }
  if (id) {
    const owner = doc ? (pageOf(doc, id) ?? pageOf(doc, id.split("/")[0]!))?.id : undefined;
    if (world && (owner === activePage || nodeIn(world, id))) {
      const shot = await captureOnCanvas(id, context, run, signal);
      if (shot) return shot;
    }
  } else if (world && (!req.page || req.page === activePage || isVisiblePage(world, page?.children.map((n) => n.id) ?? []))) {
    return withMaterialized({ full: true }, () => {
      const w = worldEl();
      if (!w) throw new Error("no hay ninguna página abierta en el editor");
      return run(w);
    }, signal);
  }
  // En Inicio todavía no existe un mundo interactivo. La captura explícita de
  // la página activa usa el mismo escenario temporal que las demás páginas.
  if (!page) throw new Error(id ? `el nodo "${id}" no está renderizado en el editor` : `la página «${pageName}» no existe en el documento`);
  if (!page.children.length) throw new Error(`la página «${page.name}» está vacía; no hay nada que capturar`);
  return withStage(page.id, page.name, run, signal);
}

/**
 * Captura de un nodo de la página visible: monta su raíz y, con contexto, lo que corta la región alrededor.
 * `null` si el nodo no llega a estar en el lienzo (otra página: lo pinta `CaptureStage`).
 */
async function captureOnCanvas(id: string, context: number, run: (w: HTMLElement) => Promise<ScreenshotResult>, signal?: AbortSignal): Promise<ScreenshotResult | null> {
  const release = await materialize({ ids: [id] }, signal);
  try {
    const w = worldEl();
    const el = w ? nodeIn(w, id) : null;
    if (!w || !el) return null;
    if (context <= 0) return await run(w);
    const zoom = zoomOf(w);
    const node = worldMapper(w, zoom)(el.getBoundingClientRect());
    const region = { x: node.x - context, y: node.y - context, w: node.w + 2 * context, h: node.h + 2 * context };
    return await withMaterialized({ region }, () => run(worldEl() ?? w), signal);
  } finally {
    release();
  }
}

/** Escala por defecto de las capturas del chat: nítida en pantallas retina, sin pasar de 2. */
const chatScale = () => Math.min(2, Math.max(1, window.devicePixelRatio || 1));

/** Reduce la escala hasta que el PNG quepa en MAX_BYTES. */
async function fitBytes(render: (scale: number) => Promise<{ data: string; width: number; height: number; scale: number }>, scale: number): Promise<CaptureBlob> {
  let s = scale;
  for (let attempt = 0; attempt < 6; attempt++) {
    const shot = await render(s);
    const blob = base64ToBlob(shot.data);
    if (blob.size <= MAX_BYTES) return { blob, width: shot.width, height: shot.height };
    s = shot.scale * Math.sqrt(MAX_BYTES / blob.size) * 0.9;
    if (s < 0.1) break;
  }
  throw new Error("la captura pesa más de 5 MB incluso reducida; captura un área más pequeña");
}

/**
 * Lo que se ve ahora de la página activa (tamaño del viewport del lienzo, con fondo y retícula),
 * sin overlays de selección, guías ni cursores de agentes.
 */
export async function captureViewport(): Promise<CaptureBlob> {
  const world = worldEl();
  const viewport = world?.parentElement;
  if (!world || !viewport) throw new Error("no hay ninguna página abierta en el editor");
  const vr = viewport.getBoundingClientRect();
  const width = Math.round(vr.width);
  const height = Math.round(vr.height);
  if (!width || !height) throw new Error("el lienzo no tiene tamaño; no hay nada que capturar");
  // Lo que corta el viewport ya está montado (el culling solo quita lo que pinta fuera); se pide igual para que una
  // raíz no se desmonte a mitad de la captura si la cámara se mueve.
  const { camera } = useEditor.getState();
  const z = camera.zoom || 1;
  const release = await materialize({ region: { x: -camera.x / z, y: -camera.y / z, w: width / z, h: height / z } });
  try {
    return await viewportShot(world, viewport, vr, width, height);
  } finally {
    release();
  }
}

async function viewportShot(world: HTMLElement, viewport: HTMLElement, vr: DOMRect, width: number, height: number): Promise<CaptureBlob> {
  await settle(world, "el lienzo");

  const render = async (scale: number) => {
    const s = fitScale(width, height, scale);
    const vs = getComputedStyle(viewport);
    const host = offscreenHost();
    const box = document.createElement("div");
    Object.assign(box.style, {
      position: "relative",
      overflow: "hidden",
      width: `${width}px`,
      height: `${height}px`,
      backgroundColor: vs.backgroundColor,
      backgroundImage: vs.backgroundImage,
      backgroundSize: vs.backgroundSize,
      backgroundPosition: vs.backgroundPosition,
      color: getComputedStyle(world).color,
    });
    const layer = document.createElement("div");
    // Misma transformación que el mundo (cámara), relativa al viewport.
    layer.style.cssText = `position:absolute;left:${world.offsetLeft}px;top:${world.offsetTop}px;transform:${getComputedStyle(world).transform};transform-origin:0 0`;
    for (const child of world.children) {
      if (!visible(child)) continue;
      const r = child.getBoundingClientRect();
      if (r.right <= vr.left || r.left >= vr.right || r.bottom <= vr.top || r.top >= vr.bottom) continue;
      const clone = child.cloneNode(true) as HTMLElement;
      stripMotion(clone);
      layer.appendChild(clone);
    }
    box.appendChild(layer);
    host.appendChild(box);
    try {
      const url = await toPng(box, { pixelRatio: s, width, height, backgroundColor: vs.backgroundColor, cacheBust: true });
      return { data: base64(url), mimeType: EXPORT_MIME.png, width: Math.round(width * s), height: Math.round(height * s), scale: s };
    } finally {
      host.remove();
    }
  };
  return fitBytes(render, chatScale());
}

/** Cada nodo seleccionado (en la página activa) como PNG, en el orden de la selección. */
export async function captureSelection(): Promise<(CaptureBlob & { id: string })[]> {
  const world = worldEl();
  const ids = useEditor.getState().selection;
  if (!world || !ids.length) throw new Error("no hay nada seleccionado que capturar");
  const out: (CaptureBlob & { id: string })[] = [];
  // Con la captura pedida, el lienzo enseña solo lo confirmado (sin borradores de agentes) hasta terminar.
  return withMaterialized({ ids }, async () => {
    for (const id of ids) {
      const el = nodeIn(worldEl() ?? world, id);
      if (!el) throw new Error(`el nodo "${id}" no está renderizado en el editor`);
      await settle(el, `"${id}"`);
      out.push({ id, ...(await fitBytes((s) => captureNode(el, s), chatScale())) });
    }
    return out;
  });
}

// ── Captura de la selección al enviar (spec 022 · D6) ───────────────────────

/** Margen (px de canvas) alrededor de la caja común y lado máximo de la imagen (px). */
export const SELECTION_MARGIN = 16;
export const SELECTION_MAX_SIDE = 1600;

/** Caja común de `rects` con `margin` alrededor (puro); `null` sin cajas con tamaño. */
export function selectionRegion(rects: readonly WorldRect[], margin = SELECTION_MARGIN): WorldRect | null {
  const boxes = rects.filter((r) => r.w > 0 && r.h > 0 && [r.x, r.y, r.w, r.h].every(Number.isFinite));
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((r) => r.x)) - margin;
  const y = Math.min(...boxes.map((r) => r.y)) - margin;
  const right = Math.max(...boxes.map((r) => r.x + r.w)) + margin;
  const bottom = Math.max(...boxes.map((r) => r.y + r.h)) + margin;
  return { x, y, w: right - x, h: bottom - y };
}

/** Escala para que el lado mayor de `region` no pase de `maxSide` px (puro). */
export function selectionScale(region: Pick<WorldRect, "w" | "h">, base: number, maxSide = SELECTION_MAX_SIDE): number {
  const side = Math.max(region.w, region.h);
  return side * base > maxSide ? maxSide / side : base;
}

/** Contexto de la captura fijado antes de cualquier carga diferida. */
export interface SelectionCaptureTarget {
  docId: string;
  doc: JavDocument;
  pageId: string;
  selection: readonly string[];
}

const selectionCache = new SelectionCaptureCache();

/** PNG de la región seleccionada con vecinos, fondo y margen; máx. 1600 px y 5 MB, sin alterar exportaciones. */
export async function captureSelectionContext(signal?: AbortSignal, target?: SelectionCaptureTarget, report?: (timing: CaptureTimings) => void): Promise<CaptureBlob> {
  const { draftView, selection } = useEditor.getState();
  if (!draftView) return captureCommittedSelection(signal, target, report);
  // Un borrador puede estar moviendo la selección: se retira antes de medir y no vuelve hasta acabar.
  return withMaterialized({ ids: target?.selection ?? selection }, () => captureCommittedSelection(signal, target, report), signal);
}

async function captureCommittedSelection(signal?: AbortSignal, target?: SelectionCaptureTarget, report?: (timing: CaptureTimings) => void): Promise<CaptureBlob> {
  const started = performance.now();
  const timing: CaptureTimings = { prepareMs: 0, resourcesMs: 0, rasterMs: 0, encodeMs: 0, reused: false, fallback: false };
  signal?.throwIfAborted();
  const world = worldEl();
  const { selection, doc, pageId, docId } = target ?? useEditor.getState();
  if (!world || !doc || !selection.length) throw new Error("no hay nada seleccionado que capturar");
  const assertCurrent = () => {
    signal?.throwIfAborted();
    const current = useEditor.getState();
    if (current.docId !== docId || current.pageId !== pageId || current.doc !== doc) throw new Error("El documento cambió durante la captura de la selección");
  };
  assertCurrent();
  const els = selection.flatMap((id) => {
    if (pageOf(doc, id)?.id !== pageId) return [];
    const el = world.querySelector<HTMLElement>(`[data-jav-id="${CSS.escape(id)}"]`);
    return el && visible(el) ? [el] : [];
  });
  if (!els.length) throw new Error("la selección no se ve en la página activa");
  const zoom = zoomOf(world);
  const toWorld = worldMapper(world, zoom);
  // `getBoundingClientRect` ya da la caja visual de un nodo girado.
  const region = selectionRegion(els.map((el) => toWorld(el.getBoundingClientRect())));
  if (!region) throw new Error("la selección no tiene tamaño; no hay nada que capturar");
  // Entran también los vecinos que cortan la caja: se montan y se espera a todo el mundo.
  return withMaterialized({ region }, async () => {
    assertCurrent();
    const w = worldEl() ?? world;
    const background = canvasBackground(pageId);
    let scale = selectionScale(region, chatScale());
    const fast = fastCapture();
    const state = useEditor.getState();
    const eligible = fast && !state.editingText && !Object.keys(state.patches).length;
    const visual = { snapshot: doc, world: w, key: JSON.stringify([docId, pageId, selection, region, scale, background]) };
    const cached = eligible && selectionCache.read(visual);
    timing.prepareMs = performance.now() - started;
    if (cached) {
      timing.reused = true;
      report?.(timing);
      return cached;
    }
    const wait = performance.now();
    const warning = await settle(w, "la selección", true);
    timing.resourcesMs = performance.now() - wait;
    assertCurrent();
    const arming = performance.now();
    const finish = eligible && !warning ? selectionCache.begin(visual) : undefined;
    timing.prepareMs += performance.now() - arming;
    let styles: readonly SheetSource[] | undefined;
    let result: CaptureBlob | undefined;
    try {
      for (let attempt = 0; attempt < 6; attempt++) {
        assertCurrent();
        const raster = performance.now();
        const shot = await regionCanvas(w, zoomOf(w), region, scale, background, signal, MAX_SIDE, fast, timing, sheets => { styles = sheets; });
        timing.rasterMs += performance.now() - raster;
        const { width, height } = shot.canvas;
        let blob: Blob;
        const encode = performance.now();
        try {
          assertCurrent();
          blob = await canvasPngBlob(shot.canvas, signal);
        } finally {
          timing.encodeMs += performance.now() - encode;
          releaseCanvas(shot.canvas);
        }
        assertCurrent();
        if (blob.size <= MAX_BYTES) {
          result = { blob, width, height };
          return result;
        }
        scale = shot.scale * Math.sqrt(MAX_BYTES / blob.size) * 0.9;
        if (scale < 0.1) break;
      }
      throw new Error("la captura pesa más de 5 MB incluso reducida; captura un área más pequeña");
    } finally {
      const closing = performance.now();
      finish?.(timing.fallback || signal?.aborted ? undefined : result, styles);
      timing.prepareMs += performance.now() - closing;
      report?.(timing);
    }
  }, signal);
}
