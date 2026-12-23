import { foldText } from "../../../core/model/text.ts";
import type { RecentDocument } from "../../state/recentDocuments.ts";

/** Home sorting stays metadata-only; visual previews use a separate bounded read-only service. */
export interface HomeDocument { id: string; name: string; updatedAt: string }
export type HomeView = "recent" | "projects" | "systems";

const collator = new Intl.Collator("es", { numeric: true });
const dateFormat = new Intl.DateTimeFormat("es", { day: "numeric", month: "short", year: "numeric" });

/** `text` conserva los separadores; `phrase` los iguala a un espacio para que «dashboard-ventas» sea «dashboard ventas». */
export interface SearchKey { text: string; phrase: string; words: string[] }
export function searchKey(value: string): SearchKey {
  const text = foldText(value);
  const words = text.split(/[\s\-_./]+/).filter(Boolean);
  return { text, phrase: words.join(" "), words };
}

/** 0 no coincide · 1 están todas las palabras · 2 la frase seguida · 3 el nombre entero · 4 idéntico, con sus separadores. */
export function matchRank(name: SearchKey, query: SearchKey): number {
  if (!query.text) return 0;
  if (name.text === query.text) return 4;
  // Sin palabras solo quedan separadores: se buscan tal cual para no vaciar la lista al empezar a escribir «_borrador».
  if (!query.phrase) return name.text.includes(query.text) ? 2 : 0;
  if (name.phrase === query.phrase) return 3;
  if (name.phrase.includes(query.phrase)) return 2;
  return query.words.every(word => name.phrase.includes(word)) ? 1 : 0;
}

export function searchMatches(name: string, query: string): boolean {
  const key = searchKey(query);
  return !key.text || matchRank(searchKey(name), key) > 0;
}

export function projectRows<T extends HomeDocument>(documents: readonly T[], recent: readonly RecentDocument[], query: string, view: "recent" | "projects"): T[] {
  const opened = new Map(recent.filter(item => Number.isFinite(item.openedAt) && item.openedAt > 0).map(item => [item.id, item.openedAt]));
  const modified = (item: HomeDocument) => { const value = Date.parse(item.updatedAt); return Number.isFinite(value) ? value : 0; };
  return documents.filter(item => searchMatches(item.name, query)).sort((a, b) => {
    if (view === "recent") {
      const aOpened = opened.get(a.id), bOpened = opened.get(b.id);
      // Actually opened documents precede modified-only fallback entries.
      if (aOpened !== undefined || bOpened !== undefined) {
        const difference = (bOpened ?? 0) - (aOpened ?? 0);
        if (difference) return difference;
      }
      const difference = modified(b) - modified(a);
      if (difference) return difference;
    }
    return collator.compare(a.name, b.name) || a.id.localeCompare(b.id);
  });
}

export function documentDate(item: HomeDocument, recent: readonly RecentDocument[]): { label: string; dateTime?: string; text: string } {
  const opened = recent.find(entry => entry.id === item.id && Number.isFinite(entry.openedAt) && entry.openedAt > 0);
  const value = opened ? opened.openedAt : Date.parse(item.updatedAt);
  const label = opened ? "Abierto" : "Modificado";
  if (!Number.isFinite(value)) return { label, text: "Fecha no disponible" };
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return { label, text: "Fecha no disponible" };
  return { label, dateTime: date.toISOString(), text: dateFormat.format(date) };
}
