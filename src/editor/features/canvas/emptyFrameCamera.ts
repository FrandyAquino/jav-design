import { clampZoom } from "../../lib/camera.ts";

/** Margen en px de pantalla alrededor del frame recién creado desde la página vacía. */
export const EMPTY_FRAME_MARGIN = 96;

/**
 * Cámara que encuadra un frame recién creado (caja del mundo) en un viewport de `view` px: nunca acerca por encima
 * del zoom actual, solo aleja lo necesario para que quepa con margen, y lo centra.
 */
export function frameCamera(box: { x: number; y: number; width: number; height: number }, view: { w: number; h: number }, zoom: number) {
  const fit = Math.min((view.w - EMPTY_FRAME_MARGIN * 2) / box.width, (view.h - EMPTY_FRAME_MARGIN * 2) / box.height);
  const next = clampZoom(Math.min(zoom, Math.max(fit, 0)));
  return { zoom: next, x: view.w / 2 - (box.x + box.width / 2) * next, y: view.h / 2 - (box.y + box.height / 2) * next };
}
