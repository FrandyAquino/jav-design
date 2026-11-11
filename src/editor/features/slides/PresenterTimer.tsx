import { Pause, Play, RotateCcw } from "lucide-react";
import { formatClock, formatElapsed, timerElapsed } from "../../lib/presentTimer.ts";
import { resetPresentTimer, runPresenterCommand, usePresentSession } from "../../state/presentationSession.ts";
import { timerLabel } from "./presenterViewModel.ts";

const ICON_BUTTON =
  "grid size-8 shrink-0 place-items-center rounded-lg text-muted-hi transition-colors duration-150 hover:bg-panel-hi hover:text-fg active:bg-panel-hi motion-reduce:transition-none";

/**
 * Temporizador de la barra del presentador (spec 036 · D8): transcurrido, pausa/reanudar (P), reiniciar y hora.
 * El segundo lo marca `session.now`, que la sesión adelanta con un `setTimeout` al siguiente segundo: aquí no hay
 * temporizadores propios. `role="timer"` no anuncia cada segundo (su `aria-live` implícito es `off`).
 */
export function PresenterTimer() {
  const timer = usePresentSession((s) => s.timer);
  const now = usePresentSession((s) => s.now);
  const paused = timer.startedAt === null;
  const elapsed = formatElapsed(timerElapsed(timer, now));
  const clock = formatClock(new Date(now));

  return (
    <div className="flex shrink-0 items-center gap-1">
      <div role="timer" aria-label={timerLabel(elapsed, paused)} className="mr-1 flex items-baseline gap-1.5">
        <span className={`font-mono text-[20px] leading-none tabular-nums ${paused ? "text-muted" : "text-fg"}`}>{elapsed}</span>
        {paused && <span className="text-[11px] text-muted">En pausa</span>}
      </div>
      <button
        type="button"
        aria-label={paused ? "Reanudar temporizador" : "Pausar temporizador"}
        aria-keyshortcuts="P"
        onClick={() => runPresenterCommand({ kind: "toggleTimer" })}
        className={ICON_BUTTON}
      >
        {paused ? <Play size={15} aria-hidden /> : <Pause size={15} aria-hidden />}
      </button>
      <button type="button" aria-label="Reiniciar temporizador" onClick={resetPresentTimer} className={ICON_BUTTON}>
        <RotateCcw size={15} aria-hidden />
      </button>
      <span aria-label={`Hora: ${clock}`} role="img" className="ml-2 hidden text-[12px] text-muted tabular-nums @[520px]:inline">
        {clock}
      </span>
    </div>
  );
}
