// Ventana del público (spec 036 · D1, D9): decisiones puras de doble clic y pista (el teclado es `presenterKeyCommand`, el mismo de la ventana principal). Sin DOM.
import type { PresentTool } from "../../lib/presentKeys.ts";

/** La pista se ve 3 s al abrirse la ventana (D9). */
export const AUDIENCE_HINT_MS = 3000;
/** Sin mover el ratón, el cursor desaparece (como el contador de la 029). */
export const AUDIENCE_IDLE_MS = 2000;

/** Doble clic = pantalla completa, salvo dibujando: ahí dos clics seguidos son dos puntos de tinta. */
export function dblClickTogglesFullscreen(tool: PresentTool): boolean {
  return tool !== "draw";
}
