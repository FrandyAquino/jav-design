import { lazy, Suspense, useEffect, type ComponentType, type RefObject } from "react";
import { idPath } from "../../lib/dom.ts";
import { showError } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { enterPathEdit, exitPathEdit } from "../../state/vectorActions.ts";

/** Mientras llega el módulo, las teclas de edición no caen en los atajos del lienzo: Supr borraría la capa entera. */
function Loading() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      if (e.key === "Escape") exitPathEdit();
      else if (e.key !== "Delete" && e.key !== "Backspace" && !e.key.startsWith("Arrow")) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  return null;
}

/** Sin el módulo no se puede editar: sale del modo con aviso en vez de dejar la capa sin tiradores. */
function LoadError() {
  useEffect(() => {
    exitPathEdit();
    showError("No se pudo cargar la edición de puntos. Recarga el editor e inténtalo de nuevo.");
  }, []);
  return null;
}

/** No pesa en el arranque: se adelanta con el editor ya en reposo (`usePathEditEntry`) o al editar el primer trazado. */
type Session = ComponentType<{ id: string; viewportRef: RefObject<HTMLDivElement | null> }>;
let ready: Session | null = null;
const loadSession = () => import("./PathEditSession.tsx").then((m) => (ready = m.default, m));
const LazySession = lazy<Session>(() => loadSession().catch(() => ({ default: LoadError })));

/**
 * Doble clic sobre la capa ya seleccionada (la más profunda bajo el puntero) entra en la edición de puntos (D11).
 * En captura sobre el viewport y solo si entra: así el doble clic del Canvas (bajar un nivel) no cambia la selección.
 */
export function usePathEditEntry(viewportRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const idle = setTimeout(() => void loadSession().catch(() => {}), 2000);
    return () => clearTimeout(idle);
  }, []);
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onDbl = (e: MouseEvent) => {
      const s = useEditor.getState();
      if (!s.doc || s.pathEdit || s.tool !== "select" || s.selection.length !== 1) return;
      const under = document.elementFromPoint(e.clientX, e.clientY);
      if (!under || under.closest("[data-jav-ignore]")) return;
      const path = idPath(under);
      if (path[path.length - 1] !== s.selection[0]) return;
      if (enterPathEdit(s.selection[0])) e.stopPropagation();
    };
    vp.addEventListener("dblclick", onDbl, true);
    return () => vp.removeEventListener("dblclick", onDbl, true);
  }, [viewportRef]);
}

/** Capa de edición de puntos: solo existe mientras hay `pathEdit` (la monta `Overlay`). */
export function PathEditLayer({ viewportRef }: { viewportRef: RefObject<HTMLDivElement | null> }) {
  const id = useEditor((s) => s.pathEdit?.id ?? null);
  if (!id) return null;
  // Ya descargado se pinta en el mismo render: `lazy` tardaría un ciclo más y el primer gesto se perdería.
  const Session = ready ?? LazySession;
  return <Suspense fallback={<Loading />}><Session key={id} id={id} viewportRef={viewportRef} /></Suspense>;
}
