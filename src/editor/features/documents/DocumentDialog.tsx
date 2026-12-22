import { Loader2, X } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { EditorDialog } from "../../ui/EditorDialog.tsx";
import { DOCUMENT_NAME_MAX } from "../../../core/model/documentName.ts";
import {
  closeDocumentDialog,
  deleteDescription,
  dialogBlocker,
  documentDialogOpener,
  getDocumentsUi,
  renameProblem,
  setRenameDraft,
  submitDocumentDialog,
  subscribeDocumentsUi,
} from "../../state/documents.ts";
import { useEditor } from "../../state/store.ts";

/**
 * Sprint 6 · «Renombrar documento» y «¿Borrar «Nombre»?». Montado una vez en `DocumentsMenu` (fuera del Popover).
 * Modal como `PasteConflictDialog`: foco atrapado, Esc cancela (salvo con la petición en curso), el foco vuelve al
 * disparador. Borrar es `alertdialog` con «Cancelar» enfocado: Enter no borra por accidente.
 */
export function DocumentDialog() {
  const { dialog: activeDialog } = useSyncExternalStore(subscribeDocumentsUi, getDocumentsUi);
  const retained = useRef(activeDialog);
  if (activeDialog) retained.current = activeDialog;
  const dialog = activeDialog ?? retained.current;
  const connected = useEditor((s) => s.connected);
  const documents = useEditor((s) => s.documents);
  const docId = useEditor((s) => s.docId);
  const field = useRef<HTMLInputElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const open = activeDialog !== null;
  const seq = dialog?.seq ?? 0;
  const kind = dialog?.kind;

  // Al abrir: foco en el campo (todo seleccionado) o en «Cancelar». Al cerrar: vuelve a quien lo abrió.
  useEffect(() => {
    if (!open) return;
    if (kind === "rename") {
      field.current?.focus();
      field.current?.select();
    } else cancel.current?.focus();
  }, [open, seq, kind]);

  if (!dialog) return null;
  const blocker = dialogBlocker(dialog, { connected, documents });
  const problem = dialog.kind === "rename" && dialog.draft !== dialog.name ? renameProblem(dialog) : null;
  const error = dialog.error ?? problem ?? blocker;
  const disabled = dialog.pending || blocker !== null || problem !== null;
  const isRename = dialog.kind === "rename";
  const title = isRename ? "Renombrar documento" : `¿Borrar «${dialog.name}»?`;

  return (
    <EditorDialog open={open} title={title} width={380}
        role={isRename ? "dialog" : "alertdialog"}
        aria-labelledby="document-dialog-title"
        aria-describedby="document-dialog-desc"
        aria-busy={dialog.pending || undefined}
        data-jav-document-dialog={dialog.kind}
        onDismiss={closeDocumentDialog} dismissOutside={!dialog.pending}
        initialFocus={() => isRename ? field.current : cancel.current}
        returnFocus={() => { const back = documentDialogOpener(); (back?.isConnected ? back : document.querySelector<HTMLElement>('header button[aria-label^="Documento: "]'))?.focus(); }}
    >
        <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line px-4">
          <h2 id="document-dialog-title" className="min-w-0 truncate text-[13px] font-semibold text-fg" data-tip={title}>
            {title}
          </h2>
          <button
            type="button"
            aria-label="Cerrar"
            aria-keyshortcuts="Escape"
            disabled={dialog.pending}
            onClick={closeDocumentDialog}
            className="grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg disabled:opacity-50 motion-reduce:transition-none"
          >
            <X size={14} aria-hidden />
          </button>
        </header>
        <form
          className="flex min-w-0 flex-col gap-3 p-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (!disabled) void submitDocumentDialog();
          }}
        >
          {isRename ? (
            <>
              <p id="document-dialog-desc" className="text-[12px] break-words text-muted-hi">
                El nombre cambia en la lista y en el título; los enlaces y las librerías siguen funcionando.
              </p>
              <input
                ref={field}
                aria-label="Nombre del documento"
                aria-invalid={problem !== null || undefined}
                aria-describedby="document-dialog-error"
                maxLength={DOCUMENT_NAME_MAX + 20}
                readOnly={dialog.pending}
                value={dialog.draft}
                onChange={(e) => setRenameDraft(e.target.value)}
                className={`h-8 w-full min-w-0 rounded-md border bg-field px-2.5 text-[12px] text-fg outline-none focus-visible:border-focus ${problem ? "border-danger" : "border-line"}`}
              />
            </>
          ) : (
            <p id="document-dialog-desc" className="text-[12px] break-words text-muted-hi">
              {deleteDescription({ isActive: dialog.id === docId, isLast: documents.length <= 1 })}
            </p>
          )}
          <p id="document-dialog-error" role="status" aria-live="polite" className="min-h-[16px] text-[11.5px] break-words text-danger">
            {error ?? ""}
          </p>
          <div className="flex justify-end gap-1.5">
            <button
              ref={cancel}
              type="button"
              disabled={dialog.pending}
              onClick={closeDocumentDialog}
              className="h-8 rounded-md bg-field px-3 text-[12px] font-medium text-fg hover:bg-panel-hi disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              aria-disabled={disabled || undefined}
              data-tip={blocker ?? undefined}
              className={`flex h-8 items-center gap-1.5 rounded-md px-3 text-[12px] font-medium ${
                isRename ? "bg-accent text-white hover:bg-accent-hi" : "bg-danger/15 text-danger hover:bg-danger/25"
              } ${disabled ? "cursor-not-allowed opacity-50" : ""}`}
            >
              {dialog.pending && <Loader2 size={13} aria-hidden className="animate-spin motion-reduce:animate-none" />}
              {isRename ? (dialog.pending ? "Renombrando…" : "Renombrar") : dialog.pending ? "Borrando…" : "Borrar documento"}
            </button>
          </div>
        </form>
    </EditorDialog>
  );
}
