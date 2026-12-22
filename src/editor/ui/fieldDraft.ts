export type DraftCommit = (value: string) => boolean | void;

/** Un rechazo explícito devuelve el valor guardado; una confirmación mantiene el borrador. */
export function draftAfterBlur(draft: string, value: string, onCommit: DraftCommit): string {
  if (draft === value) return draft;
  return onCommit(draft) === false ? value : draft;
}

/** Borrador y valor guardado con el que se sincronizó por última vez (`base`): si difieren, la persona ha escrito. */
export interface DraftSync {
  draft: string;
  base: string;
}

/**
 * Qué muestra el campo cuando cambia el valor guardado. Con el foco y texto propio sin confirmar, un cambio externo
 * (un agente, deshacer) no pisa lo que se está escribiendo: al salir decide `draftAfterBlur`. En otro caso el campo
 * refleja el valor guardado.
 */
export function nextDraft({ draft, base, value, focused }: DraftSync & { value: string; focused: boolean }): DraftSync {
  if (focused && draft !== base && draft !== value) return { draft, base };
  return { draft: value, base: value };
}
