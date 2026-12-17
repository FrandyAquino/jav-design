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
  return <EditorDialog open={open} title="Nuevo documento" width={368}
    data-jav-new-document-dialog="" onDismiss={() => { if (!pending) closeNewDocument(); }} dismissOutside={!pending} returnFocus={restoreNewDocumentFocus}
    onExitComplete={() => { if (!newDocumentIsOpen()) setMounted(false); }}>
    <Suspense fallback={<p role="status" className="p-4 text-xs text-muted">Cargando plantillas…</p>}>
      <Form close={closeNewDocument} onPendingChange={setPending} />
    </Suspense>
  </EditorDialog>;
}
