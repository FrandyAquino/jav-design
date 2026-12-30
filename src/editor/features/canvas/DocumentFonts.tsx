import { useEffect, useRef } from "react";
import { syncDocumentFonts } from "../../services/fonts.ts";
import { shownDocument } from "../../state/drafts.ts";
import { useEditor } from "../../state/store.ts";

/** Un borrador en vivo cambia varias veces por segundo: sus fuentes se miran a este paso. */
const DRAFT_MS = 200;

/**
 * Sin UI: mantiene cargadas las fuentes del documento (propias en `data:` y las de Google que usan los
 * textos). Al llegar una fuente el navegador repinta solo y `observeCanvas` (ResizeObserver) remide.
 * También mira lo que un agente está dibujando, para que se vea con su tipografía antes de confirmarse.
 * Lo monta `Canvas.tsx`.
 */
export function DocumentFonts() {
  const doc = useEditor((s) => s.doc);
  const shown = useEditor(shownDocument);
  const latest = useRef(shown);
  latest.current = shown;
  const drafting = shown !== doc;
  // Al retirarse un borrador sin confirmar, `doc` es el mismo de antes: hay que volver a él igualmente.
  useEffect(() => {
    if (doc && !drafting) syncDocumentFonts(doc);
  }, [doc, drafting]);
  useEffect(() => {
    if (!drafting) return;
    let seen: typeof shown = null;
    const sync = () => {
      const next = latest.current;
      if (next && next !== seen) syncDocumentFonts((seen = next));
    };
    sync();
    const timer = setInterval(sync, DRAFT_MS);
    return () => clearInterval(timer);
  }, [drafting]);
  return null;
}
