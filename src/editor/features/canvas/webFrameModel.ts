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

/** Lado mínimo (px de pantalla) con el que la vista nativa se muestra (ver `liveViewRect`). */
export const LIVE_MIN_SIDE = 40;

/**
 * Cámara al volver vivo un frame: conserva el zoom si el frame cabe y se puede usar, y desplaza lo mínimo para que el
 * frame y su barra (que mide lo que él, con un mínimo de `barMin` px) queden dentro del lienzo, fuera de las herramientas (`left`) y del
 * zoom (`bottom`). Solo cambia de escala lo justo: baja hasta que quepa, o sube hasta el lado mínimo de la vista
 * nativa, siempre dentro de `minZoom`–`maxZoom` (los del lienzo). Nunca encuadra «a pantalla completa» un frame que
 * ya se ve. `top` = espacio fijo arriba (las reglas, si están).
 */
export function enterWebFrameCamera(
  frame: Box,
  camera: Cam,
  size: { w: number; h: number },
  opts: { inset?: number; left?: number; bottom?: number; top?: number; barMin?: number; minZoom?: number; maxZoom?: number } = {},
): Cam {
  const { inset = 16, left = 64, bottom = 56, top = 0, barMin = 112, minZoom = 0.05, maxZoom = 8 } = opts;
  const minX = left + inset, maxX = size.w - inset;
  const minY = top + BAR_SPACE + inset, maxY = size.h - bottom;
  const availW = Math.max(1, maxX - minX), availH = Math.max(1, maxY - minY);
  const fit = Math.min(availW / frame.w, availH / frame.h);
  // Un pelo por encima del mínimo: `liveViewRect` compara en px y 77 × (40 / 77) puede quedar en 39,999…
  const usable = (LIVE_MIN_SIDE + 0.01) / Math.max(1e-6, Math.min(frame.w, frame.h));
  const z0 = camera.zoom > 0 ? camera.zoom : 1;
  let zoom = z0;
  if (zoom > fit) zoom = fit;
  if (zoom < usable) zoom = Math.min(usable, fit);
  zoom = Math.min(maxZoom, Math.max(minZoom, zoom));
  // Mismo centro en pantalla al cambiar de escala.
  const cx = frame.x + frame.w / 2, cy = frame.y + frame.h / 2;
  let x = camera.x + cx * z0 - cx * zoom;
  let y = camera.y + cy * z0 - cy * zoom;
  const shift = (start: number, len: number, lo: number, hi: number) =>
    len > hi - lo ? lo + (hi - lo - len) / 2 - start : start < lo ? lo - start : start + len > hi ? hi - (start + len) : 0;
  // La barra empieza en el borde izquierdo del frame y mide lo que él, con un mínimo: tiene que caber entera.
  const fx = x + frame.x * zoom, fw = frame.w * zoom, barW = Math.max(fw, barMin);
  const dx = barW > maxX - minX ? shift(fx, fw, minX, maxX) : shift(fx, barW, minX, maxX);
  x += dx;
  y += shift(y + frame.y * zoom, frame.h * zoom, minY, maxY);
  return { x, y, zoom };
}

/**
 * «Ajustar a la vista»: el frame tan grande como quepa (sube o baja la escala) y centrado en el hueco libre del lienzo,
 * con su barra encima y fuera de las herramientas (`left`) y del zoom (`bottom`). Mismos márgenes que
 * `enterWebFrameCamera`, siempre dentro de `minZoom`–`maxZoom`. Si ni al zoom mínimo cabe, queda centrado.
 */
export function fitWebFrameCamera(
  frame: Box,
  size: { w: number; h: number },
  opts: { inset?: number; left?: number; bottom?: number; top?: number; minZoom?: number; maxZoom?: number } = {},
): Cam {
  const { inset = 16, left = 64, bottom = 56, top = 0, minZoom = 0.05, maxZoom = 8 } = opts;
  const minX = left + inset, maxX = size.w - inset;
  const minY = top + BAR_SPACE + inset, maxY = size.h - bottom;
  const availW = Math.max(1, maxX - minX), availH = Math.max(1, maxY - minY);
  const w = Math.max(1e-6, frame.w), h = Math.max(1e-6, frame.h);
  const zoom = Math.min(maxZoom, Math.max(minZoom, Math.min(availW / w, availH / h)));
  return {
    x: minX + (availW - w * zoom) / 2 - frame.x * zoom,
    y: minY + (availH - h * zoom) / 2 - frame.y * zoom,
    zoom,
  };
}

/** ¿Hay algún zoom permitido con el que el frame mida el lado mínimo de la vista nativa? */
export function canShowLive(frame: Box, maxZoom = 8): boolean {
  return Math.min(frame.w, frame.h) * maxZoom >= LIVE_MIN_SIDE;
}

/** ¿Está girado o volteado? La vista nativa es un rectángulo recto: con transformación no puede ocupar el frame. */
export function isTransformed(rotation: unknown, flipX?: unknown, flipY?: unknown): boolean {
  const r = typeof rotation === "number" && Number.isFinite(rotation) ? ((rotation % 360) + 360) % 360 : 0;
  return (r > 0.01 && r < 359.99) || flipX === true || flipY === true;
}

/** Caja visual (eje alineado) de un frame girado sobre su centro: donde se apoya la barra del navegador. */
export function visualBox(frame: Box, rotation: number): Box {
  const rad = (rotation * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad)), s = Math.abs(Math.sin(rad));
  const w = frame.w * c + frame.h * s, h = frame.w * s + frame.h * c;
  return { x: frame.x + (frame.w - w) / 2, y: frame.y + (frame.h - h) / 2, w, h };
}
