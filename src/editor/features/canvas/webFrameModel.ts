// Geometría del frame web vivo. Puro: sin DOM ni React.
//
// La vista nativa del escritorio (WebContentsView) se pinta encima de todo el DOM y no se puede recortar ni escalar
// por CSS: o se ve entera dentro del lienzo, o se oculta y el frame enseña por qué. Así nunca tapa paneles, menús,
// diálogos ni el chrome del lienzo.

export interface Box { x: number; y: number; w: number; h: number }
export interface Cam { x: number; y: number; zoom: number }

export const HIDDEN: Box = Object.freeze({ x: 0, y: 0, w: 0, h: 0 });
/** Alto (px de pantalla) que se reserva encima del frame para su barra. */
export const BAR_SPACE = 48;

/** Caja del frame en píxeles de cliente: `frame` en el mundo, `viewport` = caja del lienzo en el cliente. */
export function frameOnScreen(frame: Box, camera: Cam, viewport: Box): Box {
  const z = camera.zoom > 0 ? camera.zoom : 1;
  return { x: viewport.x + camera.x + frame.x * z, y: viewport.y + camera.y + frame.y * z, w: frame.w * z, h: frame.h * z };
}

const cross = (a: Box, b: Box) => a.w > 0 && a.h > 0 && b.w > 0 && b.h > 0 && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (a: Box, b: Box) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.w <= b.x + b.w + 0.5 && a.y + a.h <= b.y + b.h + 0.5;

export type LiveView = { rect: Box; hidden: null } | { rect: Box; hidden: "outside" | "covered" | "small" };

/**
 * Rectángulo que se publica a la vista nativa. Fuera del lienzo (aunque sea en parte), bajo el chrome del lienzo o
 * bajo una capa abierta (menú, diálogo, paleta, aviso), la vista se oculta: `hidden` dice el motivo.
 */
export function liveViewRect(frame: Box, viewport: Box, covers: readonly Box[]): LiveView {
  if (!(frame.w >= 40 && frame.h >= 40)) return { rect: HIDDEN, hidden: "small" };
  if (!inside(frame, viewport)) return { rect: HIDDEN, hidden: "outside" };
  if (covers.some((c) => cross(frame, c))) return { rect: HIDDEN, hidden: "covered" };
  return { rect: { x: Math.round(frame.x), y: Math.round(frame.y), w: Math.round(frame.w), h: Math.round(frame.h) }, hidden: null };
}

/**
 * Cámara que encuadra el frame entero en el lienzo, con su barra encima, sin pasar de 100 %. `size` = tamaño del
 * lienzo (px), `inset` = margen en cada lado y `left` el que ocupa la barra de herramientas.
 */
export function fitWebFrame(frame: Box, size: { w: number; h: number }, inset = 24, left = 64): Cam {
  const availW = Math.max(1, size.w - left - inset * 2);
  const availH = Math.max(1, size.h - BAR_SPACE - inset * 2);
  const zoom = Math.max(0.05, Math.min(1, availW / frame.w, availH / frame.h));
  const x = left + inset + (availW - frame.w * zoom) / 2 - frame.x * zoom;
  const y = BAR_SPACE + inset + (availH - frame.h * zoom) / 2 - frame.y * zoom;
  return { x, y, zoom };
}
