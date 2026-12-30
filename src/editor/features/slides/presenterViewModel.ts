// Vista del presentador y presentar en una ventana (spec 036 · T11): cuentas y textos puros, sin DOM, store ni React.
// `presenterKeyCommand` lo comparte la escucha de teclado de la ventana del público (T12).
import type { AudienceStatus, PresentView } from "../../state/presentSessionTypes.ts";
import { presenterCommand, type PresenterCommand, type PresenterKey } from "../../lib/presentKeys.ts";

/** Lo mínimo del destino de una tecla para decidir si es suya (un botón, un campo…). */
export interface KeyTarget {
  tagName: string;
  role: string | null;
  isContentEditable: boolean;
  /** Tiene `href` (un `a` sin él no es un enlace). */
  hasHref?: boolean;
}

const ACTIVATABLE_TAGS = new Set(["BUTTON", "SELECT", "SUMMARY"]);
const ACTIVATABLE_ROLES = new Set(["button", "switch", "menuitem", "menuitemradio", "menuitemcheckbox", "radio", "tab", "option", "checkbox", "link"]);
const EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA"]);

/** ¿El destino escribe texto? Entonces todas las teclas son suyas salvo Esc. */
export function isEditableTarget(t: KeyTarget | null): boolean {
  return !!t && (t.isContentEditable || EDITABLE_TAGS.has(t.tagName.toUpperCase()));
}

/** ¿Espacio y Enter activan el destino? (botones de la barra, «Reintentar», cerrar la ayuda…) */
export function isActivatableTarget(t: KeyTarget | null): boolean {
  if (!t) return false;
  const tag = t.tagName.toUpperCase();
  if (ACTIVATABLE_TAGS.has(tag) || (tag === "A" && t.hasHref)) return true;
  return t.role !== null && ACTIVATABLE_ROLES.has(t.role);
}

/** Comandos que mantener pulsada la tecla no debe repetir: L, D, S, T, V, P… alternarían sin parar. */
const REPEATABLE = new Set<PresenterCommand["kind"]>(["nav", "zoom", "digit"]);

/**
 * Comando de una tecla para la escucha en captura de cualquiera de las dos ventanas, o null si la tecla sigue su
 * camino. Espacio y Enter sobre un control enfocado se dejan pasar (si no, no se podría activar un botón con el
 * teclado); en un campo de texto solo Esc es de la presentación. Con IME en curso, nada.
 */
export function presenterKeyCommand(
  e: PresenterKey & { code?: string; repeat?: boolean; isComposing?: boolean },
  target: KeyTarget | null,
  gotoPending: boolean,
): PresenterCommand | null {
  if (e.isComposing) return null;
  if (isEditableTarget(target) && e.key !== "Escape") return null;
  if ((e.key === " " || e.key === "Spacebar" || e.key === "Enter") && isActivatableTarget(target)) return null;
  const cmd = presenterCommand(e, gotoPending);
  if (!cmd || (e.repeat && !REPEATABLE.has(cmd.kind))) return null;
  return cmd;
}

/** Índice del siguiente elemento enfocable al pulsar Tab dentro del diálogo (el foco da la vuelta). */
export function nextFocusIndex(count: number, current: number, back: boolean): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return back ? count - 1 : 0;
  return (current + (back ? -1 : 1) + count) % count;
}

// --- Notas ---------------------------------------------------------------------------------------------------------

export const NOTES_SIZE_KEY = "jav.presenter.notesSize";
export const NOTES_SIZE_MIN = 14;
export const NOTES_SIZE_MAX = 32;
export const NOTES_SIZE_STEP = 2;
export const NOTES_SIZE_DEFAULT = 18;

/** Tamaño guardado (texto de `localStorage`, que cualquiera pudo tocar): fuera de rango, impar o basura → 18. */
export function parseNotesSize(raw: string | null | undefined): number {
  if (raw == null || !/^\d{1,3}$/.test(raw.trim())) return NOTES_SIZE_DEFAULT;
  const n = Number(raw.trim());
  if (n < NOTES_SIZE_MIN || n > NOTES_SIZE_MAX || (n - NOTES_SIZE_MIN) % NOTES_SIZE_STEP !== 0) return NOTES_SIZE_DEFAULT;
  return n;
}

export function stepNotesSize(size: number, dir: 1 | -1): number {
  return Math.min(NOTES_SIZE_MAX, Math.max(NOTES_SIZE_MIN, size + dir * NOTES_SIZE_STEP));
}

export const NOTES_EMPTY = "Esta diapositiva no tiene notas. Escríbelas en el panel Diapositivas.";

// --- Barra superior y público --------------------------------------------------------------------------------------

export interface AudienceChip {
  /** `other`: la diapositiva se ve en la otra ventana; `here`: en esta (con V). */
  where: "other" | "here";
  text: string;
  tip: string;
}

export function audienceChip(audience: AudienceStatus): AudienceChip {
  if (audience === "open") return { where: "other", text: "Público: otra ventana", tip: "El público ve la diapositiva en la otra ventana" };
  return { where: "here", text: "Público: esta ventana", tip: "Pulsa V para mostrar la diapositiva en esta ventana" };
}

export interface AudienceBand {
  message: string;
  hint: string | null;
  /** Texto del primer botón (reabrir la ventana). El segundo siempre es «Presentar aquí». */
  retry: string;
}

/** Banda bajo la barra superior: solo con la vista del presentador y la ventana bloqueada o cerrada. */
export function audienceBand(view: PresentView, audience: AudienceStatus): AudienceBand | null {
  if (view !== "presenter") return null;
  if (audience === "blocked") {
    return {
      message: "No se pudo abrir la ventana del público.",
      hint: "El navegador bloqueó la ventana emergente: permítela para este sitio y vuelve a intentarlo.",
      retry: "Reintentar",
    };
  }
  if (audience === "closed") return { message: "Cerraste la ventana del público.", hint: null, retry: "Abrir de nuevo" };
  return null;
}

/** «Sigue: Cierre» (la barra lo dice cuando «Siguiente» no cabe) o «Última diapositiva». */
export function nextLabel(name: string | null): string {
  if (name === null) return "Última diapositiva";
  const label = name.trim();
  return `Sigue: ${label || "Sin nombre"}`;
}

/** Nombre accesible del temporizador: lo que se ve, más si está en pausa. */
export function timerLabel(elapsed: string, paused: boolean): string {
  return `Tiempo transcurrido: ${elapsed}${paused ? ", en pausa" : ""}`;
}

// --- Ayuda «?» ----------------------------------------------------------------------------------------------------

export interface HelpRow {
  keys: string[];
  label: string;
}

/** Tabla de «Atajos de la presentación» (la de la spec, en el mismo orden). `mac` decide ⌘ o Ctrl. */
export function helpRows(mac: boolean): HelpRow[] {
  return [
    { keys: ["→", "↓", "Espacio", "AvPág"], label: "Siguiente" },
    { keys: ["←", "↑", "⇧Espacio", "RePág"], label: "Anterior" },
    { keys: ["Inicio", "Fin"], label: "Primera · última" },
    { keys: ["Número", "↵"], label: "Ir a la diapositiva" },
    { keys: ["L"], label: "Láser" },
    { keys: ["D"], label: "Dibujar" },
    { keys: ["S"], label: "Foco" },
    { keys: ["E"], label: "Borrar dibujos de esta diapositiva" },
    { keys: ["+", "−", "Z"], label: "Acercar · alejar · encajar" },
    { keys: [mac ? "⌘ + rueda" : "Ctrl + rueda", "Pellizco"], label: "Zoom al puntero" },
    { keys: ["Rueda", "Arrastrar"], label: "Panear con zoom o desplazar un frame alto" },
    { keys: ["↓", "↑", "Espacio"], label: "Un frame alto se desplaza antes de cambiar" },
    { keys: ["A"], label: "Ajustar ⇄ tamaño real (100 %)" },
    { keys: ["T"], label: "Diapositivas ⇄ tour" },
    { keys: ["V"], label: "Vista del presentador ⇄ diapositiva" },
    { keys: ["P"], label: "Pausar o reanudar el temporizador" },
    { keys: ["F"], label: "Pantalla completa" },
    { keys: ["?"], label: "Atajos de la presentación" },
    { keys: ["Esc"], label: "Subir un nivel o terminar" },
  ];
}
