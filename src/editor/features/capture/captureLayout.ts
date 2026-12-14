/**
 * Presentación del panel del navegador integrado: ampliado a todo el espacio de trabajo o junto al lienzo. Solo
 * presentación local (no viaja al servidor ni cambia la captura); vuelve a «junto al lienzo» al cerrar el navegador.
 */
let maximized = false;
const listeners = new Set<() => void>();

export const isCaptureMaximized = (): boolean => maximized;

export function subscribeCaptureLayout(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export function setCaptureMaximized(next: boolean): void {
  if (next === maximized) return;
  maximized = next;
  listeners.forEach((fn) => fn());
}

export const toggleCaptureMaximized = (): void => setCaptureMaximized(!maximized);
