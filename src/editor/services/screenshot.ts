import { toCanvas, toPng } from "html-to-image";
import { pageById, pageOf } from "../../core/model/pages.ts";
import { rotatedAabb, type Mat2 } from "../../core/model/transform.ts";
import { EXPORT_MIME, type RasterFormat } from "../../core/model/types.ts";
import { resolveColor } from "../../core/render/resolve.ts";
import { waitForIcons } from "../lib/canvasIcons.ts";
import { linearMatrixOf, linearOfTransform, worldEl } from "../lib/dom.ts";
import { combinedCaptureWarnings, EXPAND_CAPPED, isolatedCaptureWarnings, scrollHiddenWarnings, type CaptureRootStyle } from "./captureWarnings.ts";
import { waitForFonts } from "./fonts.ts";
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
export const MAX_CONTEXT = 800;
export const MAX_SIDE = 4000;
export const MAX_BYTES = 5 * 1024 * 1024;

/** Petición del servidor (`{ type: "screenshot", reqId, id?, page, scale, context }` sin `type`/`reqId`). */
export interface ScreenshotRequest {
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
  /** Avisos de la captura (p. ej. iconos que no terminaron de cargar a tiempo). */
  warnings?: string[];
}

/** Captura lista para adjuntar al chat. */
export interface CaptureBlob {
  blob: Blob;
  width: number;
  height: number;
}

// ── Escenario fuera de pantalla ─────────────────────────────────────────────
// `useEditor().stage` ({ pageId, nonce }) lo pinta `CaptureStage`; aquí solo se activa y se limpia.

/** Atributos del host y del mundo que pinta `CaptureStage`. */
export const STAGE_ATTR = "data-jav-stage";
export const STAGE_WORLD_ATTR = "data-jav-stage-world";
export const STAGE_MISSING_ATTR = "data-jav-stage-missing";

/** Un solo montaje a la vez: las capturas de otras páginas se encolan. */
let stageQueue: Promise<unknown> = Promise.resolve();

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** Monta `pageId` fuera de pantalla, espera a que pinte y ejecuta `fn` con su mundo; luego lo desmonta. */
function withStage<T>(pageId: string, pageName: string, fn: (world: HTMLElement) => Promise<T>): Promise<T> {
  const run = async () => {
    useEditor.getState().setStage(pageId);
    const n = useEditor.getState().stage?.nonce ?? 0;
    try {
      const deadline = performance.now() + 3000;
      let host: HTMLElement | null = null;
      while (!(host = document.querySelector<HTMLElement>(`[${STAGE_ATTR}][data-page="${CSS.escape(pageId)}"][data-nonce="${n}"]`))) {
        if (performance.now() > deadline) throw new Error(`no se pudo montar la página «${pageName}» para capturarla`);
        await frame();
      }
      if (host.hasAttribute(STAGE_MISSING_ATTR)) throw new Error(`la página «${pageName}» ya no existe en el documento`);
      // Dos frames: React confirma el árbol y el navegador calcula el layout antes de medir.
      await frame();
      await frame();
      const world = host.querySelector<HTMLElement>(`[${STAGE_WORLD_ATTR}]`);
      if (!world) throw new Error(`no se pudo montar la página «${pageName}» para capturarla`);
      return await fn(world);
    } finally {
      const current = useEditor.getState().stage;
      if (current?.pageId === pageId && current.nonce === n) useEditor.getState().setStage(null);
    }
  };
  const p = stageQueue.then(run, run);
  stageQueue = p.catch(() => undefined);
  return p;
}

// ── Utilidades ──────────────────────────────────────────────────────────────

const clampContext = (c: unknown) => (typeof c === "number" && Number.isFinite(c) ? Math.min(Math.max(Math.round(c), 0), MAX_CONTEXT) : 0);
const clampScale = (s: unknown) => (typeof s === "number" && Number.isFinite(s) ? Math.min(Math.max(s, 0.25), 3) : 1);

/** Reduce la escala para que ningún lado de la imagen pase de MAX_SIDE. */
function fitScale(width: number, height: number, scale: number) {
  const side = Math.max(width, height) * scale;
  return side > MAX_SIDE ? MAX_SIDE / Math.max(width, height) : scale;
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
function stripMotion(root: HTMLElement) {
  for (const el of [root, ...root.querySelectorAll<HTMLElement>("*")]) {
    el.classList.remove("jav-flash");
    el.style.animation = "none";
    el.style.transition = "none";
  }
}

const base64 = (url: string) => url.slice(url.indexOf(",") + 1);

type EncodeOptions = { pixelRatio: number; width: number; height: number; backgroundColor?: string; cacheBust: boolean };

/**
 * Codifica `target` como data URL. PNG con `toPng`; JPEG y WebP pasan por `toCanvas` y `toDataURL(mime, 0.92)`.
 * JPEG no tiene alfa: sin fondo propio se pinta sobre blanco (si no, lo transparente saldría negro).
 */
async function encode(target: HTMLElement, opts: EncodeOptions, format: RasterFormat): Promise<string> {
  if (format === "png") return toPng(target, opts);
  const canvas = await toCanvas(target, format === "jpeg" ? { ...opts, backgroundColor: opts.backgroundColor ?? "#ffffff" } : opts);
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
async function settle(root: HTMLElement, label: string): Promise<string | null> {
  const [, iconsReady] = await Promise.all([waitForFonts(root, 3000), waitForIcons(root)]);
  if (iconsReady) return null;
  const warning = "algunos iconos no terminaron de cargar a tiempo (4 s) y pueden faltar en la captura";
  console.warn(`[jav] captura de ${label}: ${warning}`);
  return warning;
}

// ── Capturas ────────────────────────────────────────────────────────────────

/**
 * Nodo aislado en el origen (context = 0). Con `expand`, los frames con scroll del clon se despliegan y el
 * tamaño se mide tras el relayout, recortado a `EXPAND_CAP` por eje (`capped`).
 */
async function captureNode(el: HTMLElement, scale: number, expand = false, format: RasterFormat = "png"): Promise<ScreenshotResult & { capped?: boolean }> {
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
    const s = fitScale(width, height, scale);
    const url = await encode(target, { pixelRatio: s, width, height, cacheBust: true }, format);
    const w = Math.round(width * s);
    const h = Math.round(height * s);
    return { data: base64(url), mimeType: EXPORT_MIME[format], width: w, height: h, context: 0, nodeRect: { x: 0, y: 0, width: w, height: h }, scale: s, ...(capped ? { capped } : {}) };
  } finally {
    host.remove();
  }
}

/**
 * Región del mundo (px de canvas) con el fondo del lienzo: se clonan los nodos de primer nivel
 * que la cortan y se desplazan en un host fuera de pantalla. No depende del zoom ni de la UI.
 */
async function captureRegion(world: HTMLElement, zoom: number, region: WorldRect, scale: number, background: string, format: RasterFormat = "png") {
  const toWorld = worldMapper(world, zoom);
  const s = fitScale(region.w, region.h, scale);
  const host = offscreenHost();
  const box = document.createElement("div");
  box.style.cssText = `position:relative;overflow:hidden;width:${region.w}px;height:${region.h}px;background:${background}`;
  // Los clones conservan el color heredado del diseño, no el tema del chrome que rodea al host.
  box.style.color = getComputedStyle(world).color;
  const layer = document.createElement("div");
  layer.style.cssText = `position:absolute;left:0;top:0;transform:translate(${-region.x}px, ${-region.y}px);transform-origin:0 0`;
  for (const child of world.children) {
    if (!visible(child)) continue;
    const b = toWorld(child.getBoundingClientRect());
    if (b.x >= region.x + region.w || b.x + b.w <= region.x || b.y >= region.y + region.h || b.y + b.h <= region.y) continue;
    const clone = child.cloneNode(true) as HTMLElement;
    stripMotion(clone);
    layer.appendChild(clone);
  }
  box.appendChild(layer);
  host.appendChild(box);
  try {
    const url = await encode(box, { pixelRatio: s, width: region.w, height: region.h, backgroundColor: background, cacheBust: true }, format);
    return { data: base64(url), mimeType: EXPORT_MIME[format], width: Math.round(region.w * s), height: Math.round(region.h * s), scale: s };
  } finally {
    host.remove();
  }
}

/** Nodo con `context` px de canvas alrededor, tal como se ve en el lienzo. */
async function captureWithContext(el: HTMLElement, world: HTMLElement, context: number, scale: number, background: string, format: RasterFormat): Promise<ScreenshotResult> {
  const zoom = zoomOf(world);
  const node = worldMapper(world, zoom)(el.getBoundingClientRect());
  // Girado: la región y `nodeRect` son su AABB (la esquina ya la da `getBoundingClientRect`).
  const visual = visualSize(linearMatrixOf(el), el.offsetWidth, el.offsetHeight);
  const w = visual?.w ?? el.offsetWidth;
  const h = visual?.h ?? el.offsetHeight;
  const shot = await captureRegion(world, zoom, { x: node.x - context, y: node.y - context, w: w + 2 * context, h: h + 2 * context }, scale, background, format);
  const c = Math.round(context * shot.scale);
  return { ...shot, context, nodeRect: { x: c, y: c, width: Math.round(w * shot.scale), height: Math.round(h * shot.scale) } };
}

/** Página entera: unión de sus raíces visibles, sin contexto. */
async function capturePage(world: HTMLElement, pageName: string, scale: number, background: string, format: RasterFormat): Promise<ScreenshotResult> {
  const roots = [...world.children].filter(visible);
  if (!roots.length) throw new Error(`la página «${pageName}» no tiene nada visible que capturar`);
  const zoom = zoomOf(world);
  const toWorld = worldMapper(world, zoom);
  const rects = roots.map((r) => toWorld(r.getBoundingClientRect()));
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const region = { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
  const shot = await captureRegion(world, zoom, region, scale, background, format);
  return { ...shot, context: 0 };
}

function nodeIn(world: HTMLElement, id: string) {
  const el = world.querySelector<HTMLElement>(`[data-jav-id="${CSS.escape(id)}"]`);
  if (el && !visible(el)) throw new Error(`el nodo "${id}" está oculto o no tiene tamaño; muéstralo antes de capturarlo`);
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
export async function screenshot(req: ScreenshotRequest): Promise<ScreenshotResult> {
  const scale = clampScale(req.scale);
  const context = clampContext(req.context);
  const format = shotFormat(req.format);
  const doc = useEditor.getState().doc;
  const page = doc && req.page ? pageById(doc, req.page) : undefined;
  const pageName = page?.name ?? req.page ?? "activa";
  const world = worldEl();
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
      const warning = await settle(context > 0 ? w : el, `"${id}"`);
      const { capped, ...shot }: ScreenshotResult & { capped?: boolean } = await (context > 0 ? captureWithContext(el, w, context, scale, background, format) : captureNode(el, scale, expand, format));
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
    const shot = await capturePage(w, pageName, scale, background, format);
    const warnings = [...(warning ? [warning] : []), ...combinedCaptureWarnings(blendedStyles(w)), ...scrollHiddenWarnings(hiddenScrolls(w))];
    if (warnings.length) shot.warnings = warnings;
    return shot;
  };

  if (id) {
    const el = world ? nodeIn(world, id) : null;
    if (el && world) return run(world);
  } else if (!req.page || req.page === useEditor.getState().pageId || isVisiblePage(world, page?.children.map((n) => n.id) ?? [])) {
    if (!world) throw new Error("no hay ninguna página abierta en el editor");
    return run(world);
  }
  if (!page) throw new Error(id ? `el nodo "${id}" no está renderizado en el editor` : `la página «${pageName}» no existe en el documento`);
  if (!page.children.length) throw new Error(`la página «${page.name}» está vacía; no hay nada que capturar`);
  return withStage(page.id, page.name, run);
}

// ── Capturas para el chat (B2) ──────────────────────────────────────────────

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
  for (const id of ids) {
    const el = nodeIn(world, id);
    if (!el) throw new Error(`el nodo "${id}" no está renderizado en el editor`);
    await settle(el, `"${id}"`);
    out.push({ id, ...(await fitBytes((s) => captureNode(el, s), chatScale())) });
  }
  return out;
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

/**
 * Una sola imagen PNG de la caja común de los nodos seleccionados de la página activa, con 16 px de margen y su
 * fondo, como se ven en el lienzo (lado máx. 1 600 px, ≤ 5 MB). Los ids que no están en la página activa o no se
 * ven se ignoran; si no queda ninguno, lanza.
 */
export async function captureSelectionContext(): Promise<CaptureBlob> {
  const world = worldEl();
  const { selection, doc, pageId } = useEditor.getState();
  if (!world || !doc || !selection.length) throw new Error("no hay nada seleccionado que capturar");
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
  // Entran también los vecinos que cortan la caja: se espera a todo el mundo.
  await settle(world, "la selección");
  const background = canvasBackground(pageId);
  return fitBytes((s) => captureRegion(world, zoom, region, s, background), selectionScale(region, chatScale()));
}
