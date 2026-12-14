import { MAX_ATTACHMENT_SIDE, MAX_CANVAS_BATCH_BYTES, MAX_CANVAS_IMAGE_BYTES } from "../../core/agents/chat.ts";
import type { CaptureRegionKind } from "../../core/editorProtocol.ts";
import { sniffImage } from "../../core/model/imageInfo.ts";
import { WEB_LIMITS, WEB_MAX_COORD } from "../../core/web/webTree.ts";
import { CaptureError } from "./captureSource.ts";
import { CdpClosedError, type CdpParams } from "./cdp.ts";
import { readLayoutMetrics } from "./liveExtract.ts";

/**
 * «Como imagen»: la región elegida (visible, página entera o elemento) como imagen fija en vez de capas. Mismos topes
 * que una imagen del lienzo (≤ 3 MB por imagen, ≤ 12 MB en total, ≤ 8000 px de lado): una página alta sale en franjas
 * verticales que el lote coloca una debajo de otra. Los bytes salen de Chromium (`Page.captureScreenshot`) y vuelven a
 * pasar por `sniffImage` aquí y por `attachments.save` en el lote; nunca se escriben en disco ni en el registro.
 */

export interface RasterTile {
  bytes: Uint8Array;
  /** Desplazamiento y alto de la franja en px CSS, desde arriba de la región. */
  y: number;
  h: number;
}

export interface LiveRaster {
  /** Tamaño de la región en px CSS. */
  w: number;
  h: number;
  tiles: RasterTile[];
  /** Algo quedó fuera (más alta que el tope de página o sin sitio en el total). */
  truncated: boolean;
  /**
   * «Página entera» de una aplicación que desplaza un panel interno (documento de alto fijo): la imagen solo puede
   * mostrar lo visible de ese panel. Se avisa; la página completa de esos paneles es cosa de «Capas».
   */
  innerPane?: boolean;
}

export const RASTER_LIMITS = {
  each: MAX_CANVAS_IMAGE_BYTES,
  total: MAX_CANVAS_BATCH_BYTES,
  side: MAX_ATTACHMENT_SIDE,
  /** Píxeles de imagen por px CSS como mucho (nitidez de pantalla retina sin pasarse de los topes). */
  density: 2,
  /** Alto de franja en píxeles de imagen. */
  tilePx: 4000,
  maxHeight: WEB_LIMITS.maxPageHeight,
  stepMs: 10_000,
} as const;

/** `p` con su propio reloj: pasado `ms`, rechaza con `onTimeout()`. */
export function withinMs<T>(p: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(onTimeout()), ms);
    timer.unref?.();
  });
  p.catch(() => {});
  return Promise.race([p, deadline]).finally(() => clearTimeout(timer));
}

/** El canal se cerró de verdad (no un mensaje demasiado grande): no tiene sentido otro formato. */
const isClosed = (e: unknown) => e instanceof CdpClosedError && e.reason !== "tooBig";

type Send = (method: string, params: CdpParams, limitMs?: number) => Promise<CdpParams>;

const B64 = /^[A-Za-z0-9+/]*={0,2}$/;
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const finite = (v: unknown, min: number, max: number): number | null => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null);

/** Caja del elemento en px CSS de documento, o `null` si no se puede medir. */
async function elementBox(send: Send, backendNodeId: number, contextId: number) {
  const group = "jav-live-raster";
  try {
    const obj = await send("DOM.resolveNode", { backendNodeId, executionContextId: contextId, objectGroup: group });
    const objectId = rec(obj.object).objectId;
    if (typeof objectId !== "string") return null;
    const measured = await send("Runtime.callFunctionOn", { objectId, functionDeclaration: "function () { const r = Element.prototype.getBoundingClientRect.call(this); return [r.x + window.scrollX, r.y + window.scrollY, r.width, r.height]; }", returnByValue: true, silent: true });
    const box = rec(measured.result).value;
    if (!Array.isArray(box) || box.length !== 4 || !box.every(v => finite(v, -WEB_MAX_COORD, WEB_MAX_COORD) !== null) || box[2] <= 0 || box[3] <= 0) return null;
    return { x: box[0] as number, y: box[1] as number, w: box[2] as number, h: box[3] as number };
  } finally {
    await send("Runtime.releaseObjectGroup", { objectGroup: group }).catch(() => {});
  }
}

/** Densidad (px de imagen por px CSS) que cabe en los topes para una región `w × h`. */
export function rasterDensity(w: number, h: number, deviceScale: number): number {
  let d = Math.min(RASTER_LIMITS.density, Math.max(1, deviceScale));
  // Páginas altas: a 1× para que las franjas quepan en el total del lote.
  if (h > 3000) d = 1;
  // Un píxel de margen: Chromium redondea hacia arriba. Muy ancha (d < 0,1) → `captureRaster` la rechaza antes de pintar.
  return Math.min(d, (RASTER_LIMITS.side - 1) / Math.max(1, w));
}

/** ¿El documento no desplaza pero un panel interno grande sí? (aplicaciones de alto fijo con `<main>` con scroll). */
const INNER_PANE = `(() => {
  const root = document.scrollingElement || document.documentElement;
  if (root.scrollHeight > innerHeight + 1) return false;
  for (const el of document.querySelectorAll("body *")) {
    if (el.clientHeight < innerHeight * 0.4 || el.scrollHeight <= el.clientHeight + 1) continue;
    const o = getComputedStyle(el).overflowY;
    if (o === "auto" || o === "scroll" || o === "overlay") return true;
  }
  return false;
})()`;

export async function captureRaster(
  send: Send,
  region: CaptureRegionKind,
  target: { contextId: number; backendNodeId?: number },
  signal: AbortSignal,
): Promise<LiveRaster> {
  const out = await send("Page.getLayoutMetrics", {});
  const metrics = readLayoutMetrics(out);
  const { zoom, deviceScale } = metrics;
  let clip = metrics.region;
  let truncated = false;
  let innerPane = false;
  if (region === "element") {
    if (target.backendNodeId === undefined) throw new CaptureError("convert");
    const box = await elementBox(send, target.backendNodeId, target.contextId);
    if (!box) throw new CaptureError("convert");
    clip = box;
  } else if (region === "page") {
    const size = rec(out.cssContentSize);
    // Sin tope superior al leer: una página de 120 000 px se recorta (y se avisa), no se toma por vacía.
    const w = finite(size.width, 1, Number.MAX_SAFE_INTEGER) ?? metrics.layout.w;
    const h = finite(size.height, 1, Number.MAX_SAFE_INTEGER) ?? metrics.layout.h;
    truncated = h > RASTER_LIMITS.maxHeight;
    clip = { x: 0, y: 0, w: Math.min(w, WEB_MAX_COORD), h: Math.min(h, RASTER_LIMITS.maxHeight) };
    const pane = await send("Runtime.evaluate", { expression: INNER_PANE, contextId: target.contextId, returnByValue: true, silent: true }).catch(() => null);
    if (pane && rec(pane.result).value === true) innerPane = true;
  }
  signal.throwIfAborted();
  const w = Math.max(1, Math.round(clip.w));
  const h = Math.max(1, Math.round(clip.h));
  const density = rasterDensity(w, h, deviceScale);
  if (density < 0.1) throw new CaptureError("tooComplex");
  const tileCss = Math.max(1, Math.floor(RASTER_LIMITS.tilePx / density));
  const scale = density / deviceScale;
  const tiles: RasterTile[] = [];
  let total = 0;
  for (let y = 0; y < h; y += tileCss) {
    signal.throwIfAborted();
    const th = Math.min(tileCss, h - y);
    const shot = async (format: "png" | "jpeg", quality?: number) => {
      let res: CdpParams;
      try {
        res = await send("Page.captureScreenshot", {
        format,
        ...(quality ? { quality } : {}),
        // Fuera de lo visible (página entera, elemento fuera de pantalla) Chromium pinta sin mover el scroll.
        captureBeyondViewport: region !== "viewport",
        clip: { x: clip.x * zoom, y: (clip.y + y) * zoom, width: w * zoom, height: th * zoom, scale },
        }, RASTER_LIMITS.stepMs);
      } catch (e) {
        // Cancelada o sesión perdida: se sale. Una respuesta rechazada por tamaño (el puente corta los mensajes
        // grandes) prueba el siguiente formato, más ligero.
        if (signal.aborted || isClosed(e)) throw e;
        return null;
      }
      const data = res.data;
      if (typeof data !== "string" || !data || !B64.test(data) || data.length > Math.ceil(RASTER_LIMITS.each / 3) * 4 * 2) return null;
      const bytes = new Uint8Array(Buffer.from(data, "base64"));
      const info = sniffImage(bytes);
      if (!info || info.width > RASTER_LIMITS.side || info.height > RASTER_LIMITS.side) return null;
      return bytes;
    };
    // PNG si cabe (texto nítido); si no, JPEG de calidad decreciente.
    let bytes: Uint8Array | null = null;
    for (const [format, quality] of [["png", undefined], ["jpeg", 90], ["jpeg", 75]] as const) {
      const candidate = await shot(format, quality);
      if (candidate && candidate.byteLength <= RASTER_LIMITS.each) {
        bytes = candidate;
        break;
      }
    }
    if (!bytes) throw new CaptureError("tooComplex");
    if (total + bytes.byteLength > RASTER_LIMITS.total) {
      truncated = true;
      break;
    }
    total += bytes.byteLength;
    tiles.push({ bytes, y, h: th });
  }
  if (!tiles.length) throw new CaptureError("tooComplex");
  const covered = tiles.at(-1)!.y + tiles.at(-1)!.h;
  return { w, h: covered, tiles, truncated, ...(innerPane ? { innerPane } : {}) };
}
