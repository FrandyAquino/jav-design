// Sesión de presentación (spec 036): instancia real y API pública. Todo lo que no es «qué diapositiva» (eso sigue en
// `store.presenting`) vive en memoria, fuera del store y del documento: modo, vista, herramienta, cámara, tinta,
// láser, temporizador y ventana del público. Núcleo en `presentSessionCore.ts`, tinta en `presentSessionInk.ts` y
// tipos en `presentSessionTypes.ts`; patrón de `useSyncExternalStore`.
import { useSyncExternalStore } from "react";
import { adoptAudienceWindow, closeAudienceWindow, currentAudience, openAudienceWindow } from "../services/audienceWindow.ts";
import { prefersReducedMotion } from "./editorPreferences.ts";
import { createPresentSession } from "./presentSessionCore.ts";
import { registerSession } from "./presentLauncher.ts";
import type { BeginOptions, PresentSession, PresenterCommand } from "./presentSessionTypes.ts";
import type { WorldRect } from "../lib/presentCamera.ts";
import type { Scroll, ScrollMetrics } from "../lib/presentScroll.ts";
import { useEditor } from "./store.ts";

export { createPresentSession };
export type {
  AudienceStatus,
  BeginOptions,
  PresentMode,
  PresentSession,
  PresentTool,
  PresentView,
  PresenterCommand,
  SessionDeps,
  SessionHost,
  SessionHostState,
} from "./presentSessionTypes.ts";

// --- Instancia real ----------------------------------------------------------------------------------------------

function toggleFullscreen(): void {
  if (typeof document === "undefined") return;
  // La tecla llega de la ventana con el foco: F actúa sobre esa, sea el editor o la del público.
  const audience = currentAudienceDocument();
  const doc = audience && audience.hasFocus() ? audience : document;
  if (doc.fullscreenElement) void doc.exitFullscreen().catch(() => {});
  // Sin permiso o sin gesto: se sigue a tamaño de ventana, sin aviso (029).
  else void doc.documentElement.requestFullscreen?.().catch(() => {});
}

function currentAudienceDocument(): Document | null {
  const a = currentAudience();
  try {
    return a && !a.win.closed ? a.win.document : null;
  } catch {
    return null;
  }
}

const session = createPresentSession({
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  requestFrame: (fn) => requestAnimationFrame(() => fn()),
  cancelFrame: (h) => cancelAnimationFrame(h as number),
  reducedMotion: prefersReducedMotion,
  host: {
    snapshot: () => {
      const s = useEditor.getState();
      return { doc: s.doc, docId: s.docId, presenting: s.presenting };
    },
    setPresenting: (presenting) => useEditor.setState({ presenting }),
    subscribe: (fn) => useEditor.subscribe(fn),
  },
  audience: { open: openAudienceWindow, close: closeAudienceWindow },
  toggleFullscreen,
});

export function usePresentSession<T>(select: (s: PresentSession) => T): T {
  // Como un selector de zustand: devuelve valores estables, nunca objetos nuevos.
  return useSyncExternalStore(session.subscribe, () => select(session.get()));
}

export const getPresentSession = (): PresentSession => session.get();
/** Único camino de teclado y botones; el componente traduce la tecla con `presenterCommand`. */
export const runPresenterCommand = (cmd: PresenterCommand): void => session.run(cmd);
export const setPointer = (p: { x: number; y: number } | null): void => session.setPointer(p);
export const beginStroke = (p: { x: number; y: number }, width: number): void => session.beginStroke(p, width);
export const extendStroke = (p: { x: number; y: number }, minDist: number): void => session.extendStroke(p, minDist);
export const endStroke = (): void => session.endStroke();
/** Rueda y pellizco: al puntero (mundo) y sin animar. */
export const zoomAtPointer = (at: { x: number; y: number }, factor: number, from?: WorldRect): void => session.zoomAtPointer(at, factor, from);
/** Desplazamiento del frame en pantalla completa (mundo, ya acotado) y métricas de cada escenario para el teclado. */
export const setPresentScroll = (p: Scroll): void => session.setScroll(p);
export const reportPresentScroll = (key: string, m: ScrollMetrics | null): void => session.reportScroll(key, m);
/** Arrastre con zoom: `d` en unidades del mundo. Sin zoom no hace nada. */
export const panBy = (d: { x: number; y: number }): void => session.panBy(d);
/** Dentro del gesto del botón: `window.open` lo necesita. */
export const retryAudience = (): void => session.retryAudience();
export const presentHere = (): void => session.presentHere();
/** «Reiniciar temporizador»: vuelve a 0:00 conservando si estaba en marcha o en pausa. */
export const resetPresentTimer = (): void => session.resetTimer();
/** Los componentes no los usan: `state/presentation.ts` arranca y termina por `presentLauncher.ts`. */
export const beginPresentSession = (opts: BeginOptions): void => session.begin(opts);
export const endPresentSession = (): void => session.end();

// Al final: si `startPresentation` dejó un arranque pendiente mientras este módulo se cargaba, empieza ya.
registerSession({
  begin: ({ mode, presenterView, popup }) =>
    session.begin({ mode, presenterView, ...(popup !== undefined && { opened: adoptAudienceWindow(popup) }) }),
  end: () => session.end(),
});
