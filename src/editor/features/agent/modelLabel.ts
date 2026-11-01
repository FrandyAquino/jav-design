/**
 * Etiquetas de la píldora del modelo (spec 020 · D8). En lugar de truncar a «So…», la píldora baja por una
 * escalera de peldaños medidos: completa («Sonnet 5.5 · Alto») → sin esfuerzo («Sonnet 5.5») → corta
 * («Sonnet») → solo el icono del proveedor. El nombre completo sigue en el aria-label y el data-tip.
 */

/** Peldaños de la escalera, de más ancho a más estrecho. */
export const MODEL_RUNGS = ["full", "model", "short", "icon"] as const;
export type ModelRung = (typeof MODEL_RUNGS)[number];

/** Margen de redondeo de las medidas (subpíxeles): un peldaño que cabe por menos de esto se da por bueno. */
const EPSILON = 0.5;

/**
 * Nombre corto de un modelo: la primera palabra que no es una familia «GPT-…» ni un número de versión.
 * «Sonnet 5.5» → «Sonnet» · «GPT-6.1 Sol» → «Sol» · «Codex por defecto» → «Codex». Si no queda ninguna,
 * la etiqueta tal cual.
 */
export function modelShortLabel(label: string): string {
  const words = label.trim().split(/\s+/).filter(Boolean);
  const word = words.find((w) => !/^gpt-/i.test(w) && !/^v?\d[\d.]*$/i.test(w));
  return word ?? label.trim();
}

/** Lo que pinta la píldora en un peldaño: el texto del modelo, el esfuerzo (o nada) y si va solo en icono. */
export interface RungLabel {
  model: string;
  effort: string | null;
  icon: boolean;
}

export function rungLabel(rung: ModelRung, model: string, effort: string | null): RungLabel {
  switch (rung) {
    case "full":
      return { model, effort, icon: false };
    case "model":
      return { model, effort: null, icon: false };
    case "short":
      return { model: modelShortLabel(model), effort: null, icon: false };
    case "icon":
      return { model, effort: null, icon: true };
  }
}

/**
 * Peldaño que cabe: el primero (más ancho) cuya píldora entera mide ≤ el sitio disponible. `widths` va en el
 * orden de `MODEL_RUNGS`; `null` = ese peldaño no aplica (sin esfuerzo, o la corta es igual a la completa).
 * Si no cabe ninguno, el icono (el último recurso ya no corta texto).
 *
 * Sin oscilar: `available` es el ancho de la píldora más el hueco libre de su fila, que no cambia al cambiar
 * de peldaño (lo que gana la píldora lo pierde el hueco), así que la misma medida da siempre el mismo peldaño
 * y solo se sube cuando el siguiente cabe entero.
 */
export function fitRung(widths: readonly (number | null)[], available: number): ModelRung {
  for (let i = 0; i < MODEL_RUNGS.length - 1; i++) {
    const w = widths[i];
    if (w !== null && w !== undefined && w <= available + EPSILON) return MODEL_RUNGS[i]!;
  }
  return "icon";
}

/**
 * Hueco libre de una fila flex (px): lo que sobra entre sus elementos además del `gap`, más lo que queda
 * delante del primero y detrás del último (ahí cae el margen automático del bloque de Enviar). Negativo si
 * la fila desborda. `items` son las cajas de los elementos visibles de la fila, en cualquier orden.
 */
export function rowSlack(items: readonly { left: number; right: number }[], content: { left: number; right: number }, gap: number): number {
  if (!items.length) return content.right - content.left;
  const sorted = [...items].sort((a, b) => a.left - b.left);
  let free = sorted[0]!.left - content.left + (content.right - sorted[sorted.length - 1]!.right);
  for (let i = 1; i < sorted.length; i++) free += sorted[i]!.left - sorted[i - 1]!.right - gap;
  return free;
}
