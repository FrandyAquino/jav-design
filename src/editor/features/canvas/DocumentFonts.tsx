import { useEffect } from "react";
import { syncDocumentFonts } from "../../services/fonts.ts";
import { useEditor } from "../../state/store.ts";

/**
 * Sin UI: mantiene cargadas las fuentes del documento (propias en `data:` y las de Google que usan los
 * textos). Al llegar una fuente el navegador repinta solo y `observeCanvas` (ResizeObserver) remide.
 * Lo monta `Canvas.tsx`.
 */
export function DocumentFonts() {
  const doc = useEditor((s) => s.doc);
  useEffect(() => {
    if (doc) syncDocumentFonts(doc);
  }, [doc]);
  return null;
}
