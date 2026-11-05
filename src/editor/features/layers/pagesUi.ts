import { create } from "zustand";
import { PAGE_NAME_MAX, pageNameError } from "../../../core/model/pages.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { useEditor } from "../../state/store.ts";

/** Estado de la sección «Páginas» que no es del documento, compartido por el panel, sus filas, sus capas flotantes y las acciones. */

const OPEN_KEY = "jav.pages.open";

export const nameKey = (name: string) => name.trim().normalize("NFC").toLowerCase();

export type Anchor = { left: number; top: number; bottom: number; right: number };
/** `anchor: null` = aún sin medir (la paleta de comandos lo pide antes de que la fila sea visible): el panel lo resuelve al pintarla. */
export type Floating = { kind: "menu" | "delete"; pageId: string; anchor: Anchor | null; keyboard: boolean };
export type PlacedFloating = Floating & { anchor: Anchor };
/** Página que se acaba de pedir (crear o duplicar): al llegar el documento con ella, se activa. */
export type Pending = { docId: string; name: string; before: Set<string>; rename: boolean; at: number };

// Estado de la sección que no es del documento: renombrado en curso, última fila enfocada, menú abierto…
export const usePagesUi = create<{
  /** Sección desplegada (se recuerda en localStorage). Vive aquí para que la paleta de comandos pueda abrirla. */
  open: boolean;
  renaming: string | null;
  focusId: string | null;
  floating: Floating | null;
  pending: Pending | null;
  /** Fila a la que devolver el foco cuando llegue el siguiente documento (tras mover o borrar con teclado). */
  refocus: string | null;
  dnd: { dragging: string | null; over: { id: string; pos: "before" | "after" } | null };
}>(() => ({ open: loadOpen(), renaming: null, focusId: null, floating: null, pending: null, refocus: null, dnd: { dragging: null, over: null } }));

function loadOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) !== "0";
  } catch {
    return true;
  }
}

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

export function setPagesOpen(open: boolean) {
  usePagesUi.setState({ open });
  try {
    localStorage.setItem(OPEN_KEY, open ? "1" : "0");
  } catch {
    // Sin almacenamiento: el plegado no se recuerda.
  }
}

/** Muestra los paneles y despliega «Páginas» (en este orden: la fila nace ya visible y puede recibir el foco). */
export function revealPages() {
  useEditor.getState().setPanels(true);
  if (!usePagesUi.getState().open) setPagesOpen(true);
}

export const rowEl = (id: string) => document.querySelector<HTMLElement>(`[data-page-id="${CSS.escape(id)}"]`);

export const rectOf = (el: Element): Anchor => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, bottom: r.bottom, right: r.right };
};
