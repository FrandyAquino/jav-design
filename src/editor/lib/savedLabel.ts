/**
 * Estado de guardado de la barra superior: «Guardado hace …» a partir de `doc.meta.updatedAt`, que el servidor fija en
 * cada commit. Puro: devuelve la etiqueta y cuándo deja de ser válida, para que el
 * componente programe un solo temporizador en vez de refrescar a intervalos fijos.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Por debajo de esto se lee «hace un momento». */
export const SAVED_RECENT_MS = 45_000;

export interface SavedLabel {
  text: string;
  /** Milisegundos hasta que la etiqueta cambia; `null` si ya no cambia sola (fecha fija). */
  nextInMs: number | null;
}

const dateFormat = new Intl.DateTimeFormat("es", { day: "numeric", month: "short" });

export function savedLabel(updatedAt: string | undefined, now: number): SavedLabel | null {
  const at = updatedAt ? Date.parse(updatedAt) : NaN;
  if (!Number.isFinite(at)) return null;
  // Un reloj del cliente algo por detrás del servidor no debe dar «hace -3 s».
  const age = Math.max(0, now - at);
  if (age < SAVED_RECENT_MS) return { text: "Guardado hace un momento", nextInMs: SAVED_RECENT_MS - age };
  if (age < HOUR) {
    const minutes = Math.max(1, Math.round(age / MINUTE));
    // Cambia cuando el redondeo pasa al minuto siguiente (a la mitad de cada minuto).
    const next = (minutes + 0.5) * MINUTE - age;
    return { text: `Guardado hace ${minutes} min`, nextInMs: Math.max(1000, next) };
  }
  if (age < DAY) {
    const hours = Math.floor(age / HOUR);
    return { text: `Guardado hace ${hours} h`, nextInMs: (hours + 1) * HOUR - age };
  }
  return { text: `Guardado el ${dateFormat.format(at)}`, nextInMs: null };
}
