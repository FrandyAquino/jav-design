import type { NumValue } from "../../core/model/types.ts";

/** Campos numéricos del Inspector: lectura estricta del texto y paso con ↑/↓. Lógica pura, sin React. */

/**
 * Número completo o `null`. Acepta una coma decimal («1,5» → 1.5) porque la UI está en español y los teclados
 * decimales la ofrecen; «12abc», «1e», «-», «1.000,5» o el vacío no son números (antes `parseFloat` leía el prefijo).
 */
export function parseNumberDraft(raw: string): number | null {
  const t = raw.trim();
  if (!/^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(t)) return null;
  const n = Number(t.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/** Como `parseNumberDraft`, pero un `$variable` se conserva tal cual (lo valida el servidor). */
export function parseNumValueDraft(raw: string): NumValue | null {
  const t = raw.trim();
  return t.startsWith("$") ? t : parseNumberDraft(t);
}

export type StepKey = "ArrowUp" | "ArrowDown";

/**
 * ↑/↓ suman ±1; Mayús ±10; Alt ±0,1. Se redondea a 2 decimales para no arrastrar ruido de coma flotante
 * (0,1 + 0,2) y se respeta el mínimo (W/H nunca bajan de 0).
 */
export function stepNumber(value: number, key: StepKey, mods: { shift?: boolean; alt?: boolean }, min?: number, max?: number): number {
  const step = mods.shift ? 10 : mods.alt ? 0.1 : 1;
  const next = Math.round((value + (key === "ArrowUp" ? step : -step)) * 100) / 100;
  if (min !== undefined && next < min) return min;
  return max !== undefined && next > max ? max : next;
}

/**
 * Qué confirma un campo numérico al salir: `undefined` si se rechaza (el campo vuelve al guardado) o el valor a
 * enviar. El vacío solo quita la propiedad en campos `clearable` (gap: vacío = 0); en el resto se rechaza.
 */
export function numberCommit(draft: string, stored: string, clearable: boolean): NumValue | null | undefined {
  if (draft.trim() === "") return clearable ? null : undefined;
  const parsed = parseNumValueDraft(draft);
  return parsed === null || String(parsed) === stored ? undefined : parsed;
}

/**
 * Texto tras ↑/↓, o `null` si no se ajusta: una `$variable` o un campo vaciado por la persona se dejan como están.
 * Parte de lo escrito si es un número; si no, del guardado y, sin guardado, del valor efectivo (`fallback`, p. ej.
 * el 0 del gap sin fijar).
 */
export function stepDraft(
  draft: string,
  stored: string,
  fallback: string | undefined,
  key: StepKey,
  mods: { shift?: boolean; alt?: boolean },
  bounds: { min?: number; max?: number } = {},
): string | null {
  const t = draft.trim();
  // Solo un número escrito o un campo sin valor guardado (que arranca desde su valor efectivo, p. ej. el 0 del gap).
  // Lo escrito que no es un número (`$variable`, «12 24», vaciado) se deja como está.
  const from = t === "" ? (stored === "" ? parseNumberDraft(fallback ?? "") : null) : parseNumberDraft(t);
  return from === null ? null : String(stepNumber(from, key, mods, bounds.min, bounds.max));
}
