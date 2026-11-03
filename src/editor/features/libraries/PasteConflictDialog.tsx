import { X } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore, type KeyboardEvent } from "react";
import {
  cancelPasteConflict,
  choosePasteConflictMode,
  CONFLICT_OPTIONS,
  conflictDescription,
  conflictValue,
  confirmPasteConflict,
  COPIED_LABEL,
  getPasteConflict,
  HERE_LABEL,
  PASTE_CONFLICT_CANCEL,
  PASTE_CONFLICT_CONFIRM,
  PASTE_CONFLICT_GROUP_LABEL,
  PASTE_CONFLICT_TITLE,
  renameNote,
  stepMode,
  subscribePasteConflict,
  visibleConflicts,
} from "../../state/pasteConflicts.ts";
import type { Variable } from "../../../core/model/types.ts";

/** Enfocables del diálogo en orden de Tab (el grupo de opciones tiene una sola parada). */
function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLButtonElement>("button")).filter((el) => el.tabIndex >= 0 && !el.disabled && el.offsetParent !== null);
}

function Value({ label, v }: { label: string; v: Variable | undefined }) {
  if (!v) return <span className="min-w-0" />;
  const { swatch, text } = conflictValue(v);
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="shrink-0 text-[11px] text-muted">{label}</span>
      {swatch && (
        <span aria-hidden className="relative size-4 shrink-0 overflow-hidden rounded-sm bg-checker">
          <span className="absolute inset-0" style={{ background: swatch }} />
        </span>
      )}
      <span className="min-w-0 truncate font-mono text-[11.5px] text-fg" data-tip={text}>
        {text}
      </span>
    </span>
  );
}

/**
 * Spec 032 · Experiencia 6: «Variables con el mismo nombre». Montado una vez en `App.tsx`; lo abre
 * `askPasteConflict` (pegar entre documentos y «Usar» una librería). Forma de `WebImportDialog`.
 */
export function PasteConflictDialog() {
  const s = useSyncExternalStore(subscribePasteConflict, getPasteConflict);
  const dialog = useRef<HTMLDivElement>(null);
  const group = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  // Al abrir: foco en la opción marcada (la primera). Al cerrar: vuelve a quien estaba.
  useEffect(() => {
    if (!s.open) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    group.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    return () => {
      if (opener.current?.isConnected) opener.current.focus();
      opener.current = null;
    };
  }, [s.open, s.seq]);

  // Esc = Cancelar, en captura para que el canvas no la vea.
  useEffect(() => {
    if (!s.open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      cancelPasteConflict();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [s.open]);

  if (!s.open) return null;
  const { rows, more } = visibleConflicts(s.conflicts);
  const note = renameNote(s.conflicts);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Tab" && dialog.current) {
      const list = focusables(dialog.current);
      if (!list.length) return;
      const i = list.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (i <= 0 ? list.length - 1 : i - 1) : i < 0 || i === list.length - 1 ? 0 : i + 1;
      e.preventDefault();
      list[next]!.focus();
      return;
    }
    // Enter pega desde cualquier sitio salvo un botón que no sea una opción (Cancelar, Cerrar: hacen lo suyo).
    if (e.key === "Enter") {
      const t = e.target as HTMLElement;
      if (t.tagName === "BUTTON" && t.getAttribute("role") !== "radio") return;
      e.preventDefault();
      confirmPasteConflict();
    }
  };

  const onGroupKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    const next = stepMode(s.mode, step);
    choosePasteConflictMode(next);
    const i = CONFLICT_OPTIONS.findIndex((o) => o.value === next);
    (group.current?.children[i] as HTMLElement | undefined)?.focus();
  };

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) cancelPasteConflict();
      }}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="paste-conflict-title"
        aria-describedby="paste-conflict-desc"
        onKeyDown={onKeyDown}
        className="flex max-h-[calc(100dvh-32px)] w-[min(440px,100%)] min-w-0 flex-col overflow-y-auto rounded-xl border border-line bg-panel shadow-2xl shadow-black/50 animate-pop-in motion-reduce:animate-none"
      >
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
          <h2 id="paste-conflict-title" className="truncate text-[13px] font-semibold text-fg">
            {PASTE_CONFLICT_TITLE}
          </h2>
          <button
            type="button"
            aria-label="Cerrar"
            aria-keyshortcuts="Escape"
            onClick={cancelPasteConflict}
            className="grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"
          >
            <X size={14} aria-hidden />
          </button>
        </header>
        <div className="flex min-w-0 flex-col gap-3 p-4">
          <p id="paste-conflict-desc" className="text-[12px] break-words text-muted-hi">
            {conflictDescription(s.conflicts.length, s.source)}
          </p>
          <ul aria-label="Variables" className="flex min-w-0 flex-col gap-1">
            {rows.map((c) => (
              <li key={c.name} className="flex min-w-0 flex-col gap-0.5 rounded-md bg-field px-2.5 py-1.5">
                <span className="min-w-0 truncate font-mono text-[11.5px] text-fg" data-tip={`$${c.name}`}>
                  ${c.name}
                </span>
                <span className="grid min-w-0 grid-cols-2 gap-2">
                  <Value label={HERE_LABEL} v={c.here} />
                  <Value label={COPIED_LABEL} v={c.copied} />
                </span>
              </li>
            ))}
            {more && <li className="px-1 text-[11px] text-muted">{more}</li>}
          </ul>
          <div className="flex flex-col gap-1">
            <span id="paste-conflict-mode" className="text-[11px] text-muted">
              {PASTE_CONFLICT_GROUP_LABEL}
            </span>
            <div ref={group} role="radiogroup" aria-labelledby="paste-conflict-mode" aria-orientation="vertical" onKeyDown={onGroupKey} className="flex flex-col gap-0.5 rounded-md bg-field p-0.5">
              {CONFLICT_OPTIONS.map((o) => {
                const checked = s.mode === o.value;
                return (
                  <button
                    key={o.value}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    tabIndex={checked ? 0 : -1}
                    onClick={() => choosePasteConflictMode(o.value)}
                    className={`flex min-h-7 min-w-0 flex-col items-start justify-center rounded-[5px] px-2.5 py-1 text-left text-[12px] transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:transition-none ${
                      checked ? "bg-panel-hi text-fg shadow-sm" : "text-muted hover:text-fg"
                    }`}
                  >
                    <span className="min-w-0 truncate">{o.label}</span>
                    {o.value === "rename" && note && (
                      <span className="min-w-0 max-w-full truncate text-[11px] text-muted" data-tip={note}>
                        {note}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        <footer className="flex items-center justify-end gap-2 border-t border-line p-3">
          <button
            type="button"
            onClick={cancelPasteConflict}
            className="h-8 shrink-0 rounded-md bg-field px-3 text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none"
          >
            {PASTE_CONFLICT_CANCEL}
          </button>
          <button
            type="button"
            data-tip-key="↵"
            onClick={confirmPasteConflict}
            className="h-8 shrink-0 rounded-md bg-accent px-3 text-[12px] font-medium text-white transition-[background-color,transform] duration-100 hover:bg-accent-hi active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
          >
            {PASTE_CONFLICT_CONFIRM}
          </button>
        </footer>
      </div>
    </div>
  );
}
