import { useId, type KeyboardEvent } from "react";
import { ArrowLeft, ArrowRight, Globe, Loader2, RotateCw, Square, Search, X, type LucideIcon } from "lucide-react";
import inputStyles from "../../ui/arc/input/input.module.css";
import type { CaptureHistoryEntry } from "../../../core/web/captureSearch.ts";
import {
  captureSuggestions,
  captureReloadBlocked,
  deleteCaptureHistory,
  loadCaptureHistory,
  navigateCapture,
  nextSuggestion,
  openCaptureHistoryEntry,
  setCaptureAddress,
  setCaptureSuggest,
  type CaptureState,
} from "../../state/capture.ts";
import {
  ADDRESS_LABEL,
  BACK_LABEL,
  FORWARD_LABEL,
  HISTORY_REMOVE_LABEL,
  historyEntryText,
  navBlocker,
  navTip,
  isWaitingForLoad,
  RELOAD_LABEL,
  SEARCH_PLACEHOLDER,
  SUGGESTIONS_LABEL,
  urlLabel,
} from "./captureBarModel.ts";
import { HistoryMenu } from "./CaptureHistory.tsx";

/** Id del texto del problema de la dirección (lo pinta la barra bajo la fila; el campo lo enlaza). */
export const ADDRESS_PROBLEM_ID = "jav-capture-address-problem";

type NavState = Pick<
  CaptureState,
  | "url"
  | "address"
  | "addressProblem"
  | "navigating"
  | "readiness"
  | "loadError"
  | "loading"
  | "canBack"
  | "canForward"
  | "phase"
  | "seconds"
  | "history"
  | "embedded"
  | "browser"
  | "suggestOpen"
  | "suggestActive"
  | "settings"
>;

function NavButton({ icon: Icon, label, blocker, onClick, spin }: { icon: LucideIcon; label: string; blocker: string | null; onClick: () => void; spin?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      data-tip={navTip(label, blocker)}
      // `aria-disabled` (no `disabled`): sigue enfocable y con el motivo en el tooltip; el clic no hace nada.
      aria-disabled={blocker ? true : undefined}
      onClick={() => {
        if (!blocker) onClick();
      }}
      className="flex size-[var(--control-height-md)] shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-control)] text-fg transition-colors @max-[300px]:size-7 duration-150 hover:bg-panel-hi aria-disabled:cursor-not-allowed aria-disabled:text-muted aria-disabled:hover:bg-transparent motion-reduce:transition-none"
    >
      {/* El spinner es estado (cargando): se mantiene con movimiento reducido. */}
      {spin ? <Loader2 size={14} aria-hidden className="animate-spin" /> : <Icon size={14} aria-hidden />}
    </button>
  );
}

/**
 * Navegación de la vista integrada (spec 066 · F4-T7 + navegador integrado): Atrás, Adelante, Recargar, el campo
 * «Dirección» (dirección o búsqueda, con sugerencias del historial) y «Historial». Enter en el campo navega o busca y
 * Esc cierra las sugerencias y luego descarta el borrador: los maneja la barra (`barKeyAction`), que es quien sube de
 * nivel con Esc. Durante la cuenta atrás el campo cede su sitio a la página y al contador (que nunca se corta).
 */
export function CaptureNav({ s, counter, grow }: { s: NavState; counter: string | null; grow: boolean }) {
  const value = s.address ?? s.url ?? "";
  const page = s.url ? urlLabel(s.url) : null;
  const stop = isWaitingForLoad(s);
  const policyBlocked = captureReloadBlocked(s.readiness);
  const retry = !policyBlocked && (!!s.loadError || ["failed", "empty", "stopped"].includes(s.readiness?.phase ?? ""));
  const listId = useId();
  const suggestions = s.suggestOpen ? captureSuggestions(s) : [];
  const expanded = suggestions.length > 0;
  const optionId = (i: number) => `${listId}-o${i}`;

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const all = captureSuggestions(s);
      if (!all.length) return;
      e.preventDefault();
      if (!s.suggestOpen) return setCaptureSuggest({ open: true, active: e.key === "ArrowDown" ? 0 : all.length - 1 });
      setCaptureSuggest({ active: nextSuggestion(s.suggestActive, all.length, e.key === "ArrowDown" ? 1 : -1) });
      return;
    }
    // Mayús+Supr quita la sugerencia activa del historial (como en los navegadores).
    if (e.key === "Delete" && e.shiftKey && expanded && s.suggestActive >= 0) {
      const entry = suggestions[s.suggestActive];
      if (!entry) return;
      e.preventDefault();
      void deleteCaptureHistory(entry.id).catch(() => {});
    }
  };

  return (
    <div className={`flex min-w-0 items-center gap-0.5 @max-[300px]:flex-wrap ${grow ? "flex-1" : "flex-[1_1_360px]"}`}>
      <NavButton icon={ArrowLeft} label={BACK_LABEL} blocker={navBlocker("back", s)} onClick={() => navigateCapture("back")} />
      <NavButton icon={ArrowRight} label={FORWARD_LABEL} blocker={navBlocker("forward", s)} onClick={() => navigateCapture("forward")} />
      <NavButton icon={stop ? Square : RotateCw} label={stop ? "Detener carga" : retry ? "Reintentar carga" : RELOAD_LABEL} blocker={!stop && policyBlocked ? "Introduce una dirección permitida" : stop || retry ? null : !s.url ? "Abre una página" : navBlocker("reload", s)} onClick={() => navigateCapture(stop ? "stop" : "reload")} />
      {counter ? (
        // Panel estrecho: la cuenta atrás baja a su propia línea (nunca se corta ni pisa los botones).
        <span className="ml-1 flex min-w-24 flex-1 items-center gap-1.5 text-[12px] tabular-nums @max-[300px]:order-last @max-[300px]:ml-0 @max-[300px]:basis-full @max-[300px]:px-1" data-tip={page ? `${page.tip} · ${counter}` : counter}>
          {page && <span className="min-w-0 truncate text-muted">{page.text}</span>}
          {page && <span aria-hidden className="shrink-0 text-muted">·</span>}
          <span data-capture-counter="" className="shrink-0 whitespace-nowrap text-fg">{counter}</span>
        </span>
      ) : (
        <div className="relative ml-1 flex min-w-24 flex-1 @max-[300px]:min-w-12">
          <input
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            data-capture-address=""
            role="combobox"
            aria-label={ADDRESS_LABEL}
            aria-expanded={expanded}
            aria-controls={expanded ? listId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={expanded && s.suggestActive >= 0 ? optionId(s.suggestActive) : undefined}
            aria-invalid={s.addressProblem ? true : undefined}
            aria-describedby={s.addressProblem ? ADDRESS_PROBLEM_ID : undefined}
            placeholder={SEARCH_PLACEHOLDER}
            value={value}
            onChange={(e) => setCaptureAddress(e.target.value)}
            onKeyDown={onKeyDown}
            onFocus={(e) => {
              e.currentTarget.select();
              // Al enfocar, las búsquedas y páginas recientes (el historial se pide al servidor cada vez).
              void loadCaptureHistory().catch(() => {});
              setCaptureSuggest({ open: true, active: -1 });
            }}
            onBlur={() => setCaptureSuggest({ open: false })}
            className={`${inputStyles.input} jav-field h-[var(--control-height-md)] min-w-24 flex-1 truncate px-2! text-[12px]! motion-reduce:transition-none @max-[300px]:min-w-12`}
          />
          {expanded && <Suggestions id={listId} entries={suggestions} active={s.suggestActive} optionId={optionId} />}
        </div>
      )}
      <HistoryMenu s={s} />
    </div>
  );
}

/**
 * Lista de sugerencias (`listbox`) bajo el campo. El foco se queda en el campo (`aria-activedescendant`); el ratón
 * no se lo quita (`onMouseDown` evita el `blur`). Cada opción abre la página o repite la búsqueda; la X la quita del
 * historial.
 */
function Suggestions({ id, entries, active, optionId }: { id: string; entries: CaptureHistoryEntry[]; active: number; optionId: (i: number) => string }) {
  return (
    <ul
      id={id}
      role="listbox"
      aria-label={SUGGESTIONS_LABEL}
      data-capture-suggestions=""
      data-jav-ignore=""
      data-jav-own-wheel=""
      onMouseDown={(e) => e.preventDefault()}
      className="absolute top-[calc(100%+4px)] left-0 z-10 max-h-[296px] w-max max-w-[min(440px,calc(100vw-32px))] min-w-full overflow-y-auto rounded-[var(--radius-panel)] border border-line bg-panel p-1 shadow-[var(--jav-elevation-toolbar)]"
    >
      {entries.map((entry, i) => {
        const { text, name } = historyEntryText(entry);
        const Icon = entry.kind === "visit" ? Globe : Search;
        return (
          <li
            key={entry.id}
            id={optionId(i)}
            role="option"
            aria-selected={i === active}
            aria-label={name}
            onClick={() => openCaptureHistoryEntry(entry)}
            onMouseMove={() => {
              if (i !== active) setCaptureSuggest({ active: i });
            }}
            className={`group flex h-8 cursor-pointer items-center gap-2 rounded-md pr-1 pl-2 text-[12px] text-fg ${i === active ? "bg-panel-hi" : ""}`}
          >
            <Icon size={13} aria-hidden className="shrink-0 text-muted" />
            <span className="min-w-0 flex-1 truncate">{text}</span>
            <button
              type="button"
              tabIndex={-1}
              aria-label={`${HISTORY_REMOVE_LABEL}: ${text}`}
              data-tip={HISTORY_REMOVE_LABEL}
              onClick={(e) => {
                e.stopPropagation();
                void deleteCaptureHistory(entry.id).catch(() => {});
              }}
              className={`flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-field hover:text-fg ${i === active ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}
            >
              <X size={12} aria-hidden />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
