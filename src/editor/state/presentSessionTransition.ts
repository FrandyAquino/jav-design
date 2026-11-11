import { LEGACY_TRANSITION, type SlideTransition } from "../../core/model/slideTransition.ts";
import type { JavNode } from "../../core/model/types.ts";
import type { SessionDeps } from "./presentSessionTypes.ts";

export interface SlideTransitionState {
  from: JavNode;
  to: JavNode;
  config: SlideTransition;
  /** Sin propiedad se conserva solo el fundido de entrada histórico. */
  legacy: boolean;
  progress: number;
}

/** Un reloj compartido por todos los escenarios; nunca escribe en el documento. */
export function createSlideTransition(deps: SessionDeps, set: (transition: SlideTransitionState | null) => void) {
  let frame: unknown = null;
  let generation = 0;
  function cancel() {
    generation++;
    if (frame !== null) deps.cancelFrame(frame);
    frame = null;
    set(null);
  }
  function start(from: JavNode, to: JavNode) {
    cancel();
    const config = to.slideTransition ?? LEGACY_TRANSITION;
    if (config.kind === "none" || deps.reducedMotion()) return;
    const token = generation, start = deps.now();
    const base = { from, to, config, legacy: !to.slideTransition };
    set({ ...base, progress: 0 });
    const step = () => {
      if (token !== generation) return;
      frame = null;
      const progress = Math.min(1, Math.max(0, (deps.now() - start) / config.durationMs));
      if (progress >= 1 || deps.reducedMotion()) { set(null); return; }
      set({ ...base, progress });
      frame = deps.requestFrame(step);
    };
    frame = deps.requestFrame(step);
  }
  return { start, cancel };
}
