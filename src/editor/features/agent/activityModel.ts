import type { ActorKind } from "../../../core/agents/activityActor.ts";
import { EDITOR_SIGNATURE } from "../../../core/agents/signature.ts";

/**
 * Vista de «Actividad» (Pen ha4WG · Estado 11): todo se deriva del texto que el servidor ya escribe en el feed
 * (`describeBatch` + intención opcional «Intención · …»); no hay datos nuevos ni se reinterpreta qué cambió.
 */

/** Familia de un cambio: decide el color del chip, de la barra del resumen y el grupo de su leyenda. */
export type ActivityCategory = "style" | "move" | "create" | "delete" | "history" | "other";
export type ActivityIcon = "border" | "fill" | "text" | "size" | "move" | "create" | "paste" | "delete" | "rename" | "undo" | "redo" | "kit" | "edit";
export type ActivityFilter = "all" | "people" | "agents";

export interface ActivityKind {
  /** Texto del chip («Borde», «Mover», «Pegar de Pen»). */
  label: string;
  icon: ActivityIcon;
  category: ActivityCategory;
  /** La frase sin la intención: «cambió el borde de frame «div»». */
  text: string;
}

interface EntryLike {
  at: string;
  agent: string;
  actor?: ActorKind;
  summary: string;
}

const MAX_INTENT = 24;
const clip = (s: string) => (s.length > MAX_INTENT ? `${s.slice(0, MAX_INTENT - 1).trimEnd()}…` : s);
/** Verbos con los que empieza cada frase de `describeBatch` (y los resúmenes propios del servidor). Fin de palabra con
 *  lookahead y no `\b`: `\b` es ASCII y no corta tras «ó». */
const VERB = /^(insertó|cambió|borró|movió|reemplazó|duplicó|repitió|creó|renombró|Unión|Resta|Intersección|Exclusión|Kit|Renombrar|Deshacer|Rehacer)(?=\s|$)/u;
const starts = (text: string, words: readonly string[]) => words.some((w) => text === w || text.startsWith(`${w} `));

/** Qué propiedad dice la frase «cambió X de …»: la primera manda. Solo posición = mover. */
function changed(text: string): Omit<ActivityKind, "text"> {
  const what = text.slice("cambió ".length);
  if (/^la posición [XY]( y la posición [XY])? de /u.test(what)) return { label: "Mover", icon: "move", category: "move" };
  if (what.startsWith("el borde") || what.startsWith("la terminación del borde") || what.startsWith("las uniones del borde")) return { label: "Borde", icon: "border", category: "style" };
  if (what.startsWith("el relleno") || what.startsWith("el color")) return { label: "Relleno", icon: "fill", category: "style" };
  if (what.startsWith("el texto") || what.startsWith("la fuente") || what.startsWith("el tamaño de letra") || what.startsWith("el peso de letra")) return { label: "Texto", icon: "text", category: "style" };
  if (what.startsWith("el ancho") || what.startsWith("el alto")) return { label: "Tamaño", icon: "size", category: "style" };
  if (what.startsWith("el nombre")) return { label: "Renombrar", icon: "rename", category: "other" };
  return { label: "Editar", icon: "edit", category: "style" };
}

function byVerb(text: string): Omit<ActivityKind, "text"> {
  if (text.startsWith("Deshacer")) return { label: "Deshacer", icon: "undo", category: "history" };
  if (text.startsWith("Rehacer")) return { label: "Rehacer", icon: "redo", category: "history" };
  if (starts(text, ["insertó", "creó", "duplicó", "repitió"])) return { label: "Crear", icon: "create", category: "create" };
  if (text.startsWith("Kit")) return { label: "Kit", icon: "kit", category: "create" };
  if (text.startsWith("borró")) return { label: "Borrar", icon: "delete", category: "delete" };
  if (text.startsWith("movió")) return { label: "Mover", icon: "move", category: "move" };
  if (text.startsWith("cambió")) return changed(text);
  if (starts(text, ["renombró", "Renombrar"])) return { label: "Renombrar", icon: "rename", category: "other" };
  if (starts(text, ["Unión", "Resta", "Intersección", "Exclusión"])) return { label: "Combinar", icon: "edit", category: "style" };
  return { label: "Editar", icon: "edit", category: "other" };
}

/**
 * Chip de una entrada. Con intención («Pegar de Pen · insertó…») el chip es la intención y la familia sale del verbo,
 * así el resumen sigue agrupando por lo que pasó en el documento.
 */
export function activityKind(summary: string): ActivityKind {
  const at = summary.indexOf(" · ");
  if (at > 0) {
    const rest = summary.slice(at + 3);
    if (VERB.test(rest)) {
      const intent = summary.slice(0, at).trim();
      const base = byVerb(rest);
      return { ...base, label: clip(intent), icon: /pegar/iu.test(intent) ? "paste" : base.icon, text: shorten(rest) };
    }
  }
  return { ...byVerb(summary), text: shorten(summary) };
}

/** Solo presentación: «cambió la posición X y la posición Y de …» se lee «cambió X e Y de …» (Pen · «Desc Text»). */
function shorten(text: string): string {
  return text.replace(/^cambió la posición X y la posición Y de /u, "cambió X e Y de ").replace(/^cambió la posición ([XY]) de /u, "cambió $1 de ");
}

/**
 * ¿Lo hizo una persona? Con actor comprobado manda el servidor («Persona: Nova» también es persona; un agente que
 * firme «Tú» no lo es). Sin origen comprobado (`unknown` o servidor anterior) solo cuenta la firma reservada «Tú»,
 * para clasificar el filtro; el destello y «editada por un agente» nunca se deciden aquí.
 */
export const isPerson = (entry: { agent: string; actor?: ActorKind }) =>
  entry.actor === "human" || ((entry.actor === undefined || entry.actor === "unknown") && entry.agent === EDITOR_SIGNATURE);
export const authorLabel = (agent: string) => (agent === EDITOR_SIGNATURE ? "Persona" : agent);

export function filterActivity<T extends EntryLike>(entries: readonly T[], filter: ActivityFilter): T[] {
  if (filter === "all") return [...entries];
  return entries.filter((e) => (filter === "people") === isPerson(e));
}

export function activityCounts(entries: readonly EntryLike[]): Record<ActivityFilter, number> {
  const people = entries.reduce((n, e) => n + (isPerson(e) ? 1 : 0), 0);
  return { all: entries.length, people, agents: entries.length - people };
}

/** Partes de la frase: lo que va entre «comillas» se destaca (Pen · «Desc Target»). */
export function descriptionParts(text: string): { text: string; strong: boolean }[] {
  const parts: { text: string; strong: boolean }[] = [];
  const re = /«[^»]*»/gu;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index), strong: false });
    parts.push({ text: m[0], strong: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), strong: false });
  return parts;
}

const pad = (n: number) => String(n).padStart(2, "0");
const SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"];
const WEEKDAY = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

export const clockTime = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "--:--:--" : `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
const hourMinute = (t: number) => {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const dayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

/** «Hoy · 15 dic», «Ayer · 14 dic» o «lun · 8 dic» (con año si no es el actual). */
export function dayLabel(t: number, now: number = Date.now()): string {
  const d = new Date(t);
  const date = `${d.getDate()} ${SHORT[d.getMonth()]}${d.getFullYear() === new Date(now).getFullYear() ? "" : ` ${d.getFullYear()}`}`;
  if (dayKey(t) === dayKey(now)) return `Hoy · ${date}`;
  if (dayKey(t) === dayKey(now - 86_400_000)) return `Ayer · ${date}`;
  return `${WEEKDAY[d.getDay()]} · ${date}`;
}

export interface ActivityDay<T> {
  key: string;
  label: string;
  /** «15:34 – 15:43» (o una sola hora si todo cayó en el mismo minuto). */
  range: string;
  entries: T[];
}

/** Entradas (ya en orden, la más reciente primero) partidas por día local, con su rango de horas. */
export function groupByDay<T extends EntryLike>(entries: readonly T[], now: number = Date.now()): ActivityDay<T>[] {
  const days: ActivityDay<T>[] = [];
  for (const e of entries) {
    const t = Date.parse(e.at);
    const key = Number.isFinite(t) ? dayKey(t) : "?";
    const last = days.at(-1);
    if (last?.key === key) last.entries.push(e);
    else days.push({ key, label: Number.isFinite(t) ? dayLabel(t, now) : "Sin fecha", range: "", entries: [e] });
  }
  for (const day of days) {
    const times = day.entries.map((e) => Date.parse(e.at)).filter(Number.isFinite);
    if (!times.length) continue;
    const from = hourMinute(Math.min(...times));
    const to = hourMinute(Math.max(...times));
    day.range = from === to ? from : `${from} – ${to}`;
  }
  return days;
}

export interface SummarySlice {
  key: string;
  label: string;
  category: ActivityCategory;
  count: number;
}

/** Leyenda del resumen: crear y pegar comparten familia, como en el diseño («Crear y pegar»). */
function sliceOf(kind: ActivityKind): { key: string; label: string } {
  switch (kind.category) {
    case "create":
      return { key: "create", label: kind.icon === "paste" ? "Crear y pegar" : "Crear" };
    case "move":
      return { key: "move", label: "Mover" };
    case "delete":
      return { key: "delete", label: "Borrar" };
    case "history":
      return { key: "history", label: "Deshacer y rehacer" };
    case "style":
      return { key: `style:${kind.label}`, label: kind.label };
    default:
      return { key: "other", label: "Otros" };
  }
}

/** «Resumen de la sesión»: cuántos cambios, en cuánto tiempo y su reparto por familia (de más a menos). */
export function sessionSummary(entries: readonly EntryLike[]): { total: number; minutes: number; slices: SummarySlice[] } {
  const slices = new Map<string, SummarySlice>();
  // De la más reciente a la más antigua: a igual número, la leyenda empieza por lo último que pasó (como el diseño).
  for (const e of [...entries].reverse()) {
    const kind = activityKind(e.summary);
    const { key, label } = sliceOf(kind);
    const slice = slices.get(key);
    if (slice) {
      slice.count += 1;
      // Si alguna entrada de crear fue un pegado, la leyenda lo dice.
      if (key === "create" && label === "Crear y pegar") slice.label = label;
    } else slices.set(key, { key, label, category: kind.category, count: 1 });
  }
  const times = entries.map((e) => Date.parse(e.at)).filter(Number.isFinite);
  const minutes = times.length ? Math.round((Math.max(...times) - Math.min(...times)) / 60_000) : 0;
  return { total: entries.length, minutes, slices: [...slices.values()].sort((a, b) => b.count - a.count) };
}

/** «7 cambios · 9 min», «1 cambio · menos de 1 min», «40 cambios · 1 h 5 min». */
export function summaryLine(total: number, minutes: number): string {
  const n = `${total} ${total === 1 ? "cambio" : "cambios"}`;
  const time = minutes < 1 ? "menos de 1 min" : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
  return `${n} · ${time}`;
}
