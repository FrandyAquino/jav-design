import { useSyncExternalStore } from "react";
import { noteBox, stickyNoteOp } from "../../../core/library/stickyNote.ts";
import { noteColor } from "../../state/noteColor.ts";
import { collectIds } from "../../../core/model/tree.ts";
import { sendOps } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { dismissToast, pushToast } from "../../state/toasts.ts";
import { enterBoard, exitBoard, readyToEdit, type BoardSaved } from "./whiteboardModel.ts";

/**
 * Estado del modo pizarra (externo, `useSyncExternalStore`) y creación de notas. Solo memoria de esta ventana: ni el
 * documento, ni el servidor, ni localStorage. Recargar sale de la pizarra con los paneles de la preferencia guardada.
 */

let saved: BoardSaved | null = null;
let savedSides: { leftPanel: boolean; rightPanel: boolean } | null = null;
let toastId: string | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());
const TOAST_GROUP = "whiteboard";

export const isWhiteboard = (): boolean => saved !== null;

export function subscribeWhiteboard(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export const useWhiteboard = (): boolean => useSyncExternalStore(subscribeWhiteboard, isWhiteboard);

/** Entra en pizarra (ver decisiones en `whiteboardModel.ts`). Sin documento o presentando no hace nada. */
export function enterWhiteboard(): boolean {
  const s = useEditor.getState();
  if (saved || !s.doc || s.presenting) return false;
  const t = enterBoard({ panels: s.panels, tool: s.tool });
  saved = t.saved;
  savedSides = { leftPanel: s.panels && s.leftPanel, rightPanel: s.panels && s.rightPanel };
  if (t.next.tool !== s.tool) s.setTool(t.next.tool);
  // Sin `setPanels`: ocultarlos por la pizarra no es la preferencia de la persona y no se guarda.
  useEditor.setState({ panels: t.next.panels });
  emit();
  toastId = pushToast({
    group: TOAST_GROUP,
    tone: "info",
    message: "Modo pizarra",
    hint: "N crea notas. Agente abre el chat.",
    actions: [{ label: "Salir", run: exitWhiteboard }],
    duration: 6000,
  });
  return true;
}

export function exitWhiteboard(): void {
  if (!saved) return;
  const s = useEditor.getState();
  const v = exitBoard(saved, { panels: s.panels, tool: s.tool });
  saved = null;
  // Restaurar la vista temporal no cambia la preferencia; abrir paneles dentro ya la guardó.
  useEditor.setState({
    panels: v.panels,
    leftPanel: s.leftPanel || !!savedSides?.leftPanel,
    rightPanel: s.rightPanel || !!savedSides?.rightPanel,
  });
  savedSides = null;
  emit();
  // El aviso de entrar («Salir», atajos) ya no aplica.
  if (toastId) dismissToast(toastId);
  toastId = null;
}

export const toggleWhiteboard = (): void => (isWhiteboard() ? exitWhiteboard() : void enterWhiteboard());

/** Espera a que el servidor devuelva la nota y entra a editar su texto (máx. 3 s; si no, queda seleccionada). */
function editWhenReady(frameId: string, textId: string) {
  const tryEdit = () => {
    const s = useEditor.getState();
    if (!readyToEdit(s, frameId, textId)) return false;
    s.setEditingText(textId);
    return true;
  };
  if (tryEdit()) return;
  const stop = useEditor.subscribe((s, prev) => {
    if (s.doc === prev.doc && s.selection === prev.selection) return;
    // La persona ya eligió otra cosa: no se le roba el foco.
    if (s.selection.length !== 1 || s.selection[0] !== frameId) return done();
    if (tryEdit()) done();
  });
  const timer = setTimeout(() => stop(), 3000);
  const done = () => {
    clearTimeout(timer);
    stop();
  };
}

/**
 * Crea una nota en la raíz de la página activa con el gesto (mundo): un lote «Nota» (un ⌘Z), pasa a Seleccionar con
 * la nota elegida y abre su texto para escribir.
 */
export function createNote(start: { x: number; y: number }, end: { x: number; y: number }, round: (v: number) => number): void {
  const s = useEditor.getState();
  if (!s.doc) return;
  const { op, ids } = stickyNoteOp(collectIds(s.doc), noteBox(start, end, round), { color: noteColor() });
  sendOps([op], "Nota");
  s.setTool("select");
  s.setSelection([ids.frame]);
  editWhenReady(ids.frame, ids.text);
}
