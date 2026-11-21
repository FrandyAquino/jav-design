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

/** El DOM redondea coordenadas transformadas: no escribir estilos por ruido menor a 1/1024 px. */
export const sameLabelCoordinate = (a: number, b: number): boolean => Math.abs(a - b) < 1 / 1024;
