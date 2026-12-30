import { prefersReducedMotion } from "../../state/editorPreferences.ts";
import { useEditor } from "../../state/store.ts";

/**
 * Inercia de la Mano: al soltar un arrastre rápido, el lienzo sigue un poco y frena. Cualquier otro cambio de cámara
 * (rueda, encuadre, seguir al agente) o un nuevo clic la detienen: nunca compite con la persona.
 */
export interface PanSample {
  x: number;
  y: number;
  t: number;
}

/** Ventana de la que sale la velocidad y pausa que ya cuenta como «se detuvo antes de soltar» (ms). */
const WINDOW = 90;
const PAUSE = 50;
const TAU = 240;
const MIN_SPEED = 0.3;
const MAX_SPEED = 4;
const STOP_SPEED = 0.02;

/** Añade una muestra y olvida las que ya no cuentan. */
export function trackPan(samples: readonly PanSample[], next: PanSample): PanSample[] {
  return [...samples.filter((s) => next.t - s.t <= WINDOW), next];
}

/** Velocidad al soltar en px/ms, o `null` si el gesto fue lento o se detuvo antes. */
export function releaseVelocity(samples: readonly PanSample[], now: number): { x: number; y: number } | null {
  const last = samples.at(-1);
  const first = samples.find((s) => now - s.t <= WINDOW + PAUSE);
  if (!last || !first || now - last.t > PAUSE || last.t - first.t < 8) return null;
  const dt = last.t - first.t;
  const v = { x: (last.x - first.x) / dt, y: (last.y - first.y) / dt };
  const speed = Math.hypot(v.x, v.y);
  if (speed < MIN_SPEED) return null;
  const k = Math.min(1, MAX_SPEED / speed);
  return { x: v.x * k, y: v.y * k };
}

/** Desplazamiento total (px) a los `ms` de soltar: frenado exponencial, igual a cualquier frecuencia de pantalla. */
export const glideOffset = (v: number, ms: number): number => v * TAU * (1 - Math.exp(-ms / TAU));
export const glideEnded = (speed: number, ms: number): boolean => speed * Math.exp(-ms / TAU) < STOP_SPEED;

let frame = 0;
export function stopPanInertia() {
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
}

export function startPanInertia(samples: readonly PanSample[], now: number) {
  stopPanInertia();
  const v = prefersReducedMotion() ? null : releaseVelocity(samples, now);
  if (!v) return;
  const from = useEditor.getState().camera;
  const speed = Math.hypot(v.x, v.y);
  const { docId, pageId } = useEditor.getState();
  let expected = from;
  let start = 0;
  const step = (at: number) => {
    start ||= at;
    const s = useEditor.getState();
    const ms = at - start;
    if (s.camera !== expected || s.docId !== docId || s.pageId !== pageId || glideEnded(speed, ms)) {
      frame = 0;
      return;
    }
    s.setCamera({ ...from, x: from.x + glideOffset(v.x, ms), y: from.y + glideOffset(v.y, ms) });
    expected = useEditor.getState().camera;
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
}
