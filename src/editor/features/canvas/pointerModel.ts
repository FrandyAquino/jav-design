// Sensibilidad del puntero en el lienzo: umbrales en píxeles de pantalla (nunca del mundo, así no cambian con el zoom),
// bloqueo de eje con Mayús e histéresis de los imanes. Puro: sin DOM, store ni React.
import type { WorldGuide } from "./snap.ts";
import type { WorldGap } from "./spacingModel.ts";

/** Distancia (px de pantalla) que separa un clic de un arrastre según el puntero. Un dedo tiembla más que un ratón. */
export const DRAG_SLOP = { mouse: 3, pen: 5, touch: 8 } as const;

export function dragSlop(pointerType: string | undefined): number {
  return pointerType === "touch" ? DRAG_SLOP.touch : pointerType === "pen" ? DRAG_SLOP.pen : DRAG_SLOP.mouse;
}

/** ¿El puntero se alejó del punto de inicio el umbral o más? Ambos en px de pantalla. */
export function pastDragSlop(start: { x: number; y: number }, now: { x: number; y: number }, pointerType: string | undefined): boolean {
  return Math.hypot(now.x - start.x, now.y - start.y) >= dragSlop(pointerType);
}

/** Mayús al mover: solo el eje dominante; el otro queda en 0. Empate: horizontal. */
export function lockAxis(dx: number, dy: number, shift: boolean): { dx: number; dy: number } {
  if (!shift) return { dx, dy };
  return Math.abs(dx) >= Math.abs(dy) ? { dx, dy: 0 } : { dx: 0, dy };
}

/** Eje que Mayús deja quieto; null sin Mayús. */
export const lockedAxis = (dx: number, dy: number, shift: boolean): "x" | "y" | null => (!shift ? null : Math.abs(dx) >= Math.abs(dy) ? "y" : "x");

/** Un imán ya enganchado no se suelta hasta alejarse `SNAP_RELEASE` veces el umbral de entrada. */
export const SNAP_RELEASE = 1.75;

type AxisHold = { dx: number; guides: WorldGuide[]; gaps: WorldGap[] } | null;
export interface SnapHold { x: AxisHold; y: AxisHold }
export const NO_HOLD: SnapHold = { x: null, y: null };

interface Snapped { dx: number; dy: number; guides: WorldGuide[]; gaps: WorldGap[] }

const EPS = 1e-9;
const isX = (g: WorldGuide) => g.w === 0;

/**
 * Histéresis de los imanes al mover. `raw` es el desplazamiento sin imán y `snapped` lo que propone `smartMove` con
 * el umbral de entrada `limit` (mundo). Un eje que acaba de engancharse se conserva mientras el desplazamiento sin imán
 * siga a menos de `limit × SNAP_RELEASE` del valor enganchado: el objeto no tiembla entre dos posiciones al pasar
 * despacio por el borde del umbral. Cada eje es independiente. `locked` (Mayús): ese eje se queda en 0 y suelta su imán.
 */
export function holdSnap(hold: SnapHold, raw: { dx: number; dy: number }, snapped: Snapped, limit: number, locked: "x" | "y" | null = null): Snapped & { hold: SnapHold } {
  const release = limit * SNAP_RELEASE;
  const axis = (key: "x" | "y"): { v: number; hold: AxisHold; guides: WorldGuide[]; gaps: WorldGap[] } => {
    if (key === locked) return { v: 0, hold: null, guides: [], gaps: [] };
    const r = key === "x" ? raw.dx : raw.dy;
    const s = key === "x" ? snapped.dx : snapped.dy;
    const guides = snapped.guides.filter((g) => (key === "x" ? isX(g) : !isX(g)));
    const gaps = snapped.gaps.filter((g) => g.axis === key);
    if (Math.abs(s - r) > EPS || guides.length || gaps.length) {
      const held = { dx: s, guides, gaps };
      return { v: s, hold: held, guides, gaps };
    }
    const prev = hold[key];
    if (prev && Math.abs(r - prev.dx) <= release) return { v: prev.dx, hold: prev, guides: prev.guides, gaps: prev.gaps };
    return { v: r, hold: null, guides: [], gaps: [] };
  };
  const x = axis("x");
  const y = axis("y");
  return { dx: x.v, dy: y.v, guides: [...x.guides, ...y.guides], gaps: [...x.gaps, ...y.gaps], hold: { x: x.hold, y: y.hold } };
}

/**
 * Margen extra (px de pantalla) del área de agarre de un tirador de esquina, a cada lado del cuadrado de 8 px. En cajas
 * pequeñas se reduce para no tapar el cuerpo: así una capa diminuta se sigue pudiendo mover desde dentro.
 */
export function cornerGrabPad(w: number, h: number): number {
  const side = Math.min(w, h);
  return side >= 40 ? 4 : side >= 20 ? 2 : 0;
}
