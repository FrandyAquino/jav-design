import { DOCUMENT_FILE_ID_RE } from "../../core/model/documentName.ts";

export interface RecentDocument { id: string; openedAt: number }
const KEY = "jav.recentDocuments";
const LIMIT = 40;

/** Private UI history, not document metadata. Malformed local storage never blocks startup. */
export function parseRecentDocuments(value: string | null): readonly RecentDocument[] {
  try {
    if (!value || value.length > 32_000) return [];
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    const entries = new Map<string, RecentDocument>();
    for (const item of parsed.slice(0, 200)) {
      if (!item || typeof item !== "object") continue;
      const { id, openedAt } = item as Record<string, unknown>;
      if (typeof id !== "string" || !DOCUMENT_FILE_ID_RE.test(id) || typeof openedAt !== "number" || !Number.isSafeInteger(openedAt) || openedAt <= 0) continue;
      if ((entries.get(id)?.openedAt ?? 0) < openedAt) entries.set(id, { id, openedAt });
    }
    return [...entries.values()].sort((a, b) => b.openedAt - a.openedAt).slice(0, LIMIT);
  } catch { return []; }
}

function read(): readonly RecentDocument[] {
  try { return parseRecentDocuments(localStorage.getItem(KEY)); } catch { return []; }
}
let recent = read();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());
function onStorage(event: StorageEvent) {
  if (event.key !== KEY && event.key !== null) return;
  recent = read();
  notify();
}
export const getRecentDocuments = () => recent;
export function subscribeRecentDocuments(listener: () => void) {
  if (listeners.size === 0 && typeof window !== "undefined") window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size && typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}
export function recordRecentDocument(id: string, openedAt = Date.now()) {
  if (!DOCUMENT_FILE_ID_RE.test(id) || !Number.isSafeInteger(openedAt) || openedAt <= 0) return;
  recent = [{ id, openedAt }, ...recent.filter(item => item.id !== id)].slice(0, LIMIT);
  try { localStorage.setItem(KEY, JSON.stringify(recent)); } catch { /* Keep the session history if storage is unavailable. */ }
  notify();
}
