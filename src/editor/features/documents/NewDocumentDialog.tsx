import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from 'react';
import { closeNewDocument, newDocumentIsOpen, restoreNewDocumentFocus, subscribeNewDocument } from '../../state/newDocument.ts';
import { EditorDialog } from '../../ui/EditorDialog.tsx';

const Form = lazy(() => import('./NewDocumentForm.tsx'));

/** Permanece fuera de los menús: la paleta y Documento comparten el mismo ciclo de foco. */
export function NewDocumentDialog() {
  const open = useSyncExternalStore(subscribeNewDocument, newDocumentIsOpen);
  const [mounted, setMounted] = useState(open);
  const [pending, setPending] = useState(false);
  useEffect(() => { if (open) setMounted(true); }, [open]);
  if (!open && !mounted) return null;
  return <EditorDialog open={open} title="Nuevo documento" width={328}
    data-jav-new-document-dialog="" onDismiss={() => { if (!pending) closeNewDocument(); }} dismissOutside={!pending} returnFocus={restoreNewDocumentFocus}
    onExitComplete={() => { if (!newDocumentIsOpen()) setMounted(false); }}>
    <div className="p-4"><Suspense fallback={<p role="status" className="text-xs text-muted">Cargando plantillas…</p>}><Form close={closeNewDocument} onPendingChange={setPending} /></Suspense><div className="mt-3 flex justify-end"><button type="button" disabled={pending} className="jav-action rounded-md px-3 py-1.5 text-xs text-muted hover:bg-field disabled:opacity-50" onClick={closeNewDocument}>Cancelar</button></div></div>
  </EditorDialog>;
}
