import type { JavDocument, NodeProps } from "../../core/model/types.ts";
import { pageOf } from "../../core/model/pages.ts";
import { findResolved } from "../../core/render/resolve.ts";

let sequence = 0;
let active: { token: number; docId: string; pageId: string; ids: readonly string[]; preservePatches: boolean } | null = null;

/** Solo propiedad de la vista provisional; geometría y puntero siguen en el controlador del canvas. */
export function beginCanvasGesture(docId: string, pageId: string, ids: readonly string[], preservePatches = true): number {
  const token = ++sequence;
  active = { token, docId, pageId, ids: [...ids], preservePatches };
  return token;
}

export function endCanvasGesture(token?: number): void {
  if (token === undefined || active?.token === token) active = null;
}

export const isCanvasGestureCurrent = (token: number, docId: string, pageId: string): boolean =>
  active?.token === token && active.docId === docId && active.pageId === pageId;

/** La revisión autoritativa avanza, pero no equivale a confirmar un gesto que aún no se envió. */
export function patchesForIncomingDocument(docId: string, pageId: string, doc: JavDocument, patches: Record<string, Partial<NodeProps>>): Record<string, Partial<NodeProps>> {
  if (!active) return {};
  if (active.docId !== docId || active.pageId !== pageId || [...active.ids, ...(active.preservePatches ? Object.keys(patches) : [])].some(id => pageOf(doc, id)?.id !== pageId || !findResolved(doc, id))) {
    active = null;
    return {};
  }
  return active.preservePatches ? patches : {};
}
