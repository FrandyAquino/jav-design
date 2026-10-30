// Lógica pura de la sección «Apariencia» del Inspector (spec 012 · F): radio por esquina y opacidad.
import type { NodeProps, NumValue } from "../../../core/model/types.ts";

/** Radio por esquina en el orden del modelo: [superior izquierda, superior derecha, inferior derecha, inferior izquierda]. */
export type Corners = [NumValue, NumValue, NumValue, NumValue];

/**
 * Campos de las esquinas en su orden visual (rejilla 2×2: SI SD / II ID) con el índice de la tupla que editan.
 * Ojo: la tupla va en el sentido de las agujas del reloj (como `border-radius`), así que II es el 3 e ID el 2.
 */
export const CORNER_FIELDS: readonly { label: string; title: string; index: 0 | 1 | 2 | 3 }[] = [
  { label: "SI", title: "Esquina superior izquierda", index: 0 },
  { label: "SD", title: "Esquina superior derecha", index: 1 },
  { label: "II", title: "Esquina inferior izquierda", index: 3 },
  { label: "ID", title: "Esquina inferior derecha", index: 2 },
];

/** Las cuatro esquinas de un `radius` (ausente = 0 en todas). */
export function cornersOf(radius: NodeProps["radius"]): Corners {
  if (Array.isArray(radius)) return [radius[0], radius[1], radius[2], radius[3]];
  const r = radius ?? 0;
  return [r, r, r, r];
}

const allEqual = (c: Corners) => c.every((v) => v === c[0]);

/** ¿El radio guardado tiene esquinas distintas? Entonces el Inspector abre en modo «Esquinas independientes». */
export function independent(radius: NodeProps["radius"]): boolean {
  return Array.isArray(radius) && !allEqual(cornersOf(radius));
}

/** Valor que se escribe para unas esquinas: cuatro iguales se compactan a un número (o `$variable`). */
export function radiusPatch(corners: Corners): NumValue | Corners {
  return allEqual(corners) ? corners[0] : [...corners];
}

/** Cambia una esquina. Vaciar el campo la deja en 0. */
export function setCorner(radius: NodeProps["radius"], index: 0 | 1 | 2 | 3, value: NumValue | null): NumValue | Corners {
  const next = cornersOf(radius);
  next[index] = value ?? 0;
  return radiusPatch(next);
}

/** Al apagar «Esquinas independientes» el radio pasa a ser el de la esquina superior izquierda (SI). Sin radio, nada. */
export function joinCorners(radius: NodeProps["radius"]): NumValue | null {
  if (radius === undefined) return null;
  return cornersOf(radius)[0];
}

/** Lo que muestra el campo «Radio»: el valor común o vacío si las esquinas son distintas (placeholder «Mixto»). */
export function sharedRadius(radius: NodeProps["radius"]): NumValue | undefined {
  if (radius === undefined) return undefined;
  const c = cornersOf(radius);
  return allEqual(c) ? c[0] : undefined;
}

/** Opacidad en % del campo → valor del nodo: 100 o más quita la clave; por debajo de 0 se queda en 0; sin número, nada. */
export function opacityPatch(percent: number): number | null | undefined {
  if (!Number.isFinite(percent)) return undefined;
  return percent >= 100 ? null : Math.max(0, percent) / 100;
}
