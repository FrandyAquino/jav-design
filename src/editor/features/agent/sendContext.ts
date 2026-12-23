import { useEditor } from "../../state/store.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { findResolvedInEditor, locateInEditor } from "../../lib/documentLookup.ts";

/** Contexto fijado al pulsar Enviar; las referencias del encargo no deben cambiar durante una captura. */
export interface SendContext {
  docId: string;
  pageId: string;
  selection: readonly string[];
}

export function sendContextProblem(origin: SendContext, current: SendContext & { connected: boolean; doc: JavDocument | null }, withSelection: boolean): string | null {
  if (!current.connected || current.docId !== origin.docId || current.pageId !== origin.pageId)
    return "El destino o la conexión cambió antes de enviar. Se conserva el borrador.";
  if (withSelection && (origin.selection.length !== current.selection.length || origin.selection.some((id, i) => id !== current.selection[i])))
    return "La selección cambió antes de enviar. Se conserva el borrador.";
  if (withSelection && origin.selection.length && (!current.doc || origin.selection.some(id =>
    locateInEditor(current.doc!, id.split("/")[0]!)?.page.id !== current.pageId ||
    (!locateInEditor(current.doc!, id) && !findResolvedInEditor(current.doc!, id)))))
    return "La selección ya no existe en la página del encargo. Se conserva el borrador.";
  return null;
}

/** Una ida y vuelta durante la captura también invalida el encargo, aunque al terminar coincidan los ids. */
export function watchCaptureContext(origin: SendContext) {
  const controller = new AbortController();
  const initial = useEditor.getState();
  const check = (current: typeof initial) => {
    if (controller.signal.aborted) return;
    const message = current.doc !== initial.doc || current.patches !== initial.patches || current.editingText !== initial.editingText
      ? "El documento cambió durante la captura. Se conserva el borrador."
      : sendContextProblem(origin, current, true);
    if (message) controller.abort(new Error(message));
  };
  check(initial);
  const dispose = useEditor.subscribe((state, before) => {
    if (state.doc !== before.doc || state.docId !== before.docId || state.pageId !== before.pageId ||
        state.connected !== before.connected || state.selection !== before.selection ||
        state.patches !== before.patches || state.editingText !== before.editingText) check(state);
  });
  return { signal: controller.signal, dispose };
}
