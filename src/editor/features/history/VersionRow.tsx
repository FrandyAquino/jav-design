import { Loader2, Pencil, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { VERSION_NAME_MAX, type VersionInfo } from "../../../core/model/history.ts";
import {
  askDelete,
  askRestore,
  cancelConfirm,
  formatBytes,
  formatWhen,
  restoreExplanation,
  runConfirm,
  setRenameVersionDraft,
  startRename,
  submitRename,
  type HistoryUi,
} from "../../state/history.ts";

const ICON_BUTTON =
  "grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg disabled:opacity-40 motion-reduce:transition-none";

/**
 * Una versión de la lista: nombre, fecha y acciones. Renombrar es en línea (Enter guarda, Esc cancela).
 * Restaurar y borrar piden confirmación en la propia fila, con el texto que explica qué pasa; el foco va a
 * «Cancelar» (Enter no restaura ni borra por accidente) y vuelve al botón que la abrió.
 */
export function VersionRow({ version, state, disabled }: { version: VersionInfo; state: HistoryUi; disabled: boolean }) {
  const renaming = state.renaming?.versionId === version.id ? state.renaming : null;
  const confirm = state.confirm?.versionId === version.id ? state.confirm.kind : null;
  const pending = state.pending;
  const field = useRef<HTMLInputElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const restoreButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);

  const isRenaming = renaming !== null;
  useEffect(() => {
    if (!isRenaming) return;
    field.current?.focus();
    field.current?.select();
    // Al terminar, el foco vuelve a «Renombrar» (que se vuelve a montar con la fila normal).
    return () => {
      requestAnimationFrame(() => {
        const row = document.querySelector<HTMLElement>(`[data-jav-version="${version.id}"] button[aria-label^="Renombrar"]`);
        row?.focus();
      });
    };
  }, [isRenaming, version.id]);

  useEffect(() => {
    if (!confirm) return;
    cancel.current?.focus();
    const back = confirm === "restore" ? restoreButton.current : deleteButton.current;
    return () => {
      if (back?.isConnected) back.focus();
    };
  }, [confirm]);

  const titleId = `version-${version.id}-name`;
  const descId = `version-${version.id}-confirm`;
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-lg border border-line bg-field/40 px-3 py-2" aria-labelledby={titleId} data-jav-version={version.id}>
      <div className="flex min-w-0 items-center gap-2">
        <div className="min-w-0 flex-1">
          {renaming ? (
            <form
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                void submitRename();
              }}
            >
              <input
                ref={field}
                aria-label={`Nombre de la versión «${version.name}»`}
                maxLength={VERSION_NAME_MAX + 20}
                readOnly={pending !== null}
                value={renaming.draft}
                onChange={(e) => setRenameVersionDraft(e.target.value)}
                onBlur={() => {
                  if (pending === null) void submitRename();
                }}
                className="h-7 w-full min-w-0 rounded-md border border-line bg-field px-2 text-[12px] text-fg outline-none focus-visible:border-focus"
              />
            </form>
          ) : (
            <p id={titleId} className="truncate text-[12px] font-medium text-fg" data-tip={version.name}>
              {version.name}
            </p>
          )}
          <p className="flex items-center gap-1.5 text-[11px] text-muted">
            {version.kind === "auto" && (
              <span className="rounded bg-panel-hi px-1 py-px text-[10px] font-medium uppercase tracking-wide text-muted-hi">Automática</span>
            )}
            <span>{formatWhen(version.createdAt)}</span>
            <span aria-hidden>·</span>
            <span>{formatBytes(version.bytes)}</span>
          </p>
        </div>
        {!renaming && (
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              ref={restoreButton}
              type="button"
              aria-label={`Restaurar «${version.name}»`}
              data-tip="Restaurar"
              disabled={disabled}
              onClick={() => askRestore(version.id)}
              className={ICON_BUTTON}
            >
              <RotateCcw size={13} aria-hidden />
            </button>
            <button
              type="button"
              aria-label={`Renombrar «${version.name}»`}
              data-tip="Renombrar"
              disabled={disabled}
              onClick={() => startRename(version.id)}
              className={ICON_BUTTON}
            >
              <Pencil size={13} aria-hidden />
            </button>
            <button
              ref={deleteButton}
              type="button"
              aria-label={`Borrar «${version.name}»`}
              data-tip="Borrar"
              disabled={disabled}
              onClick={() => askDelete(version.id)}
              className={`${ICON_BUTTON} hover:text-danger`}
            >
              <Trash2 size={13} aria-hidden />
            </button>
          </div>
        )}
      </div>
      {confirm && (
        <div role="group" aria-labelledby={titleId} aria-describedby={descId} className="flex flex-col gap-2 border-t border-line pt-2">
          <p id={descId} className="text-[11.5px] break-words text-muted-hi">
            {confirm === "restore" ? restoreExplanation(version.name) : "La versión se borra para siempre. El documento no cambia."}
          </p>
          <div className="flex justify-end gap-1.5">
            <button
              ref={cancel}
              type="button"
              disabled={pending !== null}
              onClick={cancelConfirm}
              className="h-7 rounded-md bg-field px-2.5 text-[12px] font-medium text-fg hover:bg-panel-hi disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              aria-disabled={pending !== null || undefined}
              onClick={() => {
                if (pending === null) void runConfirm();
              }}
              className={`flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium ${
                confirm === "restore" ? "bg-accent text-white hover:bg-accent-hi" : "bg-danger/15 text-danger hover:bg-danger/25"
              } ${pending !== null ? "cursor-not-allowed opacity-60" : ""}`}
            >
              {(pending === "restore" || pending === "delete") && <Loader2 size={12} aria-hidden className="animate-spin motion-reduce:animate-none" />}
              {confirm === "restore" ? (pending === "restore" ? "Restaurando…" : "Restaurar versión") : pending === "delete" ? "Borrando…" : "Borrar versión"}
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
