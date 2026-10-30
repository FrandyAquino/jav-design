import { normalizeRotation, ROTATION_SNAP } from "../../../core/model/transform.ts";

/** Campo «Rotación» del Inspector (spec 013 · B): lógica pura, sin React. */

/** Ángulo del nodo listo para mostrar: lo ausente o no finito vale 0 y lo de un agente (300) se normaliza (−60). */
export function rotationOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? normalizeRotation(value) : 0;
}

/** «0°», «45°», «-12.5°». */
export function formatRotation(deg: number | undefined): string {
  return `${rotationOf(deg)}°`;
}

/** «45», «45°», « -30 », «400» (→ 40). Texto que no es un número entero ni decimal → `null` (no se envía nada). */
export function parseRotation(raw: string): number | null {
  const t = raw.trim().replace(/\s*(°|deg)$/i, "");
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? normalizeRotation(n) : null;
}

/** ↑/↓ suman ±1°; con Mayús ±15°. Normalizado a (−180, 180]. */
export function stepRotation(value: number, key: "ArrowUp" | "ArrowDown", shift: boolean): number {
  const step = shift ? ROTATION_SNAP : 1;
  return normalizeRotation(value + (key === "ArrowUp" ? step : -step));
}

/** Valor a escribir en `rotation`: 0 quita la clave. */
export const rotationProp = (deg: number): number | null => (normalizeRotation(deg) === 0 ? null : normalizeRotation(deg));
