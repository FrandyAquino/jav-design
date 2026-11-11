/** Temporizador de la presentación (spec 036 · D8), puro: el reloj lo pasa quien llama y no usa `setInterval`. */

/** `startedAt` null = en pausa; `elapsed` es lo acumulado hasta la última pausa. */
export interface TimerState {
  startedAt: number | null;
  elapsed: number;
}

export function startTimer(now: number): TimerState {
  return { startedAt: now, elapsed: 0 };
}

export function toggleTimer(t: TimerState, now: number): TimerState {
  if (t.startedAt === null) return { startedAt: now, elapsed: t.elapsed };
  return { startedAt: null, elapsed: timerElapsed(t, now) };
}

/** Milisegundos transcurridos; un reloj que retrocede nunca da negativos. */
export function timerElapsed(t: TimerState, now: number): number {
  const live = t.startedAt === null ? 0 : Math.max(0, now - t.startedAt);
  return t.elapsed + live;
}

/** Espera hasta que el contador cambie de segundo (1000 si está en pausa: nada cambiará, pero el plazo es finito). */
export function msToNextSecond(t: TimerState, now: number): number {
  if (t.startedAt === null) return 1000;
  const rest = 1000 - (timerElapsed(t, now) % 1000);
  return rest;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** «0:00», «12:34», «1:02:03». */
export function formatElapsed(ms: number): string {
  const total = Math.floor(Math.max(0, Number.isFinite(ms) ? ms : 0) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** Hora local «10:42». */
export function formatClock(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
