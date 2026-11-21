import { RotateCcw, X } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { parseNudgeInput, PREFERENCE_DEFAULTS } from "../../lib/editorPreferences.ts";
import {
  closeGeneralSettings,
  getPreferences,
  isGeneralSettingsOpen,
  resetPreferences,
  setPreferences,
  subscribeGeneralSettings,
  subscribePreferences,
  systemReducesMotion,
} from "../../state/editorPreferences.ts";
import { Segmented, Switch, useDraft } from "../../ui/fields.tsx";
import {
  formatNudge,
  GENERAL_SETTINGS_TITLE,
  INVERT_ZOOM_LABEL,
  INVERT_ZOOM_NOTE,
  MOTION_OPTIONS,
  motionStatus,
  NUDGE_LABEL,
  NUDGE_NOTE,
  NUDGE_SHIFT_LABEL,
  RESET_LABEL,
  RESET_TIP,
  saveStatus,
  THEME_NOTE,
  THEME_OPTIONS,
} from "./generalSettingsModel.ts";

const RegistrySettings = lazy(() => import('../registries/RegistrySettings.tsx'));

const NOTE = "text-[11px] leading-snug text-muted";

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>("button, input, select, textarea")).filter((el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && el.offsetParent !== null);
}

function subscribeSystemMotion(fn: () => void): () => void {
  const q = window.matchMedia("(prefers-reduced-motion: reduce)");
  q.addEventListener("change", fn);
  return () => q.removeEventListener("change", fn);
}

/** `prefers-reduced-motion` del sistema, en vivo (la nota de movimiento cambia si lo cambias en el SO). */
const useSystemReducesMotion = (): boolean => useSyncExternalStore(subscribeSystemMotion, systemReducesMotion);

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5 border-t border-line px-4 py-3.5 first:border-t-0">
      <h3 className="text-[12px] font-semibold text-fg">{title}</h3>
      {children}
    </section>
  );
}

function NudgeInput({ id, label, value, onCommit }: { id: string; label: string; value: number; onCommit: (n: number) => void }) {
  const draft = useDraft(formatNudge(value), (raw) => {
    const n = parseNudgeInput(raw);
    if (n === null) return false;
    onCommit(n);
  });
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-[11px] text-muted">
        {label}
      </label>
      <div className="flex h-7 items-center rounded-md border border-transparent bg-field pr-2 transition-colors duration-150 focus-within:border-accent hover:border-line motion-reduce:transition-none">
        <input
          id={id}
          name={id}
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          aria-describedby="general-settings-nudge-note"
          className="h-full w-full min-w-0 bg-transparent px-2 text-[12px] text-fg tabular-nums outline-none"
          {...draft}
        />
        <span aria-hidden className="text-[11px] text-muted">
          px
        </span>
      </div>
    </div>
  );
}

function Body() {
  const [registriesOpen, setRegistriesOpen] = useState(false);
  const { prefs, saved } = useSyncExternalStore(subscribePreferences, getPreferences);
  const systemReduces = useSystemReducesMotion();
  const status = saveStatus(saved);
  const isDefault = (Object.keys(PREFERENCE_DEFAULTS) as (keyof typeof PREFERENCE_DEFAULTS)[]).every((k) => prefs[k] === PREFERENCE_DEFAULTS[k]);

  return (
    <>
      <div className="min-h-0 overflow-y-auto">
        <Group title="Apariencia">
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] text-muted">Tema del editor</span>
            <div data-jav-setting="theme">
              <Segmented label="Tema del editor" value={prefs.theme} options={THEME_OPTIONS} onChange={(theme) => setPreferences({ theme })} />
            </div>
            <p id="general-settings-theme-note" className={NOTE}>
              {THEME_NOTE}
            </p>
          </div>
        </Group>
        <Group title="Movimiento">
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] text-muted">Reducir animaciones</span>
            <div data-jav-setting="motion">
              <Segmented label="Reducir animaciones" value={prefs.motion} options={MOTION_OPTIONS} onChange={(motion) => setPreferences({ motion })} />
            </div>
            <p className={NOTE} aria-live="polite">
              {motionStatus(prefs.motion, systemReduces)}
            </p>
          </div>
        </Group>
        <Group title="Registries de shadcn">
          <button type="button" className="rounded-md bg-field px-3 py-2 text-left text-xs text-fg hover:bg-panel-hi" aria-expanded={registriesOpen} onClick={() => setRegistriesOpen(value => !value)}>Orígenes y tokens privados…</button>
          {registriesOpen && <Suspense fallback={<p className={NOTE}>Cargando orígenes…</p>}><RegistrySettings /></Suspense>}
        </Group>
        <Group title="Lienzo">
          <div className="flex flex-col gap-1" data-jav-setting="invertZoom">
            <Switch label={INVERT_ZOOM_LABEL} checked={prefs.invertZoom} onChange={(invertZoom) => setPreferences({ invertZoom })} />
            <p className={NOTE}>{INVERT_ZOOM_NOTE}</p>
          </div>
          <div className="flex flex-col gap-1.5" data-jav-setting="nudge">
            <div className="grid grid-cols-2 gap-2">
              <NudgeInput id="general-settings-nudge" label={NUDGE_LABEL} value={prefs.nudge} onCommit={(nudge) => setPreferences({ nudge })} />
              <NudgeInput id="general-settings-nudge-shift" label={NUDGE_SHIFT_LABEL} value={prefs.nudgeShift} onCommit={(nudgeShift) => setPreferences({ nudgeShift })} />
            </div>
            <p id="general-settings-nudge-note" className={NOTE}>
              {NUDGE_NOTE}
            </p>
          </div>
        </Group>
      </div>
      <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-line px-4 py-3">
        <p role="status" data-jav-settings-status={status.warn ? "unsaved" : "saved"} className={`min-w-0 text-[11px] leading-snug ${status.warn ? "text-danger" : "text-muted"}`}>
          {status.text}
        </p>
        <button
          type="button"
          data-tip={isDefault ? "Ya están los valores predeterminados" : RESET_TIP}
          aria-disabled={isDefault ? "true" : undefined}
          onClick={() => !isDefault && resetPreferences()}
          className={`flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-field px-3 text-[12px] text-fg ${isDefault ? "cursor-not-allowed opacity-50" : "transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none"}`}
        >
          <RotateCcw size={13} aria-hidden className="text-muted-hi" />
          {RESET_LABEL}
        </button>
      </footer>
    </>
  );
}

/**
 * Ajustes generales (preferencias locales del editor). Modal: Tab atrapado, Esc en captura (cierra sin llegar al
 * canvas), clic fuera cierra y el foco vuelve a quien abrió. Se monta una vez en App.
 */
export function GeneralSettingsDialog() {
  const open = useSyncExternalStore(subscribeGeneralSettings, isGeneralSettingsOpen);
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      closeGeneralSettings();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4 animate-fade-in motion-reduce:animate-none"
      onPointerDown={(e) => e.target === e.currentTarget && closeGeneralSettings()}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="general-settings-title"
        data-jav-general-settings=""
        className="flex max-h-[calc(100dvh-32px)] w-[min(420px,100%)] flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-2xl shadow-black/50 animate-pop-in motion-reduce:animate-none"
        onKeyDown={(e) => {
          if (e.key !== "Tab" || !dialog.current) return;
          const list = focusables(dialog.current);
          if (!list.length) return;
          const i = list.indexOf(document.activeElement as HTMLElement);
          const next = e.shiftKey ? (i <= 0 ? list.length - 1 : i - 1) : i < 0 || i === list.length - 1 ? 0 : i + 1;
          e.preventDefault();
          list[next]!.focus();
        }}
      >
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
          <h2 id="general-settings-title" className="text-[13px] font-semibold text-fg">
            {GENERAL_SETTINGS_TITLE}
          </h2>
          <button
            ref={close}
            type="button"
            aria-label="Cerrar"
            aria-keyshortcuts="Escape"
            onClick={closeGeneralSettings}
            className="grid size-7 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"
          >
            <X size={14} aria-hidden />
          </button>
        </header>
        <Body />
      </div>
    </div>
  );
}
