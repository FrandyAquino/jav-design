/**
 * Un gesto que confirma muchas veces (mantener ↑ en un campo, arrastrar su etiqueta, empujar con flechas) es un solo
 * Deshacer: los lotes llevan el mismo id y el servidor los junta si van seguidos (`DocStore.apply`).
 */
let current: string | null = null;
let serial = 0;
const session = Math.random().toString(36).slice(2, 10);

export const newUndoGesture = (): string => `${session}-${++serial}`;
export const currentUndoGesture = (): string | null => current;

/** Los lotes que envíe `run` pertenecen al gesto `id`. */
export function inUndoGesture<T>(id: string | null, run: () => T): T {
  const outer = current;
  current = id;
  try {
    return run();
  } finally {
    current = outer;
  }
}

const REPEAT_MS = 800;
let repeated = { key: "", id: "", at: 0 };
/** Id común para repeticiones seguidas de lo mismo (`key`); una pausa empieza otro. */
export function repeatedGesture(key: string, now = performance.now()): string {
  if (repeated.key !== key || now - repeated.at > REPEAT_MS) repeated = { key, id: newUndoGesture(), at: now };
  repeated.at = now;
  return repeated.id;
}
