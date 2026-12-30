import { lazy, Suspense, useEffect, useRef, useState, type RefObject } from "react";
import { locate } from "../../../core/model/tree.ts";
import { idPath } from "../../lib/dom.ts";
import { enterCrop, onCropNotice, watchCrop } from "../../state/cropActions.ts";
import { useEditor } from "../../state/store.ts";

// Los tiradores y la barra solo hacen falta al recortar.
const CropSession = lazy(() => import("./CropSession.tsx"));

/**
 * Doble clic sobre la imagen ya seleccionada entra en el modo recorte (D7), y mantiene la suscripción que
 * aplica el recorte al cambiar de selección, herramienta o página. En captura sobre el viewport y solo si
 * entra: así el doble clic del Canvas no cambia la selección.
 */
export function useCropEntry(viewportRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => watchCrop(), []);
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onDbl = (e: MouseEvent) => {
      const s = useEditor.getState();
      if (!s.doc || s.crop || s.pathEdit || s.tool !== "select" || s.selection.length !== 1) return;
      if (locate(s.doc, s.selection[0])?.node.type !== "image") return;
      const under = document.elementFromPoint(e.clientX, e.clientY);
      if (!under || under.closest("[data-jav-ignore]")) return;
      const path = idPath(under);
      if (path[path.length - 1] !== s.selection[0]) return;
      if (enterCrop(s.selection[0])) e.stopPropagation();
    };
    vp.addEventListener("dblclick", onDbl, true);
    return () => vp.removeEventListener("dblclick", onDbl, true);
  }, [viewportRef]);
}

/** Capa del modo recorte: solo existe mientras hay `crop` (la monta `Overlay`). La región `status` queda siempre montada. */
export function CropLayer({ viewportRef }: { viewportRef: RefObject<HTMLDivElement | null> }) {
  const id = useEditor((s) => s.crop?.id ?? null);
  const [announce, setAnnounce] = useState("");
  const raf = useRef(0);
  useEffect(
    () =>
      onCropNotice((message) => {
        // Vaciar y volver a escribir: el mismo texto dos veces seguidas también se lee.
        setAnnounce("");
        cancelAnimationFrame(raf.current);
        raf.current = requestAnimationFrame(() => setAnnounce(message));
      }),
    [],
  );
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  return (
    <>
      <span role="status" aria-live="polite" className="sr-only">
        {announce}
      </span>
      {id && <Suspense fallback={null}><CropSession key={id} viewportRef={viewportRef} /></Suspense>}
    </>
  );
}
