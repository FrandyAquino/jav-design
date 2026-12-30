import { DOCUMENT_FILE_ID_RE } from "../../core/model/documentName.ts";
import { cancelPendingClose, pendingClose, setPendingClose } from "./pendingClose.ts";
import { useEditor } from "./store.ts";

/**
 * Los otros documentos abiertos en esta ventana, junto al nombre del actual. Es navegación de la sesión (vive en
 * `sessionStorage`), no el historial de Recientes: cerrar una pestaña no cierra ni borra nada.
 */
export const MAX_TABS = 6;
const KEY = "jav.documentTabs";

/** Al pasar de `from` a `to`, el que se deja ocupa el hueco del que se abre: las demás pestañas no se mueven. */
export function switchTabs(tabs: readonly string[], from: string, to: string): string[] {
  if (from === to) return [...tabs];
  const at = tabs.indexOf(to);
  const rest = tabs.filter((id) => id !== to && id !== from);
  if (!from) return rest;
  rest.splice(at < 0 ? 0 : Math.min(at, rest.length), 0, from);
  return rest.slice(0, MAX_TABS);
}

export function parseTabs(value: string | null): string[] {
  try {
    const parsed: unknown = value && value.length < 4_000 ? JSON.parse(value) : null;
    return Array.isArray(parsed) ? [...new Set(parsed.filter((id): id is string => typeof id === "string" && DOCUMENT_FILE_ID_RE.test(id)))].slice(0, MAX_TABS) : [];
  } catch { return []; }
}

const read = (): string[] => {
  try { return parseTabs(sessionStorage.getItem(KEY)); } catch { return []; }
};
let tabs: readonly string[] = read();
let left = "";
const listeners = new Set<() => void>();
function set(next: readonly string[]) {
  tabs = next;
  try { sessionStorage.setItem(KEY, JSON.stringify(next)); } catch { /* Sin almacenamiento valen mientras viva la ventana. */ }
  for (const listener of listeners) listener();
}
export const getDocumentTabs = () => tabs;
/** El último documento que se dejó, si sigue entre las pestañas y existe (⌃Tab va y vuelve entre dos). */
export function previousDocument(available: readonly { id: string }[]): string | undefined {
  const alive = tabs.filter((id) => available.some((d) => d.id === id));
  return alive.includes(left) ? left : alive[0];
}
export const subscribeDocumentTabs = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
/** Pestañas quitadas en esta sesión, la última al final (⇧⌘T las devuelve). */
let closed: readonly string[] = [];
export function closeDocumentTab(id: string) {
  if (!tabs.includes(id)) return;
  closed = [...closed.filter((other) => other !== id), id].slice(-MAX_TABS * 2);
  set(tabs.filter((other) => other !== id));
}
/** La última pestaña quitada que aún existe y no está abierta. No la saca de la lista: eso lo hace abrirla. */
export function lastClosedDocument(available: readonly { id: string }[]): string | undefined {
  const { docId } = useEditor.getState();
  return closed.findLast((id) => id !== docId && !tabs.includes(id) && available.some((d) => d.id === id));
}

/** Prepara el cierre del documento actual y devuelve a cuál ir, o `undefined` si no hay otro abierto. */
export function closeCurrentDocument(available: readonly { id: string }[]): string | undefined {
  const { docId } = useEditor.getState();
  const next = previousDocument(available.filter((d) => d.id !== docId));
  setPendingClose(next ? { from: docId, to: next } : null);
  return next;
}

useEditor.subscribe((state, previous) => {
  if (!state.connected && previous.connected) cancelPendingClose();
  if (state.docId && state.docId !== previous.docId) {
    left = previous.docId ?? "";
    closed = closed.filter((id) => id !== state.docId);
    set(switchTabs(tabs, left, state.docId));
    const closing = pendingClose();
    if (closing?.from === left && closing.to === state.docId) closeDocumentTab(left);
    cancelPendingClose();
  }
});
