import { Info, Loader2, Share2, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { SHARE_IDE_ONLY, SHARE_LOCAL_ONLY, SHARE_REVOKE_NOTE, SHARE_SCOPE } from "../../../core/export/share.ts";
import { isIdeCanvas } from "../../lib/ide.ts";
import {
  cancelRevoke,
  closeShare,
  createShare,
  getShareUi,
  shareCreateBlocker,
  shareDialogOpener,
  shareQuotaText,
  subscribeShareUi,
} from "../../state/share.ts";
import { useEditor } from "../../state/store.ts";
import { ShareRow } from "./ShareRow.tsx";

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>("button, input, a[href]")).filter(
    (el) => el.tabIndex >= 0 && !(el as HTMLButtonElement | HTMLInputElement).disabled && el.offsetParent !== null,
  );
}

/**
 * Sprint 7 · «Compartir snapshot». Modal (como `HistoryDialog`): foco atrapado, Esc cierra (o cancela la
 * confirmación abierta), el foco vuelve a quien lo abrió. Montar una vez (p. ej. en `TopBar`) y abrir con
 * `openShare(botón)` de `state/share.ts`. Dice con claridad que el enlace es solo local y que la descarga es la forma
 * de enviarlo a otra persona.
 */
export function ShareDialog() {
  const [analytics, setAnalytics] = useState(false);
  const state = useSyncExternalStore(subscribeShareUi, getShareUi);
  const connected = useEditor((s) => s.connected);
  const docId = useEditor((s) => s.docId);
  const root = useRef<HTMLDivElement>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  const { open, seq } = state;

  useEffect(() => {
    if (!open) return;
    setAnalytics(false);
    createButton.current?.focus();
    return () => {
      const back = shareDialogOpener();
      if (back?.isConnected) back.focus();
    };
  }, [open, seq]);

  // Otro documento abierto: la lista de este ya no es la que se ve.
  useEffect(() => {
    if (open && docId !== state.docId) closeShare();
  }, [open, docId, state.docId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      const s = getShareUi();
      if (s.pending) return;
      if (s.confirm) cancelRevoke();
      else closeShare();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  if (!open) return null;
  const view = state.view;
  const blocker = shareCreateBlocker(state, connected);
  const busy = state.pending !== null || !connected;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab" || !root.current) return;
    const list = focusables(root.current);
    if (!list.length) return;
    const i = list.indexOf(document.activeElement as HTMLElement);
    const next = e.shiftKey ? (i <= 0 ? list.length - 1 : i - 1) : i < 0 || i === list.length - 1 ? 0 : i + 1;
    e.preventDefault();
    list[next]!.focus();
  };

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && !state.pending) closeShare();
      }}
    >
      <div
        ref={root}
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-dialog-title"
        aria-describedby="share-dialog-desc share-dialog-local"
        aria-busy={state.loading || state.pending !== null || undefined}
        data-jav-share-dialog=""
        onKeyDown={onKeyDown}
        className="flex max-h-[min(680px,100%)] w-[min(480px,100%)] min-w-0 flex-col rounded-xl border border-line bg-panel shadow-2xl shadow-black/50 animate-pop-in motion-reduce:animate-none"
      >
        <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line px-4">
          <h2 id="share-dialog-title" className="flex min-w-0 items-center gap-2 truncate text-[13px] font-semibold text-fg">
            <Share2 size={14} aria-hidden className="shrink-0 text-muted" />
            Compartir snapshot
          </h2>
          <button
            type="button"
            aria-label="Cerrar"
            aria-keyshortcuts="Escape"
            disabled={state.pending !== null}
            onClick={closeShare}
            className="grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg disabled:opacity-50 motion-reduce:transition-none"
          >
            <X size={14} aria-hidden />
          </button>
        </header>
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4">
          <p id="share-dialog-desc" className="text-[12px] break-words text-muted-hi">
            {SHARE_SCOPE}
          </p>
          <p id="share-dialog-local" className="flex items-start gap-2 rounded-lg border border-line bg-field/60 px-3 py-2 text-[11.5px] break-words text-fg">
            <Info size={13} aria-hidden className="mt-0.5 shrink-0 text-accent" />
            <span>{isIdeCanvas() ? SHARE_IDE_ONLY : SHARE_LOCAL_ONLY}</span>
          </p>

          <section aria-labelledby="share-create-title" className="flex flex-col gap-2">
            <h3 id="share-create-title" className="sr-only">
              Crear snapshot
            </h3>
            <label className="flex items-start gap-2 text-[12px] text-fg">
              <input type="checkbox" checked={analytics} disabled={busy} onChange={(e) => setAnalytics(e.currentTarget.checked)} className="mt-0.5" />
              <span>Activar estadísticas de apertura y tiempo por frame <span className="block text-[11px] text-muted">La persona que abra el enlace elige participar. Sin identidad ni cookies; la descarga no registra actividad.</span></span>
            </label>
            <button
              ref={createButton}
              type="button"
              aria-disabled={busy || blocker !== null || undefined}
              aria-describedby="share-dialog-status"
              data-tip={blocker ?? undefined}
              onClick={() => {
                if (!busy && !blocker) void createShare(analytics);
              }}
              className={`flex h-8 items-center justify-center gap-1.5 self-start rounded-md bg-accent px-3 text-[12px] font-medium text-white hover:bg-accent-hi focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${busy || blocker ? "cursor-not-allowed opacity-50" : ""}`}
            >
              {state.pending === "create" && <Loader2 size={13} aria-hidden className="animate-spin motion-reduce:animate-none" />}
              {state.pending === "create" ? "Creando snapshot…" : "Crear snapshot del estado actual"}
            </button>
            <p id="share-dialog-status" role="status" aria-live="polite" className="min-h-[16px] text-[11.5px] break-words text-danger">
              {state.error ?? ""}
            </p>
          </section>

          <section aria-labelledby="share-list-title" className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between gap-2">
              <h3 id="share-list-title" className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                Snapshots
              </h3>
              {view && <span className="text-[11px] text-muted">{shareQuotaText(view)}</span>}
            </div>
            {!view ? (
              <p className="flex items-center gap-2 text-[12px] text-muted">
                {state.loading && <Loader2 size={12} aria-hidden className="animate-spin motion-reduce:animate-none" />}
                {state.loading ? "Cargando…" : "No se pudo leer la lista de snapshots."}
              </p>
            ) : view.items.length === 0 ? (
              <p className="text-[12px] text-muted">Aún no hay snapshots de este documento.</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {view.items.map((info) => (
                  <ShareRow key={info.id} info={info} state={state} disabled={busy} />
                ))}
              </ul>
            )}
          </section>

          {view && view.orphans.length > 0 && (
            <section aria-labelledby="share-orphans-title" className="flex flex-col gap-2">
              <h3 id="share-orphans-title" className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                De documentos borrados
              </h3>
              <p className="text-[11px] text-muted">Estos enlaces siguen activos aunque su documento ya no exista.</p>
              <ul className="flex flex-col gap-1.5">
                {view.orphans.map((info) => (
                  <ShareRow key={info.id} info={info} state={state} disabled={busy} />
                ))}
              </ul>
            </section>
          )}

          <p className="text-[11px] break-words text-muted">{SHARE_REVOKE_NOTE}</p>
        </div>
      </div>
    </div>
  );
}
