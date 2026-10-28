import { toPng } from "html-to-image";
import { waitForIcons } from "./canvasIcons.ts";
import { useEditor } from "./store.ts";

/** Margen máximo de contexto (px de canvas) y lado máximo de la imagen (px). */
export const MAX_CONTEXT = 800;
export const MAX_SIDE = 4000;

export interface ScreenshotResult {
  /** PNG en base64, sin el prefijo `data:`. */
  data: string;
  width: number;
  height: number;
  context: number;
  /** Posición y tamaño del nodo dentro de la imagen (px de imagen). */
  nodeRect: { x: number; y: number; width: number; height: number };
  /** Escala usada de verdad: menor que la pedida si la imagen pasaba de MAX_SIDE. */
  scale: number;
  /** Avisos de la captura (p. ej. iconos que no terminaron de cargar a tiempo). */
  warnings?: string[];
}

const clampContext = (c: unknown) => (typeof c === "number" && Number.isFinite(c) ? Math.min(Math.max(Math.round(c), 0), MAX_CONTEXT) : 0);
const clampScale = (s: unknown) => (typeof s === "number" && Number.isFinite(s) ? Math.min(Math.max(s, 0.25), 3) : 1);

/** Reduce la escala para que ningún lado de la imagen pase de MAX_SIDE. */
function fitScale(width: number, height: number, scale: number) {
  const side = Math.max(width, height) * scale;
  return side > MAX_SIDE ? MAX_SIDE / Math.max(width, height) : scale;
}

function findNode(id: string) {
  const el = document.querySelector<HTMLElement>(`[data-jav-world] [data-jav-id="${CSS.escape(id)}"]`);
  if (!el) throw new Error(`el nodo "${id}" no está renderizado en el editor`);
  if (!el.getClientRects().length || !el.offsetWidth || !el.offsetHeight) {
    throw new Error(`el nodo "${id}" está oculto o no tiene tamaño; muéstralo antes de capturarlo`);
  }
  return el;
}

function offscreenHost() {
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-100000px;top:0;pointer-events:none";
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

/** Captura de un nodo aislado en el origen (camino original, context = 0). */
async function captureNode(el: HTMLElement, scale: number): Promise<ScreenshotResult> {
  const width = el.offsetWidth;
  const height = el.offsetHeight;
  const s = fitScale(width, height, scale);
  // Se captura una copia fuera de pantalla en el origen: el original depende de su
  // posición en el canvas y del layout del padre (fill), así que se fija el tamaño medido.
  const host = offscreenHost();
  const clone = el.cloneNode(true) as HTMLElement;
  Object.assign(clone.style, { position: "relative", left: "0", top: "0", margin: "0", width: `${width}px`, height: `${height}px`, flex: "none" });
  host.appendChild(clone);
  try {
    const url = await toPng(clone, { pixelRatio: s, width, height, cacheBust: true });
    const w = Math.round(width * s);
    const h = Math.round(height * s);
    return { data: url.slice(url.indexOf(",") + 1), width: w, height: h, context: 0, nodeRect: { x: 0, y: 0, width: w, height: h }, scale: s };
  } finally {
    host.remove();
  }
}

/**
 * Captura el nodo con `context` px de canvas alrededor, tal como se ve en el lienzo:
 * se clonan los nodos de primer nivel que cortan el rectángulo y se desplazan en un host
 * fuera de pantalla con el fondo del canvas. No depende del zoom ni de lo que tape la UI.
 */
async function captureWithContext(el: HTMLElement, context: number, scale: number): Promise<ScreenshotResult> {
  const world = el.closest<HTMLElement>("[data-jav-world]")!;
  const origin = world.getBoundingClientRect();
  // Escala real del mundo medida en el DOM: la de la cámara puede ir un frame atrasada o estar animándose.
  const measured = world.offsetWidth > 0 ? origin.width / world.offsetWidth : 0;
  const zoom = measured > 0 && Number.isFinite(measured) ? measured : useEditor.getState().camera.zoom || 1;
  const toWorld = (r: DOMRect) => ({ x: (r.left - origin.left) / zoom, y: (r.top - origin.top) / zoom, w: r.width / zoom, h: r.height / zoom });

  const node = toWorld(el.getBoundingClientRect());
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const region = { x: node.x - context, y: node.y - context, w: w + 2 * context, h: h + 2 * context };
  const s = fitScale(region.w, region.h, scale);

  const background = getComputedStyle(document.documentElement).getPropertyValue("--color-canvas").trim() || "#101014";
  const host = offscreenHost();
  const frame = document.createElement("div");
  frame.style.cssText = `position:relative;overflow:hidden;width:${region.w}px;height:${region.h}px;background:${background}`;
  const layer = document.createElement("div");
  // Misma caja que el mundo del canvas, sin zoom y desplazada al origen de la región.
  layer.style.cssText = `position:absolute;left:0;top:0;transform:translate(${-region.x}px, ${-region.y}px);transform-origin:0 0`;
  for (const child of world.children) {
    if (!(child instanceof HTMLElement) || !child.getClientRects().length) continue;
    const b = toWorld(child.getBoundingClientRect());
    if (b.x >= region.x + region.w || b.x + b.w <= region.x || b.y >= region.y + region.h || b.y + b.h <= region.y) continue;
    const clone = child.cloneNode(true) as HTMLElement;
    stripMotion(clone);
    layer.appendChild(clone);
  }
  frame.appendChild(layer);
  host.appendChild(frame);
  try {
    const url = await toPng(frame, { pixelRatio: s, width: region.w, height: region.h, backgroundColor: background, cacheBust: true });
    const c = Math.round(context * s);
    return {
      data: url.slice(url.indexOf(",") + 1),
      width: Math.round(region.w * s),
      height: Math.round(region.h * s),
      context,
      nodeRect: { x: c, y: c, width: Math.round(w * s), height: Math.round(h * s) },
      scale: s,
    };
  } finally {
    host.remove();
  }
}

/** Captura PNG de un nodo renderizado. `context` (0–800) añade el canvas que lo rodea. */
export async function screenshot(id: string, scale: unknown, context?: unknown): Promise<ScreenshotResult> {
  const el = findNode(id);
  const c = clampContext(context);
  // Los iconos del canvas cargan bajo demanda: no capturar ninguno a medio cargar.
  // Con contexto entran también los vecinos, así que se espera a todo el mundo visible.
  const [, iconsReady] = await Promise.all([document.fonts.ready, waitForIcons(c > 0 ? (el.closest("[data-jav-world]") ?? el) : el)]);
  const shot = await (c > 0 ? captureWithContext(el, c, clampScale(scale)) : captureNode(el, clampScale(scale)));
  if (!iconsReady) {
    const warning = "algunos iconos no terminaron de cargar a tiempo (4 s) y pueden faltar en la captura";
    console.warn(`[jav] captura de "${id}": ${warning}`);
    shot.warnings = [warning];
  }
  return shot;
}
