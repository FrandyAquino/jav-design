/**
 * Tiempo del indicador «trabajando · …» (`LiveLine` en `Messages.tsx`). Puro. Bajo una hora conserva segundos
 * («9s», «4m 9s»); a partir de una hora deja de contar segundos («2 h 5 min») y a partir de un día, minutos
 * («3 d 2 h»), para que una fecha muy vieja no pinte «13586392m 9s».
 */
export function formatElapsed(totalSecs: number): string {
  const secs = Number.isFinite(totalSecs) ? Math.max(0, Math.floor(totalSecs)) : 0;
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m ${secs % 60}s`;
  const mins = Math.floor(secs / 60);
  if (mins < 24 * 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  const hours = Math.floor(mins / 60);
  const d = Math.floor(hours / 24);
  const h = hours % 24;
  return h ? `${d} d ${h} h` : `${d} d`;
}
