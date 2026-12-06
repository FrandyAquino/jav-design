import { useEffect, useState } from "react";
import { Globe, History, Loader2, Search, X } from "lucide-react";
import { Popover } from "../../ui/Popover.tsx";
import { deleteCaptureHistory, loadCaptureHistory, loadCaptureSettings, openCaptureHistoryEntry, type CaptureState } from "../../state/capture.ts";
import {
  BUSY_REASON,
  HISTORY_CLEAR_CONFIRM,
  HISTORY_CLEAR_LABEL,
  HISTORY_EMPTY_TEXT,
  HISTORY_EPHEMERAL_NOTE,
  HISTORY_FAILED_TEXT,
  HISTORY_LABEL,
  HISTORY_LOADING_TEXT,
  HISTORY_REMOVE_LABEL,
  historyEntryText,
  historyWhen,
} from "./captureBarModel.ts";

/** Lo que cabe en el panel: el historial guarda más (`CAPTURE_SEARCH_LIMITS.historyEntries`), se enseñan las recientes. */
const VISIBLE = 50;
/** Plazo de «Confirmar borrado» (como «Cerrar sesión y borrar datos»). */
const CONFIRM_MS = 4000;

const ICON_TRIGGER =
  "flex size-[var(--control-height-md)] shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-control)] text-fg transition-colors duration-150 hover:bg-panel-hi aria-disabled:cursor-not-allowed aria-disabled:text-muted aria-disabled:hover:bg-transparent aria-expanded:bg-panel-hi motion-reduce:transition-none";

type HistoryState = Pick<CaptureState, "history" | "phase" | "settings">;

/**
 * «Historial» del navegador integrado: búsquedas y páginas visitadas, más recientes primero. Cada fila reabre la
 * página o repite la búsqueda; la X la quita. «Borrar historial» pide confirmación en dos clics en el mismo sitio.
 * El historial es dato privado del servidor: se pide al abrir el panel (nada se guarda en el editor).
 */
export function HistoryMenu({ s }: { s: HistoryState }) {
  const busy = s.phase !== "idle";
  return (
    <Popover
      align="right"
      role="dialog"
      label={HISTORY_LABEL}
      className="w-[340px]"
      trigger={() => (
        <button type="button" aria-label={HISTORY_LABEL} data-tip={busy ? `${HISTORY_LABEL}. ${BUSY_REASON}` : HISTORY_LABEL} className={ICON_TRIGGER}>
          <History size={14} aria-hidden />
        </button>
      )}
    >
      {(close) => <HistoryPanel s={s} busy={busy} close={close} />}
    </Popover>
  );
}

function HistoryPanel({ s, busy, close }: { s: HistoryState; busy: boolean; close: () => void }) {
  const [failed, setFailed] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    let live = true;
    loadCaptureHistory().catch(() => live && setFailed(true));
    // El pie dice si lo nuevo se guarda: hace falta «Recordar sesiones».
    if (!s.settings) loadCaptureSettings().catch(() => {});
    return () => {
      live = false;
    };
    // Una vez al abrir el panel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!confirm) return;
    const t = setTimeout(() => setConfirm(false), CONFIRM_MS);
    return () => clearTimeout(t);
  }, [confirm]);

  const entries = s.history?.slice(0, VISIBLE) ?? null;
  const clearAll = () => {
    if (clearing) return;
    if (!confirm) return setConfirm(true);
    setConfirm(false);
    setClearing(true);
    deleteCaptureHistory("all")
      .catch(() => setFailed(true))
      .finally(() => setClearing(false));
  };

  return (
    <div className="flex max-h-[420px] flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto p-1">
        {entries === null ? (
          <p role="status" className="flex items-center gap-2 px-2 py-3 text-[12px] text-muted">
            {failed ? HISTORY_FAILED_TEXT : (
              <>
                <Loader2 size={12} aria-hidden className="animate-spin" />
                {HISTORY_LOADING_TEXT}
              </>
            )}
          </p>
        ) : entries.length === 0 ? (
          <p className="px-2 py-3 text-[12px] text-muted">{HISTORY_EMPTY_TEXT}</p>
        ) : (
          <ul aria-label={HISTORY_LABEL}>
            {entries.map((entry) => {
              const { text, name } = historyEntryText(entry);
              const Icon = entry.kind === "visit" ? Globe : Search;
              return (
                <li key={entry.id} className="group flex items-center gap-0.5">
                  <button
                    type="button"
                    aria-label={name}
                    aria-disabled={busy ? true : undefined}
                    data-tip={busy ? BUSY_REASON : text}
                    onClick={() => {
                      if (busy) return;
                      if (openCaptureHistoryEntry(entry)) close();
                    }}
                    className="flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 text-left text-[12px] text-fg transition-colors duration-150 hover:bg-field aria-disabled:cursor-not-allowed aria-disabled:text-muted motion-reduce:transition-none"
                  >
                    <Icon size={13} aria-hidden className="shrink-0 text-muted" />
                    <span className="min-w-0 flex-1 truncate">{text}</span>
                    <span className="shrink-0 text-[11px] text-muted tabular-nums">{historyWhen(entry.at, now)}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`${HISTORY_REMOVE_LABEL}: ${text}`}
                    data-tip={HISTORY_REMOVE_LABEL}
                    onClick={() => void deleteCaptureHistory(entry.id).catch(() => setFailed(true))}
                    className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted opacity-60 transition-opacity duration-150 group-hover:opacity-100 hover:bg-field hover:text-fg focus-visible:opacity-100 motion-reduce:transition-none"
                  >
                    <X size={12} aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="flex items-center gap-2 border-t border-line px-2 py-1.5">
        <p className="min-w-0 flex-1 text-[11px] text-muted">{s.settings && !s.settings.remember ? HISTORY_EPHEMERAL_NOTE : failed && entries !== null ? HISTORY_FAILED_TEXT : ""}</p>
        <button
          type="button"
          aria-disabled={!entries?.length || clearing ? true : undefined}
          onClick={() => {
            if (entries?.length) clearAll();
          }}
          className="h-7 shrink-0 cursor-pointer rounded-md px-2 text-[12px] font-medium text-danger transition-colors duration-150 hover:bg-danger/10 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent motion-reduce:transition-none"
        >
          {confirm ? HISTORY_CLEAR_CONFIRM : HISTORY_CLEAR_LABEL}
        </button>
      </div>
    </div>
  );
}
