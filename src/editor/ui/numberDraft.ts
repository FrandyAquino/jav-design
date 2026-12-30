import type { NumValue } from "../../core/model/types.ts";
import { evalNumberExpr, type NumberExprOptions } from "../lib/numberExpr.ts";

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

/**
 * Como `parseNumberDraft`, pero admite aritmética (`120*2`, `100/3`, `*2`, `+=8`, `50%`: ver `evalNumberExpr`; las
 * relativas parten de `current`). Un resultado inválido es `null`.
 */
export function parseNumberExpr(raw: string, current?: number | null, options?: NumberExprOptions): number | null {
  return evalNumberExpr(raw, current, options);
}

/** Como `parseNumberExpr`, pero un `$variable` se conserva tal cual (lo valida el servidor). */
export function parseNumValueDraft(raw: string, current?: number | null, options?: NumberExprOptions): NumValue | null {
  const t = raw.trim();
  return t.startsWith("$") ? t : parseNumberExpr(t, current, options);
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
export function numberCommit(draft: string, stored: string, clearable: boolean, options?: NumberExprOptions): NumValue | null | undefined {
  if (draft.trim() === "") return clearable ? null : undefined;
  const parsed = parseNumValueDraft(draft, parseNumberDraft(stored), options);
  return parsed === null || String(parsed) === stored ? undefined : parsed;
}

/**
 * Operación relativa escrita en un campo con valores distintos («Mixto»: anchos 100 y 200 y `*2`): se evalúa capa a
 * capa con el valor de cada una. `null` si no hace falta (vacío, `$variable` o una expresión que vale igual para todas,
 * que sigue el camino normal); `false` si alguna capa no puede evaluarla (p. ej. usa una variable): no se envía nada.
 */
export function numberEachCommit(draft: string, currents: readonly (number | null | undefined)[], options?: NumberExprOptions): number[] | null | false {
  // En «Mixto» no hay un valor al que ponerle signo: `+10` suma 10 a cada una, como en Figma.
  const t = draft.trim().replace(/^\+(?=[\s\d.,(])/, "+=");
  if (t === "" || t.startsWith("$") || currents.length === 0) return null;
  if (parseNumberExpr(t, null, options) !== null) return null;
  const out: number[] = [];
  for (const current of currents) {
    const n = parseNumberExpr(t, typeof current === "number" ? current : null, options);
    if (n === null) return false;
    out.push(n);
  }
  return out;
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
  options?: NumberExprOptions,
): string | null {
  const t = draft.trim();
  // Solo un número escrito o un campo sin valor guardado (que arranca desde su valor efectivo, p. ej. el 0 del gap).
  // Lo escrito que no es un número (`$variable`, «12 24», vaciado) se deja como está.
  // Una operación escrita («120*2») se resuelve antes de dar el paso, con el guardado como valor actual.
  const from = t === "" ? (stored === "" ? parseNumberDraft(fallback ?? "") : null) : parseNumberExpr(t, parseNumberDraft(stored), options);
  return from === null ? null : String(stepNumber(from, key, mods, bounds.min, bounds.max));
}
