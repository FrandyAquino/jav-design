// Geometría del frame vivo (Interactuar en el sitio). Puro: sin DOM ni React.
//
// Un frame más alto que lo que cabe en pantalla se convierte en una «ventana» del alto visible con su contenido
// desplazable, como una página real. Al entrar y al salir la cámara se compensa con el desplazamiento: el contenido
// no salta en pantalla.

export interface Rect { x: number; y: number; w: number; h: number }
export interface Cam { x: number; y: number; zoom: number }

/** Márgenes (px de pantalla) que la ventana deja libres arriba (etiqueta del frame) y abajo (barra del modo vivo). */
export const LIVE_INSETS = { top: 32, bottom: 64 } as const;

export interface LiveEntry {
  /** Alto de la ventana en unidades del mundo (≤ alto del frame). */
  windowH: number;
  /** Desplazamiento inicial del contenido (mundo). */
  scrollTop: number;
  camera: Cam;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Ventana, desplazamiento y cámara al entrar. `frame` en el mundo, `viewH` en px de pantalla. */
export function liveEntry(frame: Rect, camera: Cam, viewH: number, insets: { top: number; bottom: number } = LIVE_INSETS): LiveEntry {
  const z = camera.zoom > 0 ? camera.zoom : 1;
  const avail = Math.max(1, (viewH - insets.top - insets.bottom) / z);
  if (!(frame.h > avail)) return { windowH: Math.max(1, frame.h), scrollTop: 0, camera };
  const windowH = avail;
  // Lo que se ve arriba del todo sigue arriba: el contenido arranca en esa altura.
  const visibleTop = (insets.top - camera.y) / z;
  const scrollTop = clamp(visibleTop - frame.y, 0, frame.h - windowH);
  let y = camera.y + scrollTop * z;
  // Si el borde de la página impidió compensarlo del todo, se encuadra la ventana entera.
  const top = y + frame.y * z;
  if (top < insets.top) y += insets.top - top;
  const bottom = y + (frame.y + windowH) * z;
  if (bottom > viewH - insets.bottom) y -= bottom - (viewH - insets.bottom);
  return { windowH, scrollTop, camera: { ...camera, y } };
}

/** Cámara al salir: deshace el desplazamiento para que el frame entero reaparezca sin mover el contenido. */
export function liveExitCamera(camera: Cam, scrollTop: number, scrollLeft = 0): Cam {
  const z = camera.zoom > 0 ? camera.zoom : 1;
  return { ...camera, x: camera.x - scrollLeft * z, y: camera.y - scrollTop * z };
}

/** Elemento desplazable de la cadena (del más interior al exterior) que puede moverse en el sentido del gesto. */
export interface ScrollBox { left: number; top: number; maxLeft: number; maxTop: number }

export function scrollOwner(chain: readonly ScrollBox[], dx: number, dy: number): number {
  const can = (b: ScrollBox) =>
    (dy > 0 && b.top < b.maxTop - 0.5) || (dy < 0 && b.top > 0.5) || (dx > 0 && b.left < b.maxLeft - 0.5) || (dx < 0 && b.left > 0.5);
  return chain.findIndex(can);
}

/** Forma mínima de un KeyboardEvent (puro y probado sin DOM). */
export interface LiveKey { key: string; code?: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }

/**
 * ¿Pasa esta tecla al editor con un frame vivo? Solo zoom, paleta, paneles, presentar y salir del modo: el resto se
 * queda en el frame (flechas, espacio y páginas desplazan su contenido; nada edita ni mueve capas a ciegas). Esc lo
 * resuelve el propio frame vivo antes.
 */
export function passesLiveKey(e: LiveKey): boolean {
  const mod = e.metaKey || e.ctrlKey;
  const key = e.key.toLowerCase();
  if (mod && !e.altKey) return ["=", "+", "-", "0", "k", "enter"].includes(key) || e.code === "Backslash";
  if (mod && e.altKey) return key === "enter";
  if (!mod && !e.altKey && e.shiftKey) return e.code === "Digit0" || e.code === "Digit1" || e.code === "Digit2" || e.code === "KeyI";
  return e.key === "?";
}
