/** Campo «Escala» (spec 014 · D7): leer, escribir y ajustar un porcentaje. Puro: sin DOM ni React. */

/** Límite superior del campo: 10000 % (el de `SCALE_MAX` del núcleo). */
const MAX_PCT = 10000;
/** Mínimo al bajar con las flechas: 1 %. */
const MIN_PCT = 1;

/** Porcentaje con 1 decimal como mucho, sin ceros de sobra (150, 125.5). */
const pctOf = (factor: number): number => Math.round(factor * 1000) / 10;

/**
 * Texto → factor: «150», «150 %», « 50% » → 1.5 / 0.5; «1.5x» → 1.5. Acepta coma decimal.
 * Inválido, cero, negativo o por encima de 10000 % → `null` (el campo vuelve a «100 %» sin enviar nada).
 */
export function parseScale(text: string): number | null {
  const t = text.trim().replace(",", ".").toLowerCase();
  const m = /^(\d+(?:\.\d+)?|\.\d+)\s*(%|x|×)?$/.exec(t);
  if (!m) return null;
  const n = Number(m[1]);
  const factor = m[2] === "x" || m[2] === "×" ? n : n / 100;
  if (!Number.isFinite(factor) || factor <= 0 || factor * 100 > MAX_PCT) return null;
  return factor;
}

/** Factor → texto del campo y de la píldora: 1 → «100 %», 1.255 → «125.5 %». */
export function formatScale(factor: number): string {
  return `${pctOf(factor)} %`;
}

/** Sube o baja el factor `steps` puntos porcentuales (↑/↓ ±1, con Mayús ±10), sin bajar del 1 %. */
export function stepScale(factor: number, steps: number): number {
  const pct = Math.min(MAX_PCT, Math.max(MIN_PCT, Math.round((pctOf(factor) + steps) * 10) / 10));
  return pct / 100;
}
