import { AlertTriangle, History, Loader2, X } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { VERSION_NAME_MAX, type HistoryStep } from "../../../core/model/history.ts";
import {
  cancelConfirm,
  cancelRename,
  closeHistory,
  createBlocker,
  dismissHistoryWarning,
  formatWhen,
  getHistoryUi,
  historyChanged,
  historyDialogOpener,
  quotaText,
  saveVersion,
  setVersionDraft,
  subscribeHistoryUi,
  warningText,
} from "../../state/history.ts";
import { useEditor } from "../../state/store.ts";
import { VersionRow } from "./VersionRow.tsx";

/** Pasos visibles por pila (el resto se resume). */
const VISIBLE_STEPS = 8;
const VersionCompare = lazy(() => import("./VersionCompare.tsx"));

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>("button, input, select, summary")).filter(
    (el) => el.tabIndex >= 0 && !(el as HTMLButtonElement | HTMLInputElement).disabled && el.offsetParent !== null,
  );
}

/**
 * Sprint 7 · «Historial y versiones». Modal (como `DocumentDialog`): foco atrapado, Esc cierra (o cancela la
 * confirmación/renombrado abierto), el foco vuelve a quien lo abrió. Montar una vez (p. ej. en `TopBar`) y abrir con
 * `openHistory(botón)` de `state/history.ts`. Explica que el historial sobrevive a reinicios y qué hace restaurar.
 */
export function HistoryDialog() {
  const state = useSyncExternalStore(subscribeHistoryUi, getHistoryUi);
  const connected = useEditor((s) => s.connected);
  const doc = useEditor((s) => s.doc);
  const docId = useEditor((s) => s.docId);
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const { open, seq } = state;
  const [comparing, setComparing] = useState(false);

  useEffect(() => { setComparing(false); }, [seq, docId]);

  useEffect(() => {
    if (!open) return;
    field.current?.focus();
    return () => {
      const back = historyDialogOpener();
      if (back?.isConnected) back.focus();
    };
  }, [open, seq]);

  // Con el diálogo abierto, cada cambio del documento (deshacer, un agente…) pone la lista al día.
  useEffect(() => {
    if (!open || !doc) return;
    const t = setTimeout(() => historyChanged(docId), 300);
    return () => clearTimeout(t);
  }, [open, doc, docId]);

  // Otro documento abierto: el historial de este ya no es el que se ve.
  useEffect(() => {
    if (open && docId !== state.docId) closeHistory();
  }, [open, docId, state.docId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      // Esc deshace lo último abierto: confirmación, renombrado y, si no hay nada, el diálogo.
      const s = getHistoryUi();
      if (s.pending) return;
      if (s.confirm) cancelConfirm();
      else if (s.renaming) cancelRename();
      else closeHistory();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  if (!open) return null;
  const view = state.view;
  const blocker = createBlocker(state, connected);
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
        if (e.target === e.currentTarget && !state.pending) closeHistory();
      }}
    >
      <div
        ref={root}
        role="dialog"
        aria-modal="true"
        aria-labelledby="history-dialog-title"
        aria-describedby="history-dialog-desc"
        aria-busy={state.loading || state.pending !== null || undefined}
        data-jav-history-dialog=""
        onKeyDown={onKeyDown}
        className={`flex ${comparing ? "max-h-[min(900px,100%)] w-[min(1100px,100%)]" : "max-h-[min(640px,100%)] w-[min(440px,100%)]"} min-w-0 flex-col rounded-xl border border-line bg-panel shadow-2xl shadow-black/50 animate-pop-in motion-reduce:animate-none`}
      >
        <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line px-4">
          <h2 id="history-dialog-title" className="flex min-w-0 items-center gap-2 truncate text-[13px] font-semibold text-fg">
            <History size={14} aria-hidden className="shrink-0 text-muted" />
            Historial y versiones
          </h2>
          <button
            type="button"
            aria-label="Cerrar"
            aria-keyshortcuts="Escape"
            disabled={state.pending !== null}
            onClick={closeHistory}
            className="grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg disabled:opacity-50 motion-reduce:transition-none"
          >
            <X size={14} aria-hidden />
          </button>
        </header>
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4">
          <p id="history-dialog-desc" className="text-[12px] break-words text-muted-hi">
            Los pasos de deshacer y rehacer se guardan en disco y siguen ahí tras cerrar Jav (hasta {view?.limits.steps ?? 100}). Una versión con nombre guarda el documento entero para volver a él cuando quieras.
          </p>

          {view?.warnings.length ? (
            <ul className="flex flex-col gap-2" aria-label="Avisos del historial">
              {view.warnings.map((w) => (
                <li key={w.id} role="alert" className="flex items-start gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2">
                  <AlertTriangle size={13} aria-hidden className="mt-0.5 shrink-0 text-danger" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[11.5px] break-words text-fg">{warningText(w.kind)}</p>
                    <p className="text-[10.5px] text-muted">{formatWhen(w.at)}</p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void dismissHistoryWarning(w.id)}
                    className="h-6 shrink-0 rounded-md px-2 text-[11px] font-medium text-fg hover:bg-field disabled:opacity-50"
                  >
                    Entendido
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          <section aria-labelledby="history-save-title" className="flex flex-col gap-2">
            <h3 id="history-save-title" className="text-[11px] font-semibold uppercase tracking-wide text-muted">Guardar versión</h3>
            <form
              className="flex min-w-0 gap-1.5"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                if (!busy && !blocker) void saveVersion();
              }}
            >
              <input
                ref={field}
                aria-label="Nombre de la versión nueva"
                aria-describedby="history-dialog-status"
                placeholder="Ej.: Antes de la revisión"
                maxLength={VERSION_NAME_MAX + 20}
                readOnly={state.pending !== null}
                value={state.draft}
                onChange={(e) => setVersionDraft(e.target.value)}
                className="h-8 min-w-0 flex-1 rounded-md border border-line bg-field px-2.5 text-[12px] text-fg outline-none placeholder:text-muted focus:border-accent"
              />
              <button
                type="submit"
                aria-disabled={busy || blocker !== null || undefined}
                data-tip={blocker ?? undefined}
                className={`flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-accent px-3 text-[12px] font-medium text-white hover:bg-accent-hi ${busy || blocker ? "cursor-not-allowed opacity-50" : ""}`}
              >
                {state.pending === "create" && <Loader2 size={13} aria-hidden className="animate-spin motion-reduce:animate-none" />}
                {state.pending === "create" ? "Guardando…" : "Guardar"}
              </button>
            </form>
            <p id="history-dialog-status" role="status" aria-live="polite" className="min-h-[16px] text-[11.5px] break-words text-danger">
              {state.error ?? ""}
            </p>
          </section>

          <section aria-labelledby="history-versions-title" className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between gap-2">
              <h3 id="history-versions-title" className="text-[11px] font-semibold uppercase tracking-wide text-muted">Versiones</h3>
              {view && <span className="text-[11px] text-muted">{quotaText(view)}</span>}
            </div>
            {!view ? (
              <p className="flex items-center gap-2 text-[12px] text-muted">
                {state.loading && <Loader2 size={12} aria-hidden className="animate-spin motion-reduce:animate-none" />}
                {state.loading ? "Cargando…" : "No se pudo leer el historial."}
              </p>
            ) : view.versions.length === 0 ? (
              <p className="text-[12px] text-muted">Aún no hay versiones. Guarda una para poder volver a este punto.</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {view.versions.map((v) => (
                  <VersionRow key={v.id} version={v} state={state} disabled={busy} />
                ))}
              </ul>
            )}
            <p className="text-[11px] break-words text-muted">
              Al restaurar se guarda antes el estado actual como versión automática (se conservan las {view?.limits.auto ?? 10} más recientes). Las versiones con nombre nunca se borran solas.
            </p>
          </section>

          {!!view?.versions.length && <button type="button" aria-expanded={comparing} onClick={() => setComparing(v => !v)} className="h-8 rounded-md border border-line bg-field px-3 text-[12px] text-fg hover:bg-panel-hi">{comparing ? "Cerrar comparación" : "Comparar versiones"}</button>}
          {comparing && view && <Suspense fallback={<p role="status" className="text-[12px] text-muted">Cargando comparación…</p>}><VersionCompare key={docId} versions={view.versions} /></Suspense>}

          {view && (view.undo.length > 0 || view.redo.length > 0) && (
            <section aria-labelledby="history-steps-title" className="flex flex-col gap-2">
              <h3 id="history-steps-title" className="text-[11px] font-semibold uppercase tracking-wide text-muted">Pasos guardados</h3>
              <StepList label="Para deshacer" steps={view.undo} />
              <StepList label="Para rehacer" steps={view.redo} />
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function StepList({ label, steps }: { label: string; steps: readonly HistoryStep[] }) {
  if (!steps.length) return null;
  const rest = steps.length - VISIBLE_STEPS;
  return (
    <div className="flex flex-col gap-1">
      <p className="text-[11px] text-muted-hi">
        {label} · {steps.length}
      </p>
      <ol className="flex flex-col" aria-label={`${label}: ${steps.length} pasos`}>
        {steps.slice(0, VISIBLE_STEPS).map((s, i) => (
          <li key={i} className="flex min-w-0 items-baseline justify-between gap-2 py-0.5 text-[11.5px]">
            <span className="truncate text-fg" data-tip={s.summary}>{s.summary}</span>
            <span className="shrink-0 text-[10.5px] text-muted">
              {s.agent} · {formatWhen(s.at)}
            </span>
          </li>
        ))}
      </ol>
      {rest > 0 && <p className="text-[11px] text-muted">y {rest} más</p>}
    </div>
  );
}
