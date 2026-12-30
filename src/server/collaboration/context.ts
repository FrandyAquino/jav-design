import { pageById } from '../../core/model/pages.ts';
import { locate } from '../../core/model/tree.ts';
import { findResolved } from '../../core/render/resolve.ts';
import type { AgentContext } from '../agents/prompts.ts';
import { documentOutline } from './documentOutline.ts';
import type { DocStore } from '../storage/documents.ts';

export interface EditorContextScope { docId: string; pageId: string; selection: string[]; windowId?: string }
export interface EditorView extends EditorContextScope { windowId: string; home: boolean; generation: number }
/** Solo el servidor puede adjuntar este contexto; no existe una clave JSON equivalente. */
export const EDITOR_CONTEXT = Symbol('editorContext');
export async function editorAgentContext(store: Pick<DocStore, 'active' | 'get' | 'activePage' | 'selection'>, scope?: EditorContextScope, withSelection = true): Promise<AgentContext> {
  const docId = scope?.docId ?? store.active;
  const doc = await store.get(docId);
  const pageId = scope?.pageId ?? store.activePage(docId);
  const page = pageById(doc, pageId);
  if (!page) throw new Error('La página del encargo ya no existe. Envía el mensaje de nuevo desde una página disponible.');
  const selected = (withSelection ? scope?.selection ?? store.selection : []).slice(0, 12).flatMap(id => {
    const node = findResolved(doc, id);
    return node && locate(doc, id.split('/')[0])?.page.id === pageId ? [{ id, node }] : [];
  });
  const outline = documentOutline(doc, page, selected.map(({ id, node }) => ({ ...node, id })));
  return {
    docId, docName: doc.name, page: { id: page.id, name: page.name },
    selection: selected.map(({ id, node }) => ({ id, name: node.name ?? id })),
    outline: outline.lines, open: outline.open,
  };
}
