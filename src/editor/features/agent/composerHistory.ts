/**
 * Historial del compositor: ↑/↓ recorren los mensajes enviados (como un terminal o Cursor). Puro: el componente
 * lee los mensajes del hilo y guarda el estado en una ref.
 *
 * - ↑ con el campo vacío o el cursor al principio carga el anterior; ↓ con el cursor al final, el siguiente.
 * - Pasado el más reciente vuelve lo que la persona estaba escribiendo (`saved`), no un campo vacío.
 * - Escribir cualquier cosa sale del historial (`resetHistory`).
 */

export interface HistoryState {
  /** Posición desde el final: -1 = el borrador propio; 0 = el último enviado. */
  index: number;
  /** Borrador que había al empezar a recorrer. */
  saved: string;
}

export const HISTORY_IDLE: HistoryState = { index: -1, saved: "" };

/** Tope de entradas: suficientes para volver atrás, sin recorrer hilos enormes. */
export const HISTORY_MAX = 50;

/** Textos enviados, el más reciente al final, sin vacíos ni repeticiones seguidas. */
export function sentHistory(items: readonly { kind: string; text: string }[]): string[] {
  const out: string[] = [];
  for (const item of items) {
    if (item.kind !== "user") continue;
    const text = item.text.trim();
    if (!text || out.at(-1) === text) continue;
    out.push(text);
  }
  return out.slice(-HISTORY_MAX);
}

export interface CaretInfo {
  key: string;
  text: string;
  start: number;
  end: number;
  composing: boolean;
  modifiers: boolean;
  /** Ya se está recorriendo el historial. */
  browsing: boolean;
  /** El campo sigue mostrando la entrada cargada, sin tocar: ↑/↓ siguen recorriendo estén donde estén. */
  pristine?: boolean;
}

/** ¿Esta tecla recorre el historial? null = la tecla sigue su camino normal (mover el cursor). */
export function historyKey(c: CaretInfo): "prev" | "next" | null {
  if (c.composing || c.modifiers || c.start !== c.end) return null;
  if (c.browsing && c.pristine && (c.key === "ArrowUp" || c.key === "ArrowDown")) return c.key === "ArrowUp" ? "prev" : "next";
  if (c.key === "ArrowUp" && (c.text === "" || c.start === 0)) return "prev";
  if (c.key === "ArrowDown" && c.browsing && c.start === c.text.length) return "next";
  return null;
}

/** Paso del historial. null si no hay a dónde ir (se deja la tecla al navegador). */
export function historyStep(entries: readonly string[], state: HistoryState, dir: "prev" | "next", draft: string): { state: HistoryState; text: string } | null {
  if (dir === "prev") {
    const index = state.index + 1;
    if (index >= entries.length) return null;
    const saved = state.index < 0 ? draft : state.saved;
    return { state: { index, saved }, text: entries[entries.length - 1 - index]! };
  }
  if (state.index < 0) return null;
  const index = state.index - 1;
  if (index < 0) return { state: { index: -1, saved: "" }, text: state.saved };
  return { state: { index, saved: state.saved }, text: entries[entries.length - 1 - index]! };
}
