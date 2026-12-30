import { toSvg } from "html-to-image";
import { checkCanvasDimensions } from "html-to-image/es/util.js";

/**
 * `toCanvas`/`toPng` de html-to-image sin depender de `requestAnimationFrame`.
 *
 * html-to-image (1.11) resuelve la imagen intermedia dentro de un `requestAnimationFrame` tras `decode()`. En un
 * documento oculto (pestaña en segundo plano, ventana del IDE tapada por otra app: `visibilityState: "hidden"`) el
 * navegador no da frames, así que la captura no termina nunca y el servidor responde «el editor no respondió a
 * tiempo». Visto en hosts reales (Cursor/VS Code con la ventana sin foco y ocluida, `.factory/extension/*`): el
 * iframe y el nodo tienen caja, pero ningún `requestAnimationFrame` llega.
 *
 * Aquí el SVG lo genera `toSvg` (mismo clonado, fuentes e imágenes embebidas) y la imagen se espera con `onload` +
 * `decode()`, que no necesitan frames; el lienzo se monta igual que en `toCanvas` (tamaños, `pixelRatio`, fondo,
 * tope de 16 384 px), así que con la página visible el resultado es el mismo.
 */
export interface RasterOptions {
  pixelRatio: number;
  width: number;
  height: number;
  canvasWidth?: number;
  canvasHeight?: number;
  backgroundColor?: string;
  cacheBust?: boolean;
  /** No incrustar fuentes web (html-to-image las pediría por red). */
  skipFonts?: boolean;
  /** Nodos que no entran en el raster. */
  filter?: (node: HTMLElement) => boolean;
}

/** Tope de espera de `decode()` una vez cargada la imagen: un navegador que no lo resuelva no bloquea la captura. */
const DECODE_WAIT_MS = 1000;

/** Carga la imagen del SVG sin frames: `onload` y después `decode()` (o el tope, si no llega). */
export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(img);
      };
      // Tras `onload` la imagen ya se puede pintar; `decode()` solo asegura que esté decodificada antes de dibujar.
      const timer = setTimeout(finish, DECODE_WAIT_MS);
      img.decode().then(finish, finish);
    };
    // El rechazo sigue siendo el `Event` (lo reconoce `isRasterFailure`); la imagen fallida no se queda con la URL.
    img.onerror = (event) => {
      releaseImage(img);
      reject(event);
    };
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.src = url;
  });
}

/** No tocar lo ya pintado hasta que el tramo esté decodificado y vigente. */
export async function paintRasterLayer(canvas: HTMLCanvasElement, node: HTMLElement, options: RasterOptions, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const svg = await toSvg(node, options);
  signal?.throwIfAborted();
  const img = await loadImage(svg);
  try {
    signal?.throwIfAborted();
    const context = canvas.getContext("2d");
    if (!context) throw new Error("el navegador no pudo crear el lienzo de la captura");
    if (options.backgroundColor) {
      context.fillStyle = options.backgroundColor;
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
  } finally {
    releaseImage(img);
  }
}

export async function rasterCanvas(node: HTMLElement, options: RasterOptions, signal?: AbortSignal): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  const width = options.canvasWidth || options.width;
  const height = options.canvasHeight || options.height;
  canvas.width = width * options.pixelRatio;
  canvas.height = height * options.pixelRatio;
  checkCanvasDimensions(canvas);
  canvas.style.width = String(width);
  canvas.style.height = String(height);
  try {
    await paintRasterLayer(canvas, node, options, signal);
    return canvas;
  } catch (error) {
    releaseCanvas(canvas);
    throw error;
  }
}

export async function rasterPng(node: HTMLElement, options: RasterOptions): Promise<string> {
  const canvas = await rasterCanvas(node, options);
  try {
    return canvas.toDataURL();
  } finally {
    releaseCanvas(canvas);
  }
}

/**
 * Suelta ya el búfer de un lienzo que nadie va a volver a leer, sin esperar a que el recolector pase por el elemento
 * (docs/perf/ULTRAREVIEW.md · F2).
 */
export function releaseCanvas(canvas: HTMLCanvasElement) {
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * La imagen intermedia (el SVG entero de la captura en una data URL) ya está pintada. Apuntarla a una URL vacía suelta
 * el documento interno del SVG (un clon de la página) y su decodificado; quitar solo el atributo `src` los dejaba vivos.
 * Medido a 10k tras GC: +620 → +320 MB retenidos en el renderer por captura de página (docs/perf/QUICKWINS.md · Q6).
 */
export function releaseImage(img: HTMLImageElement) {
  img.onload = null;
  img.onerror = null;
  img.src = "data:,";
}

/** Adjuntos: codifica fuera de la ruta síncrona y evita crear/decodificar una cadena base64 intermedia. */
export function canvasPngBlob(canvas: HTMLCanvasElement, signal?: AbortSignal): Promise<Blob> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal?.reason);
    signal?.addEventListener("abort", abort, { once: true });
    try {
      canvas.toBlob(blob => {
        signal?.removeEventListener("abort", abort);
        if (signal?.aborted) { reject(signal.reason); return; }
        if (blob) resolve(blob);
        else reject(new Error("No se pudo codificar la captura como PNG"));
      }, "image/png");
    } catch (error) {
      signal?.removeEventListener("abort", abort);
      reject(error);
    }
  });
}
