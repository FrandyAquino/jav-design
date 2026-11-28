import { useSyncExternalStore } from "react";
import { prefersReducedMotion, subscribePreferences } from "../state/editorPreferences.ts";

const listeners = new Set<() => void>();
let stop: (() => void) | undefined;

/** Una sola escucha del sistema y de preferencias para todas las piezas Arc. */
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!stop) {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const notify = () => { for (const fn of listeners) fn(); };
    const off = subscribePreferences(notify);
    query.addEventListener("change", notify);
    stop = () => { off(); query.removeEventListener("change", notify); stop = undefined; };
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) stop?.();
  };
}

/** Respeta tanto el sistema como la preferencia explícita de Jav; no afecta timelines del documento. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, prefersReducedMotion, () => true);
}
