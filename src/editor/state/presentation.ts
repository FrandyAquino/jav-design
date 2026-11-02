import { activePage } from "../lib/doc.ts";
import { slidesOf, startSlide } from "../lib/slides.ts";
import { pushToast } from "./toasts.ts";
import { useEditor } from "./store.ts";

/**
 * Modo presentar (spec 029 · D3). El store guarda `presenting: { pageId, index }`; `features/slides/Presenter.tsx`
 * lo pinta. Las diapositivas se recalculan siempre del documento (`slidesOf`): no se guarda ninguna lista aparte.
 */
export function startPresentation(pageId?: string): void {
  const state = useEditor.getState();
  // `pageId` del store empieza vacío: la página activa es la primera hasta que se elige otra.
  const page = pageId ?? activePage(state)?.id ?? "";
  const slides = state.doc && page ? slidesOf(state.doc, page) : [];
  if (!state.doc || !slides.length) {
    pushToast({
      message: "No hay diapositivas que presentar",
      hint: "Cada frame de primer nivel de la página es una diapositiva.",
      tone: "info",
      actions: [],
      duration: 4000,
      group: "presentation",
    });
    return;
  }
  const selection = page === activePage(state)?.id ? state.selection : [];
  // Sin edición de texto ni hover colgados: el presentador pinta el mismo `NodeView` que el canvas.
  useEditor.setState({ presenting: { pageId: page, index: startSlide(state.doc, slides, selection) }, editingText: null, hover: null, contextMenu: null });
}

export function stopPresentation(): void {
  if (useEditor.getState().presenting) useEditor.setState({ presenting: null });
}
