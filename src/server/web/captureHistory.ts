// Historial del navegador de captura (navegador integrado, spec 066): búsquedas y páginas visitadas, dato privado.
//
// Solo en memoria del servidor (decisión de la persona tras la revisión cruzada): nunca toca el disco, así que no hay
// archivo que proteger, ni propiedad entre procesos, ni carreras entre servidores que compartan `JAV_PRIVATE_DIR`. Se
// pierde al cerrar Jav; «Recordar sesiones» (cookies del navegador) no lo cambia. Solo lo leen y cambian los mensajes
// `capture:*` del WS del editor: nunca el RPC, el MCP ni los agentes.
import { randomBytes } from "node:crypto";
import {
  CAPTURE_SEARCH_LIMITS,
  cleanQuery,
  historyVisitOf,
  isSearchResultsPage,
  type CaptureHistoryEntry,
  type CaptureHistoryKind,
} from "../../core/web/captureSearch.ts";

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

const keyOf = (e: { kind: CaptureHistoryKind; text: string }) => `${e.kind}\0${e.text}`;

export function createCaptureHistory(options: CaptureHistoryOptions = {}): CaptureHistory {
  const now = options.now ?? Date.now;
  /** Más recientes primero, sin repetidos y con tope. */
  let entries: CaptureHistoryEntry[] = [];

  const add = (kind: CaptureHistoryKind, text: string) => {
    const e: CaptureHistoryEntry = { id: randomBytes(8).toString("hex"), kind, text, at: now() };
    entries = [e, ...entries.filter((x) => keyOf(x) !== keyOf(e))].slice(0, CAPTURE_SEARCH_LIMITS.historyEntries);
  };
  const list = () => entries.map((e) => ({ ...e }));

  return {
    list,
    addVisit(rawUrl) {
      const visit = historyVisitOf(rawUrl);
      if (visit && !isSearchResultsPage(visit)) add("visit", visit);
    },
    addSearch(query) {
      const q = cleanQuery(query);
      if (q) add("search", q);
    },
    remove(id) {
      const target = entries.find((e) => e.id === id);
      if (target) entries = entries.filter((e) => keyOf(e) !== keyOf(target));
      return list();
    },
    clear() {
      entries = [];
    },
  };
}
