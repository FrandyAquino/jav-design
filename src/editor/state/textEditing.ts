import { useEditor } from "./store.ts";

/**
 * Termina de editar un texto del lienzo guardando lo escrito. `EditableText` confirma en su `blur`, y Chrome no lo lanza
 * si el elemento con el foco se quita del DOM: hay que soltar el foco antes de desmontarlo.
 */
export function finishTextEditing(): void {
  const { editingText } = useEditor.getState();
  if (!editingText) return;
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.isContentEditable && active.dataset.javId === editingText) active.blur();
  if (useEditor.getState().editingText === editingText) useEditor.getState().setEditingText(null);
}
