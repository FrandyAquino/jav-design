import type { RecentDocument } from "../../state/recentDocuments.ts";

/** Home sorting stays metadata-only; visual previews use a separate bounded read-only service. */
export interface HomeDocument { id: string; name: string; updatedAt: string }
export type HomeView = "recent" | "projects" | "systems";

const collator = new Intl.Collator("es", { numeric: true });
const dateFormat = new Intl.DateTimeFormat("es", { day: "numeric", month: "short", year: "numeric" });
const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toLocaleLowerCase("es");

export function searchMatches(name: string, query: string): boolean {
  if (!query) return true;
  return normalize(name).includes(normalize(query));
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
