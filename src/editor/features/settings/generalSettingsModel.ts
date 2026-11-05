import { effectiveReducedMotion, type EditorTheme, type MotionPreference } from "../../lib/editorPreferences.ts";

/** Copy y reglas del diálogo de Ajustes generales (puro, probado en tests/editor/features/settings). */

export const GENERAL_SETTINGS_TITLE = "Ajustes generales";
/** Entrada del menú del engranaje y de la paleta de comandos. */
export const GENERAL_SETTINGS_MENU_LABEL = "Ajustes generales…";
export const GENERAL_SETTINGS_TIP = "Tema, animaciones, zoom y flechas del editor";

export const THEME_OPTIONS: { value: EditorTheme; label: string }[] = [
  { value: "dark", label: "Oscuro" },
  { value: "light", label: "Claro" },
];
export const THEME_NOTE = "Solo cambia los paneles del editor: tus diseños, capturas y exportaciones conservan sus colores.";

export const MOTION_OPTIONS: { value: MotionPreference; label: string }[] = [
  { value: "system", label: "Según el sistema" },
  { value: "reduce", label: "Siempre" },
];

/** Qué pasa ahora con las animaciones del editor, para la nota bajo «Reducir animaciones». */
export function motionStatus(motion: MotionPreference, systemReduces: boolean): string {
  if (!effectiveReducedMotion(motion, systemReduces)) return "Ahora: animaciones completas. El sistema no pide reducirlas.";
  if (motion === "reduce") return "Ahora: animaciones reducidas en paneles, menús y diálogos.";
  return "Ahora: animaciones reducidas porque lo pide el sistema.";
}

export const INVERT_ZOOM_LABEL = "Invertir dirección del zoom";
export const INVERT_ZOOM_NOTE = "Con ⌘/Ctrl + rueda o pellizco. El desplazamiento del lienzo y de los frames no cambia.";

export const NUDGE_LABEL = "Flechas";
export const NUDGE_SHIFT_LABEL = "Mayús + flechas";
export const NUDGE_NOTE = "Px que se mueve la selección en el lienzo. De 0,1 a 1000; admite decimales.";

/** Pie del diálogo: guardado automático o aviso si el navegador no deja guardar. */
export function saveStatus(saved: boolean): { text: string; warn: boolean } {
  return saved
    ? { text: "Los cambios se aplican y se guardan al momento en este navegador.", warn: false }
    : { text: "Este navegador no deja guardar ajustes: los cambios valen hasta que recargues.", warn: true };
}

export const RESET_LABEL = "Restablecer";
export const RESET_TIP = "Volver a Oscuro, animaciones según el sistema, zoom normal y flechas de 1 y 10 px";

/** Valor de un paso para el campo: coma decimal, sin ceros sobrantes. */
export const formatNudge = (n: number): string => String(n).replace(".", ",");
