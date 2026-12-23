import type { CommitReceipt } from "../../core/agents/activityJournal.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { isLockedInEditor, locateInEditor } from "../lib/documentLookup.ts";
import { nodeEl } from "../lib/dom.ts";
import { useEditor } from "../state/store.ts";
import { sendDiagnostics } from "./sendDiagnostics.ts";

const pending = new WeakMap<JavDocument, CommitReceipt>();

/** El recibo viaja con el snapshot confirmado. No buscar por revisión aproximada. */
export function receiveCommit(doc: JavDocument, receipt: CommitReceipt | undefined, revision: number | null, session?: string) {
  if (!receipt?.proof || !session || revision === null || receipt.proof.documentKey !== session ||
      receipt.proof.revision !== revision || !Array.isArray(receipt.inserted)) return;
  const observed = { documentKey: session, revision };
  sendDiagnostics.received(receipt.proof, observed);
  if (receipt.inserted.length && sendDiagnostics.traceSnapshot().some(e => e.phase === "received" &&
      e.documentKey === session && e.revision === revision && e.toolCallId === receipt.proof.toolCallId)) pending.set(doc, receipt);
}

/** Solo Canvas, después del commit de React. Una capa ya existente no prueba que se pintaran sus estilos nuevos. */
export function checkEditableFrame(doc: JavDocument | null, viewport: HTMLElement | null) {
  const receipt = doc && pending.get(doc);
  if (!receipt || !viewport || !doc) return;
  const { proof, inserted } = receipt;
  const raf = requestAnimationFrame(() => {
    pending.delete(doc);
    const s = useEditor.getState();
    if (s.doc !== doc || !s.connected || s.timeline?.session !== proof.documentKey || s.presenting ||
        document.visibilityState !== "visible" || viewport.closest("[inert]") || document.querySelector('[aria-modal="true"]')) return;
    const box = viewport.getBoundingClientRect();
    for (const id of inserted) {
      if (locateInEditor(doc, id)?.page.id !== s.pageId || isLockedInEditor(doc, id) || s.patches[id]) continue;
      const el = nodeEl(id);
      if (!el || !viewport.contains(el) || !el.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const r = el.getBoundingClientRect();
      const left = Math.max(box.left, r.left), right = Math.min(box.right, r.right);
      const top = Math.max(box.top, r.top), bottom = Math.min(box.bottom, r.bottom);
      if (right <= left || bottom <= top) continue;
      const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
      if (!hit || !el.contains(hit)) continue;
      sendDiagnostics.frame(proof, { documentKey: proof.documentKey, revision: proof.revision, editableToolCallId: proof.toolCallId });
      return;
    }
  });
  return () => cancelAnimationFrame(raf);
}
