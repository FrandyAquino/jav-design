/**
 * Borradores en vivo: lo que cada agente está escribiendo, pintado sobre el documento antes de confirmarse. Es solo
 * vista: `doc` sigue siendo el del servidor y es el que leen selección, edición, capturas y exportación.
 */
import { applyDocumentDelta, type DocumentDelta } from "../../core/operations/documentDelta.ts";
import { overlayDelta } from "../../core/operations/overlayDelta.ts";
import { treeIndex } from "../../core/model/treeIndex.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { mountRequest, subscribeMount } from "../lib/canvasMount.ts";
import { useEditor } from "./store.ts";

/** Documento con borradores; solo vale mientras `base` siga siendo el documento vigente. */
export interface DraftView {
  base: JavDocument;
  doc: JavDocument;
  /** Capas que aún no existen en `base` → hilo que las está dibujando (sea cual sea su id). */
  ghosts: ReadonlyMap<string, string>;
}

/** Prefijo de los ids que el servidor pone a las capas aún sin confirmar: el lienzo no las deja elegir. */
export const DRAFT_ID_PREFIX = "jdraft-";

interface Entry {
  docId: string;
  /** Documento vigente al llegar: es sobre el que se calculó el delta. */
  base: JavDocument;
  delta: DocumentDelta;
  /** Confirmado: se retira con el próximo cambio del documento. */
  settled?: boolean;
}

const drafts = new Map<string, Entry>();

function viewOf(doc: JavDocument | null, docId: string): DraftView | null {
  if (!doc || mountRequest().capturing) return null;
  let shown = doc;
  const ghosts = new Map<string, string>();
  const committed = treeIndex(doc);
  for (const [threadId, entry] of drafts) {
    if (entry.docId !== docId) { drafts.delete(threadId); continue; }
    try {
      shown = applyDocumentDelta(shown, overlayDelta(entry.base, entry.delta, shown));
      for (const { id } of entry.delta.nodes) if (committed.node(id) === undefined) ghosts.set(id, threadId);
    } catch { /* No encaja con lo que ya hay: espera a su próxima pasada sin tocar los borradores de los demás. */ }
  }
  return shown === doc ? null : { base: doc, doc: shown, ghosts };
}

const isDelta = (v: unknown): v is DocumentDelta => {
  const d = v as Partial<DocumentDelta> | null;
  return !!d && typeof d === "object" && Array.isArray(d.root) && Array.isArray(d.nodes) && Array.isArray(d.removed);
};

const refresh = () => {
  const s = useEditor.getState();
  const draftView = viewOf(s.doc, s.docId);
  if (draftView || s.draftView) useEditor.setState({ draftView });
};

export function receiveDraft(msg: { threadId?: unknown; docId?: unknown; delta?: unknown; settled?: unknown }): void {
  if (typeof msg.threadId !== "string" || typeof msg.docId !== "string") return;
  if (isDelta(msg.delta)) {
    const { doc, docId } = useEditor.getState();
    if (!doc || msg.docId !== docId) return;
    drafts.set(msg.threadId, { docId: msg.docId, base: doc, delta: msg.delta });
  } else {
    const entry = drafts.get(msg.threadId);
    if (!entry) return;
    if (msg.settled === true) { entry.settled = true; return; }
    drafts.delete(msg.threadId);
  }
  refresh();
}

/** Vista para un documento recién llegado: va en el mismo `setState`, así lo confirmado sustituye a su borrador sin parpadeo. */
export function draftViewFor(doc: JavDocument, docId: string): DraftView | null {
  for (const [threadId, entry] of drafts) if (entry.settled) drafts.delete(threadId);
  return drafts.size ? viewOf(doc, docId) : null;
}

/** Conexión perdida: no llegará quien los retire. */
export function clearDrafts(): void {
  drafts.clear();
  if (useEditor.getState().draftView) useEditor.setState({ draftView: null });
}

/** Documento que se pinta en el lienzo. */
export const shownDocument = (s: { doc: JavDocument | null; draftView: DraftView | null }): JavDocument | null =>
  s.draftView && s.draftView.base === s.doc ? s.draftView.doc : s.doc;

// Una captura o una medida ve siempre el documento confirmado.
let capturing = false;
subscribeMount(() => {
  if (mountRequest().capturing === capturing) return;
  capturing = mountRequest().capturing;
  if (drafts.size) refresh();
});
