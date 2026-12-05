import { ArrowLeft, ArrowRight, Loader2, RotateCw, type LucideIcon } from "lucide-react";
import inputStyles from "../../ui/arc/input/input.module.css";
import { navigateCapture, setCaptureAddress, type CaptureState } from "../../state/capture.ts";
import { ADDRESS_LABEL, ADDRESS_PLACEHOLDER, BACK_LABEL, FORWARD_LABEL, navBlocker, navTip, RELOAD_LABEL, urlLabel } from "./captureBarModel.ts";

/** Id del texto del problema de la dirección (lo pinta la barra bajo la fila; el campo lo enlaza). */
export const ADDRESS_PROBLEM_ID = "jav-capture-address-problem";

type NavState = Pick<CaptureState, "url" | "address" | "addressProblem" | "navigating" | "canBack" | "canForward" | "phase" | "seconds">;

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
      className="flex size-[var(--control-height-md)] shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-control)] text-fg transition-colors duration-150 hover:bg-panel-hi aria-disabled:cursor-not-allowed aria-disabled:text-muted aria-disabled:hover:bg-transparent motion-reduce:transition-none"
    >
      {/* El spinner es estado (cargando): se mantiene con movimiento reducido. */}
      {spin ? <Loader2 size={14} aria-hidden className="animate-spin" /> : <Icon size={14} aria-hidden />}
    </button>
  );
}

/**
 * Navegación de la vista integrada (spec 066 · F4-T7): Atrás, Adelante, Recargar y el campo «Dirección». Enter en el
 * campo navega y Esc descarta el borrador: los maneja la barra (`barKeyAction`), que es quien sube de nivel con Esc.
 * Durante la cuenta atrás el campo cede su sitio a la página y al contador (que nunca se corta).
 */
export function CaptureNav({ s, counter, grow }: { s: NavState; counter: string | null; grow: boolean }) {
  const value = s.address ?? s.url ?? "";
  const page = s.url ? urlLabel(s.url) : null;
  return (
    <div className={`flex min-w-0 items-center gap-0.5 ${grow ? "flex-1" : "flex-[1_1_360px]"}`}>
      <NavButton icon={ArrowLeft} label={BACK_LABEL} blocker={navBlocker("back", s)} onClick={() => navigateCapture("back")} />
      <NavButton icon={ArrowRight} label={FORWARD_LABEL} blocker={navBlocker("forward", s)} onClick={() => navigateCapture("forward")} />
      <NavButton icon={RotateCw} label={RELOAD_LABEL} blocker={navBlocker("reload", s)} onClick={() => navigateCapture("reload")} spin={s.navigating} />
      {counter ? (
        <span className="ml-1 flex min-w-24 flex-1 items-center gap-1.5 text-[12px] tabular-nums" data-tip={page ? `${page.tip} · ${counter}` : counter}>
          {page && <span className="min-w-0 truncate text-muted">{page.text}</span>}
          {page && <span aria-hidden className="shrink-0 text-muted">·</span>}
          <span data-capture-counter="" className="shrink-0 whitespace-nowrap text-fg">{counter}</span>
        </span>
      ) : (
        <input
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          data-capture-address=""
          aria-label={ADDRESS_LABEL}
          aria-invalid={s.addressProblem ? true : undefined}
          aria-describedby={s.addressProblem ? ADDRESS_PROBLEM_ID : undefined}
          placeholder={ADDRESS_PLACEHOLDER}
          value={value}
          // Ocupado: el campo se lee pero no navega (el estado también lo ignora).
          readOnly={s.phase !== "idle"}
          onChange={(e) => setCaptureAddress(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          className={`${inputStyles.input} jav-field ml-1 h-[var(--control-height-md)] min-w-24 flex-1 truncate px-2! text-[12px]! motion-reduce:transition-none`}
        />
      )}
    </div>
  );
}
