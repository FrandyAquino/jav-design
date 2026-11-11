import { stepSlide } from "../../lib/slides.ts";
import type { PresenterAction } from "../../lib/presentKeys.ts";

// La lógica de teclas vive en `lib/presentKeys.ts` para que también la use `state/presentationSession.ts`.
export * from "../../lib/presentKeys.ts";

/** Lógica pura del modo presentar (spec 029 · D3): navegación, escala y contador. `Presenter.tsx` solo pinta y conecta. */

/** Milisegundos sin mover el ratón hasta ocultar el contador. */
export const COUNTER_IDLE_MS = 2000;

/** Índice tras una acción de navegación (acotado, sin dar la vuelta). `exit` no mueve. */
export function applyAction(action: PresenterAction, index: number, count: number): number {
  if (count <= 0) return 0;
  if (action === "first") return 0;
  if (action === "last") return count - 1;
  if (action === "next") return stepSlide(index, 1, count);
  if (action === "prev") return stepSlide(index, -1, count);
  return clampIndex(index, count);
}

/** Índice válido para `count` diapositivas (la actual puede haber desaparecido al cambiar el documento). */
export function clampIndex(index: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(count - 1, Math.max(0, Math.floor(Number.isFinite(index) ? index : 0)));
}

/** Escala «contain»: la diapositiva entera dentro de la vista, sin deformar. Tamaños no válidos → 1. */
export function fitScale(slideW: number, slideH: number, viewW: number, viewH: number): number {
  if (!(slideW > 0 && slideH > 0 && viewW > 0 && viewH > 0)) return 1;
  return Math.min(viewW / slideW, viewH / slideH);
}

/** «3 / 12» (índice desde 0). */
export function counterText(index: number, count: number): string {
  return `${index + 1} / ${count}`;
}
