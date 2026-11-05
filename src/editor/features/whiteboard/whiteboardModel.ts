import { locate } from "../../../core/model/tree.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import type { KeyLike } from "../canvas/interactKeys.ts";
import type { Tool } from "../../state/store.ts";

/**
 * Modo pizarra (Sprint 6), puro: estado local del editor para planificar con notas y formas junto al agente. Nunca
 * toca el documento ni el tema; solo oculta los paneles (sin guardarlo como preferencia) y deja las herramientas
 * pertinentes en la barra.
 *
 * Decisiones (explícitas):
 * - Entrar guarda los paneles y la herramienta; oculta los paneles y, si la herramienta no es de pizarra, pasa a
 *   Seleccionar. Selección, cámara, página y texto en edición no cambian.
 * - Salir restaura los paneles guardados, salvo que la persona los abriera durante la pizarra (p. ej. el chat): eso
 *   se respeta. La herramienta se queda como esté (todas las de pizarra valen fuera). Selección y cámara, intactas:
 *   saltar de vista al salir haría perder de vista lo que se acaba de planificar.
 * - Esc no sale de la pizarra (sigue cancelando herramienta → selección, como siempre); se sale con el botón de la
 *   barra o la paleta, así Esc nunca pierde texto ni cambia de modo por sorpresa.
 */

/** Herramientas de la barra en pizarra. Pluma (dibujo libre es otro sprint), Escala e Interactuar se ocultan. */
export const BOARD_TOOLS: readonly Tool[] = ["select", "frame", "rect", "line", "arrow", "ellipse", "polygon", "star", "note", "text", "hand", "zoom"];

export const isBoardTool = (tool: Tool): boolean => BOARD_TOOLS.includes(tool);

export const BOARD_TOOL_REASON = "No disponible en modo pizarra";

export interface BoardSaved {
  panels: boolean;
  tool: Tool;
}

export interface BoardView {
  panels: boolean;
  tool: Tool;
}

/** Al entrar: lo que se guarda y lo que cambia en el editor. */
export function enterBoard(view: BoardView): { saved: BoardSaved; next: BoardView } {
  return { saved: { panels: view.panels, tool: view.tool }, next: { panels: false, tool: isBoardTool(view.tool) ? view.tool : "select" } };
}

/** Al salir: paneles como estaban antes (o abiertos si la persona los abrió); la herramienta, la de ahora. */
export function exitBoard(saved: BoardSaved, view: BoardView): BoardView {
  return { panels: view.panels || saved.panels, tool: view.tool };
}

/** N sin modificadores: herramienta Nota. Por código (independiente de la distribución) y sin repetición. */
export const isNoteShortcut = (e: KeyLike & { repeat?: boolean }): boolean =>
  !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.repeat && (e.code === "KeyN" || (!e.code && e.key.toLowerCase() === "n"));

/** Modos con teclas propias en los que N no cambia de herramienta (no interrumpe ni aplica nada por sorpresa). */
export function noteToolBlocker(s: { presenting: unknown; crop: unknown; pathEdit: unknown; editingText: string | null; doc: unknown }): string | null {
  if (!s.doc) return "Abre o crea un documento";
  if (s.presenting) return "presentando";
  if (s.crop) return "recortando una imagen";
  if (s.pathEdit) return "editando un trazado";
  if (s.editingText) return "editando un texto";
  return null;
}

/** ¿Toca empezar a escribir en la nota recién creada? Solo si ya llegó y la persona no eligió otra cosa entretanto. */
export function readyToEdit(s: { doc: JavDocument | null; selection: string[]; editingText: string | null }, frameId: string, textId: string): boolean {
  return !!s.doc && !s.editingText && s.selection.length === 1 && s.selection[0] === frameId && locate(s.doc, textId)?.node.type === "text";
}
