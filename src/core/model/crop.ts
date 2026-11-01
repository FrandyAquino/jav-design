import { fmt } from "./path.ts";
import type { ImageCrop, ImageFit } from "./types.ts";

/**
 * Recorte de imágenes (spec 023 · D6): `crop` guarda la parte visible en fracciones de la imagen original,
 * así no depende de la resolución ni del tamaño de la caja (redimensionar, Escala o restricciones estiran
 * la caja y el recorte con ella, como Figma). Puro: lo usan el esquema, el render, la exportación y el editor.
 */

/** Ancho y alto mínimos del recorte, en fracción de la imagen. */
export const MIN_CROP = 0.01;

/** Holgura para `x + w ≤ 1` tras redondear (0.6667 + 0.3333 en coma flotante). */
const EPS = 1e-9;

/** Rectángulo en px (o en cualquier sistema común a imagen y ventana). */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** `{ x, y, w, h }` con números finitos dentro de la imagen: 0 ≤ x, y; w, h ≥ MIN_CROP; x + w ≤ 1; y + h ≤ 1. */
export function isValidCrop(c: unknown): c is ImageCrop {
  if (!c || typeof c !== "object" || Array.isArray(c)) return false;
  const { x, y, w, h } = c as Record<string, unknown>;
  if (!finite(x) || !finite(y) || !finite(w) || !finite(h)) return false;
  if (x < 0 || y < 0 || w < MIN_CROP || h < MIN_CROP) return false;
  return x + w <= 1 + EPS && y + h <= 1 + EPS;
}

/** Posición CSS de un eje: con el recorte entero (w = 1) no hay hueco que repartir. */
const axisPosition = (offset: number, size: number) => (size < 1 ? fmt((offset / (1 - size)) * 100) : "0");

/** `background-size` y `background-position` (ya formateados) que enseñan solo el recorte, estirado a la caja. */
export function cropBackground(c: ImageCrop): { size: string; position: string } {
  return {
    size: `${fmt(100 / c.w)}% ${fmt(100 / c.h)}%`,
    position: `${axisPosition(c.x, c.w)}% ${axisPosition(c.y, c.h)}%`,
  };
}

/** Caja de la imagen completa relativa a la caja del nodo, en % (para el `<img>` absoluto del React exportado). */
export function cropImgBox(c: ImageCrop): { left: number; top: number; width: number; height: number } {
  return {
    left: -(c.x / c.w) * 100 || 0,
    top: -(c.y / c.h) * 100 || 0,
    width: 100 / c.w,
    height: 100 / c.h,
  };
}

/**
 * Rectángulo de la imagen completa relativo a la caja (px) y ventana inicial del modo recorte (D6/D7).
 * - Con `crop`: ventana = caja; imagen = ventana escalada por 1/w, 1/h y desplazada.
 * - Sin `crop` y `cover` (o sin `fit`): la parte que hoy se ve (imagen centrada que cubre la caja).
 * - `contain`: la imagen encajada y centrada; la ventana es la imagen.
 * - `stretch` (o tamaño natural desconocido): imagen = ventana = caja.
 */
export function initialCrop(
  fit: ImageFit | undefined,
  crop: ImageCrop | undefined,
  box: { w: number; h: number },
  natural: { w: number; h: number },
): { image: Box; window: Box } {
  const bw = Math.max(0, box.w);
  const bh = Math.max(0, box.h);
  const full: Box = { x: 0, y: 0, w: bw, h: bh };
  if (crop && isValidCrop(crop)) {
    const iw = bw / crop.w;
    const ih = bh / crop.h;
    return { image: { x: -crop.x * iw || 0, y: -crop.y * ih || 0, w: iw, h: ih }, window: full };
  }
  const known = finite(natural.w) && finite(natural.h) && natural.w > 0 && natural.h > 0;
  if (!known || fit === "stretch" || bw === 0 || bh === 0) return { image: { ...full }, window: full };
  const sx = bw / natural.w;
  const sy = bh / natural.h;
  const s = fit === "contain" ? Math.min(sx, sy) : Math.max(sx, sy);
  const iw = natural.w * s;
  const ih = natural.h * s;
  const image: Box = { x: (bw - iw) / 2, y: (bh - ih) / 2, w: iw, h: ih };
  return { image, window: fit === "contain" ? { ...image } : full };
}

const round4 = (v: number) => Math.round(v * 1e4) / 1e4 || 0;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Del rectángulo de la imagen y la ventana (px, mismo sistema) al crop normalizado y redondeado a 1e-4.
 * La ventana se recorta a la imagen; w y h no bajan de MIN_CROP. Imagen sin tamaño → recorte completo.
 */
export function cropFromWindow(image: Box, window: Box): ImageCrop {
  const bad = [image.x, image.y, window.x, window.y, window.w, window.h].some((v) => !finite(v));
  if (bad || !(image.w > 0) || !(image.h > 0) || !finite(image.w) || !finite(image.h)) return { x: 0, y: 0, w: 1, h: 1 };
  const w = round4(clamp(window.w / image.w, MIN_CROP, 1));
  const h = round4(clamp(window.h / image.h, MIN_CROP, 1));
  // Tras redondear w, x se acota a 1 − w (y se vuelve a redondear) para que x + w ≤ 1 se cumpla siempre.
  const x = round4(clamp((window.x - image.x) / image.w, 0, 1 - w));
  const y = round4(clamp((window.y - image.y) / image.h, 0, 1 - h));
  return { x: Math.min(x, round4(1 - w)), y: Math.min(y, round4(1 - h)), w, h };
}
