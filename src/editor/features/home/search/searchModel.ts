import type { HomeDocument } from "../homeModel.ts";
import { calendarDay, savedLabel, timelineGroups, type TimelineItem } from "../timelineModel.ts";

export const SCOPES = [
  { id: "all", name: "Todo" }, { id: "project", name: "Proyectos" },
  { id: "page", name: "Páginas" }, { id: "component", name: "Componentes" },
] as const;
export type Scope = typeof SCOPES[number]["id"];
export interface Entry { kind: "page" | "screen" | "component"; name: string; pageId: string; nodeId?: string }
export interface SearchIndex {
  complete: boolean;
  projects: { id: string; updatedAt: string; entries: Entry[] }[];
}
export type Destination = Entry | { kind: "project" | "date"; name: string };
export interface SearchHit { doc: HomeDocument; match: Destination; rank: number }
export const fold = (term: string) => term.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es").trim();
const month = new Intl.DateTimeFormat("es", { month: "long" });
const dateLabel = new Intl.DateTimeFormat("es", { day: "numeric", month: "long", year: "numeric" });

export function buildSearch(documents: readonly HomeDocument[], catalog: SearchIndex | null, today: number) {
  const byId = new Map(catalog?.projects.map(project => [project.id, project]));
  const counts = { all: documents.length, project: documents.length, page: 0, component: 0 };
  let complete = !!catalog?.complete;
  const rows = documents.filter(doc => Number.isFinite(Date.parse(doc.updatedAt))).map(doc => {
    const record = byId.get(doc.id);
    const date = new Date(doc.updatedAt);
    const valid = record && (doc.updatedAt === record.updatedAt || Date.parse(record.updatedAt) === date.getTime());
    if (!valid) complete = false;
    const short = savedLabel(doc.updatedAt, today, false);
    const dateName = dateLabel.format(date);
    const dates = [fold(short), fold(month.format(date)), fold(dateName), String(date.getFullYear()),
      new Date(calendarDay(date) * 86400000).toISOString().slice(0,10)];
    const entries = (valid ? record.entries : []).map(entry => {
      if (entry.kind !== "screen") counts[entry.kind]++;
      return { entry, key: fold(entry.name) };
    });
    return { doc, name: fold(doc.name), time: date.getTime(), dates, dateName, short, entries };
  }).sort((a, b) => b.time - a.time || a.doc.id.localeCompare(b.doc.id));
  return { rows, counts, complete: complete && rows.length === documents.length };
}

// Un destino por proyecto. Preferimos el nombre exacto sobre una coincidencia parcial.
export function findProjects(model: ReturnType<typeof buildSearch>, query: string, scope: Scope) {
  const key = fold(query);
  const hits: SearchHit[] = [];
  if (!key) return hits;
  for (const row of model.rows) {
    const { doc } = row;
    let match: Destination | undefined;
    if ((scope === "all" || scope === "project") && row.name.includes(key)) match = { kind: "project", name: doc.name };
    if (scope !== "project" && !(match && row.name === key)) {
      for (const item of row.entries) {
        if (scope !== "all" && item.entry.kind !== scope) continue;
        if (item.key === key) { match = item.entry; break; }
        if (!match && item.key.includes(key)) match = item.entry;
      }
    }
    if (!match && (scope === "all" || scope === "project") && key.length >= 3 && row.dates.some(value => value.startsWith(key))) {
      match = { kind: "date", name: fold(row.short) === key ? row.short : row.dateName };
    }
    if (match) hits.push({ doc, match, rank: hits.length + 1 });
  }
  return hits;
}

export const HISTORY_KEY = "jav.home.search.v1";
export function readHistory(value: string | null): string[] {
  try {
    if (!value || value.length > 4096) return [];
    const terms: unknown = JSON.parse(value);
    if (!Array.isArray(terms)) return [];
    return terms.filter((item): item is string => typeof item === "string" && item.length <= 120 && !!fold(item)).slice(0, 3);
  } catch { return []; }
}

export function addHistory(history: readonly string[], query: string) {
  const next = query.trim();
  return next && next.length <= 120 ? [next, ...history.filter(item => fold(item) !== fold(next))].slice(0, 3) : [...history];
}

export function suggestions(model: ReturnType<typeof buildSearch>, history: string[], scope: Scope) {
  const choices = new Map<string, string>();
  function add(name: string) {
    const key = fold(name);
    if (key && !choices.has(key)) choices.set(key, name);
  }
  for (const term of history) if (findProjects(model, term, scope).length) add(term);
  for (const { doc, entries } of model.rows) {
    if (choices.size >= 3) break;
    if (scope === "all" || scope === "project") add(doc.name);
    if (scope !== "project") {
      const candidate = entries.find(item => (scope === "all" || scope === item.entry.kind) && !choices.has(item.key));
      if (candidate) add(candidate.entry.name);
    }
  }
  return [...choices.values()].slice(0, 3).map(term => ({ term, hits: findProjects(model, term, scope) }));
}

// Si una pila tiene una única coincidencia la elevamos en su ubicación original.
// Si hay varias, cada una conserva una posición navegable en el resultado.
export function matchGroups(items: readonly TimelineItem[], hits: SearchHit[], selected: number) {
  const index = new Map(hits.map(hit => [hit.doc.id, hit]));
  const original = timelineGroups(items, 0);
  const groups = original.map(group => {
    const matches = items.slice(group.index, group.index + group.count).filter(item => index.has(item.id));
    const doc = matches[0];
    const hit = doc ? index.get(doc.id) : undefined;
    const covers = doc && group.count > 1 ? [doc, ...group.covers.filter(item => item.id !== doc.id)].slice(0, 4) : group.covers;
    return { ...group, covers, hit, matchedCount: matches.length };
  });
  if (groups.some(group => group.matchedCount > 1)) {
    const matching = items.filter(item => index.has(item.id));
    return timelineGroups(matching, selected).map(group => {
      const doc = matching[group.index]!;
      return { ...group, covers: [doc], count: 1, index: items.indexOf(doc), hit: index.get(doc.id), matchedCount: 1 };
    });
  }
  return groups;
}
