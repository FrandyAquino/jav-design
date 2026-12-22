import type { NumValue } from "../../core/model/types.ts";

export type DraftCommit = (value: string) => boolean | void;

/** Un rechazo explícito devuelve el valor guardado; una confirmación mantiene el borrador. */
export function draftAfterBlur(draft: string, value: string, onCommit: DraftCommit): string {
  if (draft === value) return draft;
  return onCommit(draft) === false ? value : draft;
}

/**
 * Número completo escrito en un campo, con punto o coma decimal («1.5», «1,5», «-3», «.5»); si no lo es («12abc»,
 * «1e», «-», vacío), `null`. No usa `parseFloat`, que lee el principio y descarta el resto sin avisar.
 */
export function parseDecimal(raw: string): number | null {
  const t = raw.trim();
  if (!/^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(t)) return null;
  const n = Number(t.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/**
 * Confirma un campo numérico que también admite `$variable`. Devuelve `false` (el borrador vuelve al valor
 * guardado) si el texto no es un número completo o si es el mismo número escrito de otra forma («7,0»).
 */
export function commitNumber(raw: string, value: NumValue | undefined, onCommit: (v: NumValue) => void): boolean {
  const t = raw.trim();
  const next = t.startsWith("$") ? t : parseDecimal(t);
  if (next === null || next === value) return false;
  onCommit(next);
  return true;
}
