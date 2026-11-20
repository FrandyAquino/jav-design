import { useStore } from 'zustand';
import { useEditor } from './store.ts';

/** Campos que puede leer el renderer; el documento y las acciones siguen perteneciendo a useEditor. */
export type RenderState = Readonly<Pick<ReturnType<typeof useEditor.getState>, 'doc' | 'docId' | 'patches' | 'editingText'>>;
type Listener = (state: RenderState, previous: RenderState) => void;
const listeners = new Set<Listener>();
let unsubscribe: (() => void) | undefined;

/** Una suscripción compartida evita consultar decenas de miles de selectores al mover cámara o recibir tokens. */
export const renderStore = {
  getState: (): RenderState => useEditor.getState(),
  getInitialState: (): RenderState => useEditor.getInitialState(),
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    unsubscribe ??= useEditor.subscribe((state, previous) => {
      if (state.doc === previous.doc && state.docId === previous.docId && state.patches === previous.patches && state.editingText === previous.editingText) return;
      listeners.forEach(notify => notify(state, previous));
    });
    return () => {
      listeners.delete(listener);
      if (!listeners.size) { unsubscribe?.(); unsubscribe = undefined; }
    };
  },
};

export function useRenderState<T>(selector: (state: RenderState) => T): T {
  return useStore(renderStore, selector);
}
