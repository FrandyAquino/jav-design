import { MIN_CROP, type Box } from "../../../core/model/crop.ts";
import { apply, invert, type Handle, type Mat2 } from "../../../core/model/transform.ts";

/**
 * Modo recorte (spec 023 · D7), parte pura: arrastre de tiradores y de la imagen sobre `{ image, window }`.
 * Todo va en px locales del nodo (sin zoom, sin girar, origen en su esquina superior izquierda); quien llama
 * convierte el puntero con `screenToLocalDelta`. La ventana es lo visible; la imagen es el rectángulo de la
 * foto completa. La ventana nunca sale de la imagen.
 */

export type { Box };

export interface CropBoxes {
  image: Box;
  window: Box;
}

/** Ventana mínima en px de pantalla (D7). */
export const MIN_WINDOW_SCREEN = 4;

export interface CropMods {
  /** Mantiene la proporción que tenía la ventana al empezar. */
  shift: boolean;
  /** Redimensiona desde el centro. */
  alt: boolean;
}

/** Caja orientada del nodo en pantalla (la que mide `orientedRect`): centro, tamaño con zoom y matriz. */
export interface CropFrame {
  cx: number;
  cy: number;
  /** Tamaño del nodo en px de pantalla (ya con zoom). */
  w: number;
  h: number;
  zoom: number;
  m: Mat2;
}

export interface Pt {
  x: number;
  y: number;
}

const EPS = 1e-6;

/** Tamaño mínimo de la ventana: 4 px de pantalla y `MIN_CROP` de la imagen, el mayor. */
export function minWindow(image: Box, zoom: number): { w: number; h: number } {
  const z = zoom > 0 ? zoom : 1;
  return { w: Math.max(MIN_WINDOW_SCREEN / z, MIN_CROP * image.w), h: Math.max(MIN_WINDOW_SCREEN / z, MIN_CROP * image.h) };
}

/** Delta de pantalla (px) a delta local del nodo (px sin zoom): deshace la matriz y el zoom. */
export function screenToLocalDelta(frame: Pick<CropFrame, "m" | "zoom">, d: Pt): Pt {
  const z = frame.zoom > 0 ? frame.zoom : 1;
  const v = apply(invert(frame.m), d);
  return { x: v.x / z, y: v.y / z };
}

/** Punto de pantalla (relativo al contenedor del overlay) a coordenadas locales del nodo (px sin zoom). */
export function screenToLocal(frame: CropFrame, p: Pt): Pt {
  const v = apply(invert(frame.m), { x: p.x - frame.cx, y: p.y - frame.cy });
  const z = frame.zoom > 0 ? frame.zoom : 1;
  return { x: (v.x + frame.w / 2) / z, y: (v.y + frame.h / 2) / z };
}

/** Punto local del nodo a pantalla (relativo al contenedor del overlay). */
export function localToScreen(frame: CropFrame, p: Pt): Pt {
  const v = apply(frame.m, { x: p.x * frame.zoom - frame.w / 2, y: p.y * frame.zoom - frame.h / 2 });
  return { x: frame.cx + v.x, y: frame.cy + v.y };
}

/** AABB en pantalla de un rectángulo local (para colocar la píldora sin girarla). */
export function screenAabb(frame: CropFrame, b: Box): { x: number; y: number; w: number; h: number } {
  const pts = [
    localToScreen(frame, { x: b.x, y: b.y }),
    localToScreen(frame, { x: b.x + b.w, y: b.y }),
    localToScreen(frame, { x: b.x, y: b.y + b.h }),
    localToScreen(frame, { x: b.x + b.w, y: b.y + b.h }),
  ];
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** ¿El punto local cae dentro del rectángulo? */
export const inBox = (b: Box, p: Pt): boolean => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;

const sign = (handle: Handle, axis: "x" | "y"): -1 | 0 | 1 =>
  axis === "x" ? (handle.includes("w") ? -1 : handle.includes("e") ? 1 : 0) : handle.includes("n") ? -1 : handle.includes("s") ? 1 : 0;

/**
 * Mueve los bordes de la ventana con el tirador `handle` un `delta` local. La imagen no se mueve y la ventana
 * no sale de ella. Mayús mantiene la proporción de la ventana inicial (en una esquina manda el eje con mayor cambio
 * relativo; en un lado, el otro eje crece centrado); ⌥ redimensiona desde el centro.
 */
export function resizeWindow(start: CropBoxes, handle: Handle, delta: Pt, mods: CropMods, zoom: number): CropBoxes {
  const { image, window: win } = start;
  const min = minWindow(image, zoom);
  const sx = sign(handle, "x");
  const sy = sign(handle, "y");
  const cx = win.x + win.w / 2;
  const cy = win.y + win.h / 2;
  const factor = mods.alt ? 2 : 1;

  let w = win.w + sx * delta.x * factor;
  let h = win.h + sy * delta.y * factor;
  if (sx === 0) w = win.w;
  if (sy === 0) h = win.h;

  // Con proporción: un solo factor para los dos ejes (el del eje que más cambia, o el único tocado).
  const keep = mods.shift && win.w > 0 && win.h > 0;
  if (keep) {
    const fx = sx === 0 ? 1 : w / win.w;
    const fy = sy === 0 ? 1 : h / win.h;
    const f = sx !== 0 && sy !== 0 ? (Math.abs(fx - 1) >= Math.abs(fy - 1) ? fx : fy) : sx !== 0 ? fx : fy;
    w = win.w * f;
    h = win.h * f;
  }

  // Un eje sin tirador (lado con Mayús) crece centrado; con ⌥ también.
  const centeredX = mods.alt || (keep && sx === 0);
  const centeredY = mods.alt || (keep && sy === 0);

  // Sitio disponible dentro de la imagen según de dónde crece cada eje.
  const roomX = centeredX ? 2 * Math.min(cx - image.x, image.x + image.w - cx) : sx > 0 ? image.x + image.w - win.x : sx < 0 ? win.x + win.w - image.x : win.w;
  const roomY = centeredY ? 2 * Math.min(cy - image.y, image.y + image.h - cy) : sy > 0 ? image.y + image.h - win.y : sy < 0 ? win.y + win.h - image.y : win.h;

  if (keep) {
    // Escala uniforme: no pasar del sitio de ningún eje ni bajar del mínimo de ninguno.
    const maxF = Math.min(roomX / w, roomY / h, 1);
    w *= Math.min(maxF, 1);
    h *= Math.min(maxF, 1);
    const minF = Math.max(min.w / w, min.h / h, 1);
    if (minF > 1) {
      w *= minF;
      h *= minF;
    }
    // El mínimo manda sobre el sitio solo si cabe; si no, la ventana se queda en lo que cabe.
    if (w > roomX + EPS || h > roomY + EPS) {
      const f = Math.min(roomX / w, roomY / h);
      w *= f;
      h *= f;
    }
  } else {
    w = Math.min(Math.max(w, Math.min(min.w, roomX)), roomX);
    h = Math.min(Math.max(h, Math.min(min.h, roomY)), roomY);
  }

  const x = centeredX ? cx - w / 2 : sx < 0 ? win.x + win.w - w : win.x;
  const y = centeredY ? cy - h / 2 : sy < 0 ? win.y + win.h - h : win.y;
  return { image, window: { x, y, w, h } };
}

/**
 * Mueve la imagen debajo de la ventana (que se queda): la imagen no deja huecos, así que sus bordes nunca
 * entran en la ventana.
 */
export function moveImage(start: CropBoxes, delta: Pt): CropBoxes {
  const { image, window: win } = start;
  const lo = (axis: "x" | "y") => win[axis] + (axis === "x" ? win.w : win.h) - (axis === "x" ? image.w : image.h);
  const clampAxis = (v: number, axis: "x" | "y") => {
    const min = lo(axis);
    const max = win[axis];
    return min > max ? max : Math.min(max, Math.max(min, v));
  };
  return { window: win, image: { ...image, x: clampAxis(image.x + delta.x, "x"), y: clampAxis(image.y + delta.y, "y") } };
}

/** Flechas: la imagen 1 px (Mayús 10) en la dirección pulsada. */
export function nudgeImage(start: CropBoxes, key: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown", shift: boolean): CropBoxes {
  const step = shift ? 10 : 1;
  const d: Pt = key === "ArrowLeft" ? { x: -step, y: 0 } : key === "ArrowRight" ? { x: step, y: 0 } : key === "ArrowUp" ? { x: 0, y: -step } : { x: 0, y: step };
  return moveImage(start, d);
}

/**
 * «Restablecer»: la ventana pasa a ser la imagen completa con su proporción natural, con el ancho actual y
 * la misma esquina superior izquierda. Sin tamaño natural conocido, la imagen es la ventana actual.
 */
export function resetBoxes(window: Box, natural: { w: number; h: number } | null): CropBoxes {
  const known = !!natural && natural.w > 0 && natural.h > 0 && window.w > 0;
  const h = known ? (window.w * natural.h) / natural.w : window.h;
  const box: Box = { x: window.x, y: window.y, w: window.w, h };
  return { image: { ...box }, window: { ...box } };
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
const sameBox = (a: Box, b: Box) => near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);

/** ¿Hay algo que aplicar? Compara con el estado de partida (tolerancia 0,01 px). */
export function isChanged(now: CropBoxes, initial: CropBoxes): boolean {
  return !sameBox(now.window, initial.window) || !sameBox(now.image, initial.image);
}

/** Cadena `inset()` de la ventana respecto al rectángulo de la imagen, en px de pantalla (`zoom`). */
export function windowInset(boxes: CropBoxes, zoom: number): string {
  const { image, window: win } = boxes;
  const top = (win.y - image.y) * zoom;
  const left = (win.x - image.x) * zoom;
  const right = (image.x + image.w - win.x - win.w) * zoom;
  const bottom = (image.y + image.h - win.y - win.h) * zoom;
  const px = (v: number) => `${Math.max(0, Math.round(v * 100) / 100)}px`;
  return `inset(${px(top)} ${px(right)} ${px(bottom)} ${px(left)})`;
}

export const CROP_HANDLE_PREFIX = "crop-";

/** `data-jav-handle="crop-nw"` → `nw`; cualquier otra cosa, null. */
export function cropHandleOf(attr: string | null | undefined): Handle | null {
  if (!attr || !attr.startsWith(CROP_HANDLE_PREFIX)) return null;
  const h = attr.slice(CROP_HANDLE_PREFIX.length);
  return ["nw", "n", "ne", "e", "se", "s", "sw", "w"].includes(h) ? (h as Handle) : null;
}
