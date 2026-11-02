import { stepSlide } from "../../lib/slides.ts";

/** Lógica pura del modo presentar (spec 029 · D3): teclas, escala y textos. `Presenter.tsx` solo pinta y conecta. */

export type PresenterAction = "next" | "prev" | "first" | "last" | "exit";

/** Forma mínima de un KeyboardEvent: así el mapeo es puro y se prueba sin DOM. */
export interface PresenterKey {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/** Milisegundos sin mover el ratón hasta ocultar el contador. */
export const COUNTER_IDLE_MS = 2000;

/**
 * Acción de una tecla, o null si no es del presentador. Con ⌘/Ctrl/⌥ no hay acción (salvo Esc), así los atajos del
 * navegador y del sistema siguen siendo suyos. ⇧ + espacio retrocede, como en los visores de diapositivas.
 */
export function presenterAction(e: PresenterKey): PresenterAction | null {
  if (e.key === "Escape") return "exit";
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  switch (e.key) {
    case "ArrowRight":
    case "ArrowDown":
    case "PageDown":
      return "next";
    case " ":
    case "Spacebar":
      return e.shiftKey ? "prev" : "next";
    case "ArrowLeft":
    case "ArrowUp":
    case "PageUp":
      return "prev";
    case "Home":
      return "first";
    case "End":
      return "last";
    default:
      return null;
  }
}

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

/** Lo que anuncia la región aria-live al cambiar de diapositiva. */
export function slideAnnouncement(index: number, count: number, name: string): string {
  const label = name.trim();
  return `Diapositiva ${index + 1} de ${count}${label ? `: ${label}` : ""}`;
}
