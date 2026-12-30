import { activePage } from "../lib/doc.ts";
import { slidesOf, startSlide } from "../lib/slides.ts";
import { openAudiencePopup } from "../services/audiencePopup.ts";
import { showError } from "../services/net.ts";
import { requestBegin, requestEnd, sessionLoaded } from "./presentLauncher.ts";
import type { PresentMode } from "./presentSessionTypes.ts";
import { pushToast } from "./toasts.ts";
import { useEditor } from "./store.ts";

export interface StartPresentationOptions {
  /** «slides» por defecto; «tour» viaja de frame en frame por el lienzo (spec 036 · D7). */
  mode?: PresentMode;
  /** Abre la ventana del público y deja aquí la vista del presentador (D1). Debe llamarse dentro de un gesto. */
  presenterView?: boolean;
}

/**
 * Modo presentar (spec 029 · D3, spec 036). El store guarda `presenting: { pageId, index }`; lo demás (modo, cámara,
 * tinta, temporizador, ventana del público) vive en la sesión efímera de `presentationSession.ts`, que se carga diferida:
 * lo que exige el gesto (`window.open`) ocurre aquí, síncrono, y la sesión lo recibe al cargarse (`presentLauncher.ts`).
 * Las diapositivas se recalculan siempre del documento (`slidesOf`): no se guarda ninguna lista aparte.
 */
export function startPresentation(pageId?: string, opts: StartPresentationOptions = {}): void {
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
  // Una presentación anterior (y su ventana del público) termina antes de cambiar de página o de diapositiva.
  requestEnd();
  // Sin edición de texto ni hover colgados: el presentador pinta el mismo `NodeView` que el canvas.
  useEditor.setState({ presenting: { pageId: page, index: startSlide(state.doc, slides, selection) }, editingText: null, hover: null, contextMenu: null });
  const presenterView = opts.presenterView === true;
  // Síncrono y antes de cualquier `import()`: fuera del gesto el navegador bloquearía la ventana.
  const popup = presenterView ? openAudiencePopup() : undefined;
  requestBegin({ mode: opts.mode ?? "slides", presenterView, ...(popup !== undefined && { popup }) });
  if (!sessionLoaded()) {
    import("./presentationSession.ts").catch(() => {
      stopPresentation();
      showError("No se pudo abrir la presentación. Recarga el editor e inténtalo de nuevo.");
    });
  }
}

/** Termina la presentación: cierra la ventana del público y borra la sesión (tinta, láser, temporizador). */
export function stopPresentation(): void {
  if (useEditor.getState().presenting) useEditor.setState({ presenting: null });
  requestEnd();
}

/**
 * Pantalla completa de un frame raíz: el presentador de siempre, directamente en ese frame. Un frame alto (landing)
 * se ajusta al ancho y se desplaza con rueda, trackpad y teclado (`lib/presentScroll.ts`); «A» alterna «100 %». La
 * selección y la cámara del lienzo no cambian, así que Esc vuelve exactamente a donde estabas.
 */
export function presentFrame(id: string): void {
  const s = useEditor.getState();
  if (!s.doc) return;
  if (!(s.selection.length === 1 && s.selection[0] === id)) s.setSelection([id]);
  startPresentation();
}
