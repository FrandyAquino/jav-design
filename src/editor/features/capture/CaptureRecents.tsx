import { useEffect, useState } from "react";
import { FolderOpen, Globe, Loader2, X } from "lucide-react";
import { deleteCaptureHistory, loadCaptureHistory, openCaptureFolder, openCaptureHistoryEntry, type CaptureState } from "../../state/capture.ts";
import { OPEN_FOLDER_LABEL, RECENTS_DELETE_FAILED_TEXT, RECENTS_FOLDER_TIP, BUSY_REASON, HISTORY_FAILED_TEXT, HISTORY_LOADING_TEXT, HISTORY_REMOVE_LABEL, historyWhen, RECENTS_EMPTY_TEXT, RECENTS_HINT, RECENTS_LABEL, recentParts, recentVisits } from "./captureBarModel.ts";

/**
 * Portada del panel del navegador sin página abierta: «Webs recientes» con un clic para volver a abrirlas. La vista
 * nativa está oculta mientras no hay página, así que esto es lo que se ve. El historial es dato privado del servidor:
 * se pide al montar (el editor no lo guarda; con «Recordar sesiones» lo conserva el escritorio).
 */
export function CaptureRecents({ s }: { s: Pick<CaptureState, "history" | "phase" | "navigating"> }) {
  const [failed, setFailed] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const [folderPending, setFolderPending] = useState(false);
  const [now] = useState(() => Date.now());
  const busy = s.phase !== "idle" || s.navigating;

  useEffect(() => {
    let live = true;
    loadCaptureHistory().catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  const visits = recentVisits(s.history);
  return (
    <div className="absolute inset-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[520px] flex-col gap-3 px-4 py-6">
        <div className="flex items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h2 className="text-[13px] font-medium text-fg">{RECENTS_LABEL}</h2>
            <p className="text-[12px] text-muted">{RECENTS_HINT}</p>
          </div>
          {/* Un proyecto local no necesita ninguna web abierta antes. */}
          <button
            type="button"
            aria-disabled={busy || folderPending ? true : undefined}
            aria-busy={folderPending || undefined}
            data-tip={busy ? BUSY_REASON : RECENTS_FOLDER_TIP}
            onClick={() => {
              if (busy || folderPending) return;
              setFolderPending(true);
              void openCaptureFolder().finally(() => setFolderPending(false));
            }}
            className="flex h-[var(--control-height-md)] shrink-0 cursor-pointer items-center gap-1.5 rounded-[var(--radius-control)] border border-line px-2.5 text-[12px] font-medium text-fg transition-colors duration-150 hover:bg-panel-hi aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-disabled:hover:bg-transparent motion-reduce:transition-none"
          >
            {folderPending ? <Loader2 size={13} aria-hidden className="animate-spin" /> : <FolderOpen size={13} aria-hidden />}
            {OPEN_FOLDER_LABEL}
          </button>
        </div>
        {visits === null ? (
          <p role="status" className="flex items-center gap-2 py-2 text-[12px] text-muted">
            {failed ? HISTORY_FAILED_TEXT : (
              <>
                <Loader2 size={12} aria-hidden className="animate-spin" />
                {HISTORY_LOADING_TEXT}
              </>
            )}
          </p>
        ) : visits.length === 0 ? (
          <p className="rounded-[var(--radius-control)] border border-dashed border-line px-3 py-4 text-center text-[12px] text-muted">{RECENTS_EMPTY_TEXT}</p>
        ) : (
          <ul aria-label={RECENTS_LABEL} className="flex flex-col gap-0.5">
            {visits.map((entry) => {
              const { title, detail, name } = recentParts(entry);
              return (
                <li key={entry.id} className="group flex items-center gap-0.5">
                  <button
                    type="button"
                    aria-label={name}
                    aria-disabled={busy ? true : undefined}
                    data-tip={busy ? BUSY_REASON : undefined}
                    onClick={() => {
                      if (!busy) openCaptureHistoryEntry(entry);
                    }}
                    className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-[var(--radius-control)] px-2 py-1.5 text-left transition-colors duration-150 hover:bg-panel-hi aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-disabled:hover:bg-transparent motion-reduce:transition-none"
                  >
                    <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-md border border-line bg-field text-muted">
                      <Globe size={14} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[13px] font-medium text-fg">{title}</span>
                      <span className="truncate text-[11px] text-muted">{detail}</span>
                    </span>
                    <span className="shrink-0 text-[11px] text-muted tabular-nums">{historyWhen(entry.at, now)}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`${HISTORY_REMOVE_LABEL}: ${entry.text}`}
                    data-tip={HISTORY_REMOVE_LABEL}
                    onClick={() => {
                      setDeleteFailed(false);
                      void deleteCaptureHistory(entry.id).catch(() => setDeleteFailed(true));
                    }}
                    className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted opacity-0 transition-opacity duration-150 group-hover:opacity-100 hover:bg-panel-hi hover:text-fg focus-visible:opacity-100 motion-reduce:transition-none"
                  >
                    <X size={12} aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {deleteFailed && (
          <p role="alert" className="text-[12px] text-danger">
            {RECENTS_DELETE_FAILED_TEXT}
          </p>
        )}
      </div>
    </div>
  );
}
