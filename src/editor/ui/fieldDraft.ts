export type DraftCommit = (value: string) => boolean | void;

/** Un rechazo explícito devuelve el valor guardado; una confirmación mantiene el borrador. */
export function draftAfterBlur(draft: string, value: string, onCommit: DraftCommit): string {
  if (draft === value) return draft;
  return onCommit(draft) === false ? value : draft;
}

/**
 * Borrador, valor guardado con el que se sincronizó por última vez (`base`: si difieren, la persona ha escrito) y
 * último valor enviado con ↑/↓ que aún no ha vuelto del servidor (`pending`).
 */
export interface DraftSync {
  draft: string;
  base: string;
  pending: string | null;
}

/**
 * Qué muestra el campo cuando cambia el valor guardado. Con el foco y texto propio sin confirmar, un cambio externo
 * (un agente, deshacer) no pisa lo que se está escribiendo: al salir decide `draftAfterBlur`. Tras varios ↑/↓
 * seguidos, la confirmación de un paso intermedio no devuelve el campo atrás: se espera a la del último. En otro
 * caso el campo refleja el valor guardado.
 */
export function nextDraft({ draft, base, pending, value, focused }: DraftSync & { value: string; focused: boolean }): DraftSync {
  if (focused && pending !== null && value !== pending && draft === pending) return { draft, base, pending };
  if (focused && draft !== base && draft !== value) return { draft, base, pending };
  return { draft: value, base: value, pending: null };
}
