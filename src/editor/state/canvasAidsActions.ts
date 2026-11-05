import { activePage } from "../lib/doc.ts";
import { sendOps } from "../services/net.ts";
import { useEditor } from "./store.ts";
import { pushToast } from "./toasts.ts";

/**
 * Acciones de las ayudas del lienzo (Sprint 6): reglas y guías, ajuste a píxeles. Las preferencias son locales
 * (localStorage, por usuario); las guías son del documento y cambian con `updatePage` (un lote, un ⌘Z).
 */

const notify = (message: string, group: string) => pushToast({ message, tone: "info", actions: [], duration: 1800, group });

/** ⇧R: muestra u oculta reglas y guías. */
export function toggleRulers(): void {
  const s = useEditor.getState();
  s.setShowRulers(!s.showRulers);
  notify(s.showRulers ? "Reglas ocultas" : "Reglas visibles · arrastra desde una regla para crear una guía", "rulers");
}

/** ⌘' / Ctrl+': ajuste a píxeles (enteros al mover, redimensionar y crear). */
export function togglePixelSnap(): void {
  const s = useEditor.getState();
  s.setPixelSnap(!s.pixelSnap);
  notify(s.pixelSnap ? "Ajuste a píxeles desactivado · se permiten decimales" : "Ajuste a píxeles activado", "pixel-snap");
}

/** Borra todas las guías de la página activa en un lote. Devuelve si había alguna. */
export function clearPageGuides(): boolean {
  const s = useEditor.getState();
  const page = activePage(s);
  if (!page?.guides?.length) return false;
  sendOps([{ op: "updatePage", page: page.id, props: { guides: null } }], "Borrar guías");
  return true;
}
