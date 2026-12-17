import type { HomeDocument } from "./homeModel.ts";

export type Range = 28 | 56 | "all";
const DAY = 86_400_000;
const shortDate = new Intl.DateTimeFormat("es", { day: "numeric", month: "short", timeZone: "UTC" });
const clock = new Intl.DateTimeFormat("es", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

// Proyectamos el calendario local sobre días enteros, incluso si cambia el horario de verano.
export function calendarDay(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY;
}
export const dayLabel = (day: number) => shortDate.format(day * DAY);
export function savedLabel(iso: string, today: number, time = true) {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "Sin fecha";
  const day = calendarDay(date);
  if (day === today || day === today - 1) return (day === today ? "Hoy" : "Ayer") + (time ? ", " + clock.format(date) : "");
  return dayLabel(day) + (time ? " " + date.getFullYear() : "");
}

export function timelineItems(documents: readonly HomeDocument[]) {
  return documents.flatMap(doc => {
    const date = new Date(doc.updatedAt);
    return Number.isFinite(date.getTime()) ? [{ ...doc, day: calendarDay(date), time: date.getTime() }] : [];
  }).sort((a, b) => b.time - a.time || a.id.localeCompare(b.id));
}
export type TimelineItem = ReturnType<typeof timelineItems>[number];

export function timelineWindow(items: readonly TimelineItem[], today: number, range: Range) {
  const end = today;
  const days = range === "all" ? Math.max(28, end - (items.at(-1)?.day ?? end)) : range;
  const start = end - days;
  const visible = range === "all" ? items : items.filter(item => item.day >= start);
  const ticks = Array.from({ length: days === 28 ? 4 : 8 }, (_, i) => dayLabel(start + Math.round(i * days / (days === 28 ? 4 : 8))));
  return { start, end, days, ticks, visible };
}

// Tres posiciones como máximo. Los extremos agrupan los demás documentos sin perderlos al navegar.
export function timelineGroups(items: readonly TimelineItem[], selected: number) {
  if (!items.length) return [];
  const last = items.length - 1;
  const indices = Array.from({ length: Math.min(items.length, 3) }, (_, i) => Math.max(0, Math.min(last - 2, selected - 1)) + i);
  return indices.map((index, i) => {
    const active = selected === index;
    const first = !active && i === 0 ? 0 : index;
    const end = !active && i === indices.length - 1 ? last : index;
    const count = end - first + 1;
    const covers = count === 1 ? [items[index]!] : items.slice(first, Math.min(first + 4, end + 1));
    return { active, index, count, covers, newest: items[first]!, oldest: items[end]!, width: active ? 380 : count > 1 ? 200 : 280 };
  });
}

export function placeGroups<T extends ReturnType<typeof timelineGroups>[number]>(groups: T[], window: ReturnType<typeof timelineWindow>, width: number) {
  if (!groups.length) return [];
  const gap = 25;
  const min = 24;
  const scale = Math.min(1, (width - 56 - gap * (groups.length - 1)) / groups.reduce((sum, group) => sum + group.width, 0));
  let right = width - 32;
  let remaining = groups.reduce((sum, group) => sum + group.width * scale + gap, -gap);
  return groups.map(group => {
    const w = group.width * scale;
    const anchorDay = group.newest.day - group.oldest.day > 7 ? group.covers[Math.floor(group.covers.length / 2)]!.day : group.newest.day;
    const pin = 32 + Math.min(1, (anchorDay - window.start) / window.days) * (width - 64);
    const x = Math.max(min + remaining - w, Math.min(right, pin) - w);
    remaining -= w + gap;
    right = x - gap;
    return { ...group, x, w };
  });
}
