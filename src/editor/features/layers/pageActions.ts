import { create } from "zustand";
import { copyPageName, MAX_PAGES, nextPageName, PAGE_NAME_MAX, pageNameError } from "../../../core/model/pages.ts";
import type { JavDocument, JavPage } from "../../../core/model/types.ts";
import { sendOps } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { pageMoveIndex, visiblePages } from "../libraries/sharedLibrariesModel.ts";

export const nameKey = (name: string) => name.trim().normalize("NFC").toLowerCase();

export type Anchor = { left: number; top: number; bottom: number; right: number };
export type Floating = { kind: "menu" | "delete"; pageId: string; anchor: Anchor; keyboard: boolean };
/** Página que se acaba de pedir (crear o duplicar): al llegar el documento con ella, se activa. */
type Pending = { docId: string; name: string; before: Set<string>; rename: boolean; at: number };

// Estado de la sección que no es del documento: renombrado en curso, última fila enfocada, menú abierto…
export const usePagesUi = create<{
  renaming: string | null;
  focusId: string | null;
  floating: Floating | null;
  pending: Pending | null;
  /** Fila a la que devolver el foco cuando llegue el siguiente documento (tras mover o borrar con teclado). */
  refocus: string | null;
  dnd: { dragging: string | null; over: { id: string; pos: "before" | "after" } | null };
}>(() => ({ renaming: null, focusId: null, floating: null, pending: null, refocus: null, dnd: { dragging: null, over: null } }));

/** Mensajes del núcleo (`pageNameError`) → copy de la UI (A1). `null` = vale. */
export function uiNameError(name: string, doc: JavDocument, exceptId: string): string | null {
  const err = pageNameError(name, doc, exceptId);
  if (!err) return null;
  if (err.startsWith("ya existe")) return "Ya hay una página con ese nombre";
  if (err.includes("@")) return "No puede empezar por @ ni ser *";
  if (err.includes("saltos de línea")) return "Sin saltos de línea ni los caracteres < > { } ` \\";
  if (err.includes("como máximo")) return `Como máximo ${PAGE_NAME_MAX} caracteres`;
  return "Nombre no válido";
}

export const rowEl = (id: string) => document.querySelector<HTMLElement>(`[data-page-id="${CSS.escape(id)}"]`);

// ——— Acciones ———

export function createPage() {
  const { doc, docId, pageId } = useEditor.getState();
  if (!doc || doc.pages.length >= MAX_PAGES) return;
  const name = nextPageName(doc);
  const at = doc.pages.findIndex((p) => p.id === pageId);
  usePagesUi.setState({ pending: { docId, name, before: new Set(doc.pages.map((p) => p.id)), rename: true, at: Date.now() } });
  sendOps([{ op: "addPage", name, index: at < 0 ? doc.pages.length : at + 1 }], "Nueva página");
}

export function duplicatePage(page: JavPage) {
  const { doc, docId } = useEditor.getState();
  if (!doc || doc.pages.length >= MAX_PAGES) return;
  const name = copyPageName(doc, page.name);
  usePagesUi.setState({ pending: { docId, name, before: new Set(doc.pages.map((p) => p.id)), rename: false, at: Date.now() } });
  sendOps([{ op: "duplicatePage", page: page.id, name }], "Duplicar página");
}

/**
 * Mueve la página a la posición final `index` entre las visibles (0 = la primera); las páginas ocultas de
 * librería (spec 032) no cuentan y el índice real de `movePage` sale de `pageMoveIndex`.
 */
export function movePage(pageId: string, index: number, keepFocus: boolean) {
  const doc = useEditor.getState().doc;
  if (!doc) return;
  const real = pageMoveIndex(doc, pageId, index);
  if (real === null) return;
  if (keepFocus) usePagesUi.setState({ refocus: pageId });
  sendOps([{ op: "movePage", page: pageId, index: real }], "Mover página");
}

/** Borra sin preguntar. Si era la activa, antes activa la siguiente (o la anterior si era la última). */
export function deletePage(pageId: string, keepFocus: boolean) {
  const s = useEditor.getState();
  const doc = s.doc;
  const shown = doc ? visiblePages(doc) : [];
  if (!doc || shown.length <= 1) return;
  const i = shown.findIndex((p) => p.id === pageId);
  if (i < 0) return;
  const neighbor = (shown[i + 1] ?? shown[i - 1])!;
  if (s.pageId === pageId) s.setPage(neighbor.id);
  // El foco pasa a la fila vecina (la que ocupa su sitio), como al borrar una capa.
  if (keepFocus) usePagesUi.setState({ refocus: neighbor.id });
  sendOps([{ op: "deletePage", page: pageId }], "Borrar página");
}

/** Borrar desde el menú o el teclado: vacía, directo; con capas, diálogo de confirmación. */
export function requestDelete(page: JavPage, anchor: Anchor, keyboard: boolean) {
  const doc = useEditor.getState().doc;
  if (!doc || visiblePages(doc).length <= 1) return;
  if (page.children.length === 0) {
    usePagesUi.setState({ floating: null });
    deletePage(page.id, keyboard);
  } else {
    usePagesUi.setState({ floating: { kind: "delete", pageId: page.id, anchor, keyboard } });
  }
}

export const rectOf = (el: Element): Anchor => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, bottom: r.bottom, right: r.right };
};

