import { useMemo } from 'react';
import { useStore } from 'zustand';
import { useEditor } from './store.ts';

/** Campos de lectura; el documento y las acciones pertenecen a useEditor. */
export type RenderState = Readonly<Pick<ReturnType<typeof useEditor.getState>, 'doc' | 'docId' | 'patches' | 'editingText'>>;
type NodeRenderState = Readonly<Pick<RenderState, 'patches' | 'editingText'>>;
type DocumentRenderState = Readonly<Pick<RenderState, 'doc' | 'docId'>>;
type EditorState = ReturnType<typeof useEditor.getState>;
/** Con un borrador de agente en curso, los recursos (variables, componentes) salen del documento que se pinta. */
let shown: { view: object; docId: string; state: DocumentRenderState } | null = null;
function documentState(state: EditorState): DocumentRenderState {
  const view = state.draftView;
  if (!view || view.base !== state.doc) return state;
  if (shown?.view !== view || shown.docId !== state.docId) shown = { view, docId: state.docId, state: { doc: view.doc, docId: state.docId } };
  return shown.state;
}
type Listener = (state: RenderState, previous: RenderState) => void;
const listeners = new Set<Listener>();
const documents = new Set<Listener>();
const nodes = new Map<string, Set<Listener>>();
let unsubscribe: (() => void) | undefined;
const snapshot = {
  getState: (): RenderState => useEditor.getState(),
  getInitialState: (): RenderState => useEditor.getInitialState(),
};
function connect() {
  unsubscribe ??= useEditor.subscribe((state, previous) => {
    const documentChanged = state.doc !== previous.doc || state.docId !== previous.docId || state.draftView !== previous.draftView;
    if (!documentChanged && state.patches === previous.patches && state.editingText === previous.editingText) return;
    listeners.forEach(notify => notify(state, previous));
    if (documentChanged) documents.forEach(notify => notify(state, previous));
    const changed = new Set<string>();
    if (state.patches !== previous.patches) {
      for (const id of Object.keys(previous.patches)) if (state.patches[id] !== previous.patches[id]) changed.add(id);
      for (const id of Object.keys(state.patches)) if (state.patches[id] !== previous.patches[id]) changed.add(id);
    }
    if (state.editingText !== previous.editingText) {
      if (state.editingText) changed.add(state.editingText);
      if (previous.editingText) changed.add(previous.editingText);
    }
    for (const id of changed) nodes.get(id)?.forEach(notify => notify(state, previous));
  });
}
function disconnect() {
  if (!listeners.size && !documents.size && !nodes.size) { unsubscribe?.(); unsubscribe = undefined; }
}
function subscribeTo(set: Set<Listener>, listener: Listener) {
  set.add(listener); connect();
  return () => { set.delete(listener); disconnect(); };
}
/** Compatibilidad para lectores que necesitan todos los campos del renderer. */
export const renderStore = { ...snapshot, subscribe: (listener: Listener) => subscribeTo(listeners, listener) };
/** Recursos, temas e instancias no dependen de los patches ni de la edición de texto. */
export const renderDocumentStore = {
  getState: (): DocumentRenderState => documentState(useEditor.getState()),
  getInitialState: (): DocumentRenderState => useEditor.getInitialState(),
  subscribe: (listener: Listener) => subscribeTo(documents, listener) };
/** Un patch despierta su nodo y sus consumidores (p. ej. el grupo que lo usa como máscara). */
export function nodeRenderStore(id: string | undefined) {
  return {
    getState: (): NodeRenderState => useEditor.getState(),
    getInitialState: (): NodeRenderState => useEditor.getInitialState(),
    subscribe(listener: (state: NodeRenderState, previous: NodeRenderState) => void) {
    if (id === undefined) return () => {};
    let set = nodes.get(id);
    if (!set) nodes.set(id, set = new Set());
    set.add(listener); connect();
    return () => { set.delete(listener); if (!set.size) nodes.delete(id); disconnect(); };
  } };
}
export function useRenderState<T>(selector: (state: RenderState) => T): T { return useStore(renderStore, selector); }
export function useRenderDocumentState<T>(selector: (state: DocumentRenderState) => T): T { return useStore(renderDocumentStore, selector); }
export function useRenderNodeState<T>(id: string | undefined, selector: (state: NodeRenderState) => T): T {
  return useStore(useMemo(() => nodeRenderStore(id), [id]), selector);
}
