import { activePage } from "../../lib/doc.ts";
import { sendOps, showError } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { planGuideEdit, type GuideContext, type GuideEdit } from "./rulerModel.ts";

export function editGuide(origin: GuideContext, edit: GuideEdit): boolean {
  const state = useEditor.getState();
  const page = activePage(state);
  try {
    if (!state.connected || !page) throw new Error("No hay conexión con el documento.");
    const op = planGuideEdit(origin, { docId: state.docId, pageId: page.id, base: page.guides ?? [] }, edit);
    sendOps([op], edit.action === "add" ? "Añadir guía" : edit.action === "remove" ? "Borrar guía" : "Mover guía");
    return true;
  } catch (error) {
    showError(error instanceof Error ? error.message : "No se pudo cambiar la guía.");
    return false;
  }
}
