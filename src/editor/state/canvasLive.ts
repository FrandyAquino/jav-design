import { finishTextEditing } from "./textEditing.ts";
// Frame vivo en el lienzo: un frame raíz se vuelve interactivo en su sitio (scroll real, estados hover/pressed,
// enlaces de prototipo). Estado efímero de esta ventana: nunca va al documento, al WebSocket ni a disco.
import { create } from "zustand";
import { pageById } from "../../core/model/pages.ts";
import { isNoteNode } from "../../core/model/note.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { useEditor } from "./store.ts";
import { exitWebLive, isWebFrameRoot, startWebLive, useWebFrame } from "./webFrame.ts";

export interface LiveFrame {
  docId: string;
  pageId: string;
  /** Frame raíz que se volvió vivo. */
  rootId: string;
}

export const useCanvasLive = create<{ live: LiveFrame | null }>(() => ({ live: null }));

/** ¿`id` es un frame raíz visible (no nota) de la página? Solo esos se presentan o se vuelven vivos. */
export function isLiveCandidate(doc: JavDocument | null, pageId: string, id: string): boolean {
  const page = doc ? (pageById(doc, pageId) ?? doc.pages[0]) : undefined;
  const node = page?.children.find((n) => n.id === id);
  return !!node && node.type === "frame" && node.visible !== false && !isNoteNode(node);
}

/** El frame raíz elegido, si hay exactamente uno. */
export function selectedRootFrame(): string | null {
  const s = useEditor.getState();
  const id = s.selection.length === 1 ? s.selection[0]! : null;
  return id && isLiveCandidate(s.doc, s.pageId, id) ? id : null;
}

/** Vuelve vivo un frame raíz (lo elige si no lo estaba). Con otra herramienta activa, vuelve a Seleccionar. */
export function startLiveFrame(id: string): boolean {
  const s = useEditor.getState();
  if (!isLiveCandidate(s.doc, s.pageId, id)) return false;
  // Un frame web se vuelve vivo con la web real (`state/webFrame.ts`), no con la copia interactiva del prototipo.
  if (isWebFrameRoot(id)) return startWebLive(id);
  if (s.tool !== "select") s.setTool("select");
  finishTextEditing();
  if (!(s.selection.length === 1 && s.selection[0] === id)) s.setSelection([id]);
  s.setHover(null);
  useCanvasLive.setState({ live: { docId: s.docId, pageId: s.pageId, rootId: id } });
  return true;
}

export function stopLiveFrame(): void {
  if (useCanvasLive.getState().live) useCanvasLive.setState({ live: null });
}

/** Alterna el frame vivo del frame raíz elegido (atajo ⇧I). */
export function toggleLiveFrame(): boolean {
  if (useCanvasLive.getState().live) {
    stopLiveFrame();
    return true;
  }
  if (useWebFrame.getState().live) {
    // Como «Volver a editar»: guarda antes la imagen de lo visible en el frame.
    exitWebLive();
    return true;
  }
  const id = selectedRootFrame();
  return id ? startLiveFrame(id) : false;
}
