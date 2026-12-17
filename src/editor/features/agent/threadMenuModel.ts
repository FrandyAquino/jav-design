import { foldText } from "../../../core/model/text.ts";

/** Lo mínimo de una conversación que necesita el menú: así se prueba sin construir hilos enteros. */
export interface ThreadLike {
  id: string;
  title: string;
  updatedAt: string;
}

export interface ThreadGroup<T extends ThreadLike> {
  label: string;
  items: T[];
}

const DAY = 86_400_000;
const MONTHS = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"];

/** Medianoche local del día de `t`: los grupos siguen el calendario de la persona, no ventanas de 24 h. */
const startOfDay = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/**
 * Grupo de una fecha en Conversaciones (Pen · «Esta semana», «Noviembre»): los últimos 7 días naturales van juntos;
 * lo anterior, por mes (con año si no es el actual). Fechas ilegibles van al final, en «Antes».
 */
export function threadGroupLabel(iso: string, now: number = Date.now()): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "Antes";
  if (t >= startOfDay(now) - 6 * DAY) return "Esta semana";
  const d = new Date(t);
  const month = MONTHS[d.getMonth()]!;
  return d.getFullYear() === new Date(now).getFullYear() ? month : `${month} ${d.getFullYear()}`;
}

/** Fecha de la derecha de cada fila: «Ahora» (< 1 min), la hora de hoy o «14 dic». */
export function threadDate(iso: string, now: number = Date.now()): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  if (now - t < 60_000) return "Ahora";
  const d = new Date(t);
  if (t >= startOfDay(now)) return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const day = `${d.getDate()} ${SHORT[d.getMonth()]}`;
  return d.getFullYear() === new Date(now).getFullYear() ? day : `${day} ${d.getFullYear()}`;
}

/**
 * Conversaciones filtradas por título (sin tildes ni mayúsculas) y agrupadas por fecha, la más reciente primero.
 * Vista derivada: no cambia ni reordena el store.
 */
export function groupThreads<T extends ThreadLike>(threads: readonly T[], query: string, now: number = Date.now()): ThreadGroup<T>[] {
  const q = foldText(query.trim());
  const list = threads
    .filter((t) => !q || foldText(t.title).includes(q))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const groups: ThreadGroup<T>[] = [];
  for (const t of list) {
    const label = threadGroupLabel(t.updatedAt, now);
    const last = groups.at(-1);
    if (last?.label === label) last.items.push(t);
    else groups.push({ label, items: [t] });
  }
  return groups;
}
