import { isNoteNode } from "../../core/model/note.ts";
import { locate, walk } from "../../core/model/tree.ts";
import { sendOps, updateNode } from "../services/net.ts";
import { useEditor } from "./store.ts";

/**
 * Guarda lo escrito en un texto del lienzo. Vacío, la capa se borra: quedaría invisible y sin sitio donde pulsarla.
 * Se conserva en una nota, en una instancia (también si su raíz o su slot es el texto) y dentro de un componente, donde otras capas pueden depender de ella.
 */
export function commitCanvasText(id: string, before: string, value: string): void {
  if (!value.trim() && !id.includes("/")) {
    const { doc } = useEditor.getState();
    const found = doc ? locate(doc, id) : null;
    let kept = found?.node.type !== "text" || (!!found.parent && isNoteNode(found.parent));
    if (found && !kept) walk(found.page.children, (n) => { if (n.reusable || n.type === "instance") walk([n], (inner) => { if (inner.id === id) kept = true; }); });
    const now = found?.node.text ?? "";
    // Otra ventana o un agente escribió aquí mientras se editaba: lo suyo se queda.
    if (!kept && now !== before && !now.startsWith("$")) return;
    if (found && !kept) return void sendOps([{ op: "delete", id }], "Borrar texto vacío");
  }
  if (value !== before) updateNode(id, { text: value });
}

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
