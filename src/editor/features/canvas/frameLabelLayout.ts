import type { ScreenRect } from '../../lib/dom.ts';

export interface LabelOrigin { x: number; y: number }
export interface FrameLabelPosition { x: number; y: number; maxWidth: number; clamped: boolean }

/** El origen compartido mueve las etiquetas; su tipografía conserva píxeles de pantalla. */
export function frameLabelPosition(rect: ScreenRect, origin: LabelOrigin, viewportWidth: number, topInset: number): FrameLabelPosition {
  const clamped = rect.y - 20 < topInset && rect.y + rect.h > topInset + 20;
  return {
    x: rect.x - origin.x,
    y: (clamped ? topInset : rect.y - 20) - origin.y,
    // `width:max-content` conserva el ancho intrínseco; la reserva derecha reproduce el shrink-to-fit anterior.
    maxWidth: Math.max(0, Math.min(Math.max(rect.w, 60), 320, viewportWidth - rect.x)),
    clamped,
  };
}

/** Alto de la fila de una etiqueta y aire hasta la siguiente. */
const LABEL_ROW = 16;
const LABEL_GAP = 6;

/**
 * Posición de todas: la de un frame estrecho (a poco zoom) se recorta donde empieza la vecina, nunca la pisa. En una
 * columna de frames bajos no hay hueco que repartir: la que caería encima de otra se queda sin ancho (no se pinta).
 * `keep` gana siempre (la seleccionada); si no, la de más arriba.
 */
export function frameLabelPositions(rects: readonly ScreenRect[], origin: LabelOrigin, viewportWidth: number, topInset: number, keep: (index: number) => boolean = () => false): FrameLabelPosition[] {
  const out = rects.map((r) => frameLabelPosition(r, origin, viewportWidth, topInset));
  const order = out.map((_, i) => i).sort((a, b) => out[a]!.x - out[b]!.x);
  order.forEach((i, at) => {
    const label = out[i]!;
    for (let k = at + 1; k < order.length; k++) {
      const next = out[order[k]!]!;
      const room = next.x - label.x;
      if (room >= label.maxWidth + LABEL_GAP) break;
      if (room < 1 || Math.abs(next.y - label.y) >= LABEL_ROW) continue;
      label.maxWidth = Math.max(0, room - LABEL_GAP);
      break;
    }
  });
  const column = out.map((_, i) => i).sort((a, b) => Number(keep(b)) - Number(keep(a)) || out[a]!.y - out[b]!.y || b - a);
  const kept: FrameLabelPosition[] = [];
  for (const i of column) {
    const label = out[i]!;
    if (kept.some((k) => Math.abs(k.x - label.x) < 1 && Math.abs(k.y - label.y) < LABEL_ROW)) label.maxWidth = 0;
    else kept.push(label);
  }
  return out;
}

/** El DOM redondea coordenadas transformadas: no escribir estilos por ruido menor a 1/1024 px. */
export const sameLabelCoordinate = (a: number, b: number): boolean => Math.abs(a - b) < 1 / 1024;

/** Ancho del grupo de acciones de la etiqueta (dos botones de 20 px y su separación). */
export const FRAME_ACTIONS_W = 44;
/** Con un frame más estrecho que esto en pantalla, las acciones van fuera, a su derecha, para no pisar el nombre. */
export const FRAME_ACTIONS_INSIDE_MIN = 200;

/** Posición de las acciones (pantalla completa, interactuar) en la fila de la etiqueta, alineadas al borde derecho. */
export function frameActionsPosition(rect: ScreenRect, origin: LabelOrigin, viewportWidth: number, topInset: number): { x: number; y: number } {
  const label = frameLabelPosition(rect, origin, viewportWidth, topInset);
  const right = rect.x + rect.w;
  const x = rect.w >= FRAME_ACTIONS_INSIDE_MIN ? Math.min(right, viewportWidth - 4) - FRAME_ACTIONS_W : right + 6;
  return { x: x - origin.x, y: label.y - 3 };
}
