import { useEditor } from "../../state/store.ts";

/*
 * Paneles de «Más acciones» que se cargan al pedirlos. Los comparten la cabecera y la paleta. Si mientras llega el
 * código cambia el documento, no se abre nada: el panel hablaría de otro.
 */
const sameDocument = (): (() => boolean) => {
  const { doc, docId } = useEditor.getState();
  return () => { const now = useEditor.getState(); return now.docId === docId && now.doc === doc; };
};

export function launchCreativeTools(opener?: HTMLElement): void {
  const id = useEditor.getState().docId;
  void import("../creative/launcher.tsx").then((m) => { if (useEditor.getState().docId === id) m.openCreativeTools(opener); });
}

export function launchMotion(opener?: HTMLElement): void {
  const same = sameDocument();
  void import("../motion/launcher.tsx").then((m) => { if (same()) m.openMotion(opener); });
}

export function launchPrototype(opener?: HTMLElement): void {
  const same = sameDocument();
  void import("../prototype/launcher.tsx").then((m) => { if (same()) m.playPrototype(opener); });
}

export type CollaborationTarget = "people" | "plugins" | "branches";
const COLLABORATION_EVENT = "jav:collaboration";

/** El panel de colaboración vive en la cabecera: se le pide con un evento de la ventana. */
export const launchCollaboration = (panel: CollaborationTarget): void => {
  window.dispatchEvent(new CustomEvent<CollaborationTarget>(COLLABORATION_EVENT, { detail: panel }));
};

export function onCollaborationRequest(open: (panel: CollaborationTarget) => void): () => void {
  const listener = (e: Event) => open((e as CustomEvent<CollaborationTarget>).detail);
  window.addEventListener(COLLABORATION_EVENT, listener);
  return () => window.removeEventListener(COLLABORATION_EVENT, listener);
}
