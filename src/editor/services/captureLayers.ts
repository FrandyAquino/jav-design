/**
 * Tramos de una captura grande (Sprint 7 · exportación de página con 50k nodos). Puro: reparte las raíces que entran
 * en una captura en tramos **consecutivos en orden de pintura**, cada uno con un tope de elementos, para que
 * html-to-image no tenga que serializar un único SVG imposible (cada elemento lleva ~14 KB de estilo computado; con
 * ~57 000 elementos son ~800 MB, más que lo que Chrome decodifica como imagen o cabe en una cadena de JS).
 *
 * Cada tramo se pinta a la resolución final sobre el mismo lienzo, en orden: no se recorta nada por cajas (sombras,
 * contenido que sobresale, giros) y se respeta el orden z. Solo se rompe al separar lo que mira lo que pinta antes
 * (`mix-blend-mode`, `backdrop-filter`, `z-index` negativo sin aislar) o se pinta encima de lo que viene después
 * (`z-index` positivo sin aislar): ninguna frontera puede caer entre esas raíces y lo que las afecta.
 */

/** Elementos por tramo (≈ 110 MB de SVG serializado): por debajo de lo que Chrome decodifica sin fallar. */
export const LAYER_ELEMENT_BUDGET = 8000;
/**
 * Hasta aquí, una sola pasada como siempre (≈ 225 MB de SVG; una página de 10k nodos son ~14 300 elementos y ya se
 * exportaba así): los píxeles no cambian. Por encima, tramos de `LAYER_ELEMENT_BUDGET`.
 */
export const SINGLE_PASS_MAX = 16000;

export interface LayerItem {
  /** Elementos del DOM de la raíz (ella incluida): lo que pesa al serializar. */
  weight: number;
  /** Mira lo que se pintó antes: necesita en su tramo todas las raíces anteriores (y el fondo). */
  readsBackdrop: boolean;
  /** Pinta por encima de las raíces siguientes: necesita en su tramo todas las posteriores. */
  paintsAbove: boolean;
}

/** Fronteras permitidas: un tramo nuevo puede empezar en `i` solo si `lo ≤ i ≤ hi` (con `0 < i < n`). */
export function splitWindow(items: readonly LayerItem[]): { lo: number; hi: number } {
  let lo = 1;
  let hi = items.length - 1;
  items.forEach((it, i) => {
    if (it.readsBackdrop) lo = Math.max(lo, i + 1);
    if (it.paintsAbove) hi = Math.min(hi, i);
  });
  return { lo, hi };
}

/**
 * Tramos `[inicio, fin)` consecutivos que cubren todas las raíces en orden. Un tramo se cierra antes de pasar del
 * tope si la frontera está permitida; una raíz que sola pasa del tope va sola (no se parte su layout).
 */
export function planLayers(items: readonly LayerItem[], budget = LAYER_ELEMENT_BUDGET, single = Math.max(budget, SINGLE_PASS_MAX)): [number, number][] {
  if (!items.length) return [];
  if (items.reduce((n, it) => n + Math.max(1, it.weight), 0) <= single) return [[0, items.length]];
  const max = Math.max(1, Math.floor(budget));
  const { lo, hi } = splitWindow(items);
  const out: [number, number][] = [];
  let start = 0;
  let weight = 0;
  for (let i = 0; i < items.length; i++) {
    const w = Math.max(1, items[i]!.weight);
    if (i > start && i >= lo && i <= hi && weight + w > max) {
      out.push([start, i]);
      start = i;
      weight = 0;
    }
    weight += w;
  }
  out.push([start, items.length]);
  return out;
}

/**
 * Mitades de un tramo que el navegador no pudo rasterizar (imágenes que pesan más de lo estimado, memoria),
 * dentro de las fronteras permitidas; `null` si no se puede partir.
 */
export function bisectLayer(range: readonly [number, number], window: { lo: number; hi: number }): [[number, number], [number, number]] | null {
  const [a, b] = range;
  const from = Math.max(a + 1, window.lo);
  const to = Math.min(b - 1, window.hi);
  if (from > to) return null;
  const mid = Math.min(Math.max(a + Math.floor((b - a) / 2), from), to);
  return [[a, mid], [mid, b]];
}

/** Tope pedido para QA (`localStorage["jav.captureLayerBudget"]`): solo puede bajarlo, nunca subirlo; con él, también la pasada única. */
export function budgetOverride(raw: string | null | undefined): number {
  const n = raw ? Number(raw) : Number.NaN;
  return Number.isInteger(n) && n >= 1 && n < LAYER_ELEMENT_BUDGET ? n : LAYER_ELEMENT_BUDGET;
}
