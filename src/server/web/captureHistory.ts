// Historial privado del navegador de captura. Solo lo lee y cambia el WS del editor.
import { randomBytes } from "node:crypto";
import {
  CAPTURE_SEARCH_LIMITS,
  cleanQuery,
  historyEntryOf,
  historyVisitOf,
  isSearchResultsPage,
  type CaptureHistoryEntry,
  type CaptureHistoryKind,
} from "../../core/web/captureSearch.ts";
import { captureHistoryFile } from "./captureHistoryFile.ts";
import { desktopSearchOf, desktopVisitOf } from "./captureHistoryPrivacy.ts";

export interface CaptureHistoryOptions {
  now?(): number;
}

export interface CaptureHistory {
  /** Más recientes primero; sin repetidos (mismo tipo y texto); como mucho `historyEntries`. */
  list(): CaptureHistoryEntry[];
  /** Página visitada (URL cruda de la pestaña; se queda en `origen + ruta`). Ignora lo que no es http(s). */
  addVisit(rawUrl: unknown): void;
  /** Texto buscado (en una línea y con tope). */
  addSearch(query: unknown): void;
  /** Quita una entrada (y sus repetidas); devuelve lo que queda. */
  remove(id: string): CaptureHistoryEntry[];
  /** Vacía el historial. */
  clear(): void;
}

export interface DesktopCaptureHistory extends CaptureHistory {
  /** Desactiva el historial persistente de inmediato. Al habilitarlo, espera la carga antes de usarlo. */
  setRemember(enabled: boolean): Promise<void>;
  /** Confirma la escritura o el borrado pendiente. Un error sin datos privados permite reintentar. */
  flush(): Promise<void>;
  /** Última visita restaurable del perfil vigente, solo con «Recordar sesiones». */
  lastVisit(): string | null;
}

const keyOf = (e: { kind: CaptureHistoryKind; text: string }) => `${e.kind}\0${e.text}`;

function historyEntries(now: () => number, entries: CaptureHistoryEntry[] = []) {
  return {
    list: () => entries.map((e) => ({ ...e })),
    add(kind: CaptureHistoryKind, text: string) {
      const e: CaptureHistoryEntry = { id: randomBytes(8).toString("hex"), kind, text, at: now() };
      entries = [e, ...entries.filter((x) => keyOf(x) !== keyOf(e))].slice(0, CAPTURE_SEARCH_LIMITS.historyEntries);
    },
    remove(id: string) {
      const target = entries.find((e) => e.id === id);
      if (!target) return false;
      entries = entries.filter((e) => keyOf(e) !== keyOf(target));
      return true;
    },
    clear() {
      entries = [];
    },
    lastVisit: () => entries.find((e) => e.kind === "visit")?.text ?? null,
  };
}

/** El servidor web usa una lista en memoria. */
export function createCaptureHistory(options: CaptureHistoryOptions = {}): CaptureHistory {
  const entries = historyEntries(options.now ?? Date.now);

  return {
    list: entries.list,
    addVisit(rawUrl) {
      const visit = historyVisitOf(rawUrl);
      if (visit && !isSearchResultsPage(visit)) entries.add("visit", visit);
    },
    addSearch(query) {
      const q = cleanQuery(query);
      if (q) entries.add("search", q);
    },
    remove(id) {
      entries.remove(id);
      return entries.list();
    },
    clear: entries.clear,
  };
}

function readEntries(raw: unknown[]): CaptureHistoryEntry[] {
  const limit = CAPTURE_SEARCH_LIMITS.historyEntries;
  const ids = new Set<string>();
  const keys = new Set<string>();
  const entries: CaptureHistoryEntry[] = [];
  // Conservar el orden de inserción aunque el reloj haya retrocedido.
  for (const item of raw.slice(0, limit * 2)) {
    const entry = historyEntryOf(item);
    if (!entry || ids.has(entry.id) || keys.has(keyOf(entry))) continue;
    const safe = entry.kind === "visit" ? desktopVisitOf(entry.text) : desktopSearchOf(entry.text);
    if (safe !== entry.text) continue;
    ids.add(entry.id);
    keys.add(keyOf(entry));
    entries.push(entry);
    if (entries.length === limit) break;
  }
  return entries;
}

/** Un solo servidor nativo posee el directorio, bajo el candado de instancia de Electron. */
export async function createDesktopCaptureHistory(dir: string, remember: boolean): Promise<DesktopCaptureHistory> {
  const file = captureHistoryFile(dir);
  const temporary = historyEntries(Date.now);
  let saved: ReturnType<typeof historyEntries> | null = null;
  let restore = false;
  const loadSaved = async () => {
    const snapshot = await file.load();
    // Un borrado o un cambio de perfil durante la lectura tiene prioridad.
    if (!remember || saved) return;
    temporary.clear();
    saved = historyEntries(Date.now, readEntries(snapshot?.entries ?? []));
    restore = snapshot?.restore === true;
  };
  if (remember) await loadSaved();
  let loading: Promise<void> | undefined;
  let pending: { entries: CaptureHistoryEntry[]; restore: boolean } | undefined;
  let saving: Promise<void> | undefined;
  const active = () => (remember ? saved : null) ?? temporary;

  const flush = (): Promise<void> => {
    if (saving) return saving;
    if (!pending) return Promise.resolve();
    saving = (async () => {
      try {
        while (pending) {
          const snapshot = pending;
          pending = undefined;
          try {
            await file.save(snapshot.entries, snapshot.restore);
          } catch {
            // Si cambió durante la escritura, el estado más reciente también contiene el borrado.
            if (pending) continue;
            pending = snapshot;
            throw new Error("No se pudo guardar o borrar el historial del navegador de captura.");
          }
        }
      } finally {
        saving = undefined;
      }
    })();
    return saving;
  };

  const persist = (snapshot: CaptureHistoryEntry[]) => {
    pending = { entries: snapshot, restore };
    void flush().catch(() => {});
  };

  const add = (kind: CaptureHistoryKind, text: string | null) => {
    if (!text) return;
    const entries = active();
    entries.add(kind, text);
    if (entries === saved) persist(entries.list());
  };

  return {
    list: () => active().list(),
    addVisit(url) {
      const visit = desktopVisitOf(url);
      if (remember && saved) {
        // Si la última página se excluye, guardar solo la decisión de no abrir una visita anterior.
        const changed = restore !== !!visit;
        restore = !!visit;
        if (changed && !visit) persist(saved.list());
      }
      add("visit", visit);
    },
    addSearch: (query) => add("search", desktopSearchOf(query)),
    remove(id) {
      const entries = active();
      if (entries.remove(id) && entries === saved) persist(entries.list());
      return entries.list();
    },
    clear() {
      temporary.clear();
      // Sustituir la lista también si hay una lectura en curso: esa lectura ya no puede restaurarla.
      saved = historyEntries(Date.now);
      restore = false;
      persist([]);
    },
    async setRemember(enabled) {
      if (enabled !== remember) temporary.clear();
      remember = enabled;
      if (!enabled || saved) return;
      loading ??= loadSaved().finally(() => { loading = undefined; });
      await loading;
    },
    flush,
    lastVisit: () => (remember && restore ? saved?.lastVisit() : null) ?? null,
  };
}
