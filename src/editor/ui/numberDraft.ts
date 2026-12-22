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
export function stepNumber(value: number, key: StepKey, mods: { shift?: boolean; alt?: boolean }, min?: number): number {
  const step = mods.shift ? 10 : mods.alt ? 0.1 : 1;
  const next = Math.round((value + (key === "ArrowUp" ? step : -step)) * 100) / 100;
  return min !== undefined && next < min ? min : next;
}
