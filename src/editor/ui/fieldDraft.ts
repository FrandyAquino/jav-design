export type DraftCommit = (value: string) => boolean | void;

/** Un rechazo explícito devuelve el valor guardado; una confirmación mantiene el borrador. */
export function draftAfterBlur(draft: string, value: string, onCommit: DraftCommit): string {
  if (draft === value) return draft;
  return onCommit(draft) === false ? value : draft;
}
