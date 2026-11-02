/**
 * Transformaciones de Figma → caja sin girar + `rotation`/`flipX` de Jav (spec 026 · D5, T3). Puro.
 *
 * Figma guarda en cada nodo una matriz 2×3 `transform` relativa a su padre: `x' = m00·x + m01·y + m02`,
 * `y' = m10·x + m11·y + m12`. Jav guarda la caja sin girar (`x`, `y`, `width`, `height`) y encima
 * `M = R(rotation)·S(flipX ? −1 : 1, flipY ? −1 : 1)` desde el centro (`core/model/transform.ts`). Se conserva
 * el centro: `c = M·(caja local)`, `x = cx − w/2`, `y = cy − h/2`.
 *
 * Si la parte lineal no es una rotación pura (con o sin volteo), la matriz no se puede expresar en Jav:
 * `rigid: false`; quien llama decide (los vectores la hornean en la geometría, el resto se endereza con aviso).
 */
import { normalizeRotation } from "../model/transform.ts";
import type { Affine } from "../model/svgGeometry.ts";
import type { FigMatrix, FigNodeProps } from "./figTypes.ts";

const IDENTITY: FigMatrix = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };
/** Tolerancia de «es una rotación pura»: escalas a 1 ± 0,001 y columnas ortogonales. */
const RIGID_TOL = 1e-3;

const round2 = (v: number) => Math.round(v * 100) / 100 || 0;

/**
 * Matriz del nodo relativa a su padre **directo** (también dentro de `GROUP` y `BOOLEAN_OPERATION`).
 * **(a verificar contra un `.fig` real)**: si Figma resultara relativo a otro ancestro, el arreglo va aquí.
 * Sin matriz → identidad.
 */
export function parentMatrix(node: Pick<FigNodeProps, "transform">): FigMatrix {
  return node.transform ?? IDENTITY;
}

/** `FigMatrix` → `Affine` de svgGeometry (`[a, b, c, d, e, f]` = `[m00, m10, m01, m11, m02, m12]`). */
export const toAffine = (m: FigMatrix): Affine => [m.m00, m.m10, m.m01, m.m11, m.m02, m.m12];

/** La parte lineal es una rotación (con o sin volteo) sin escala ni sesgo. */
export function isRigid(m: FigMatrix): boolean {
  const sx = Math.hypot(m.m00, m.m10), sy = Math.hypot(m.m01, m.m11);
  return Math.abs(sx - 1) <= RIGID_TOL && Math.abs(sy - 1) <= RIGID_TOL && Math.abs(m.m00 * m.m01 + m.m10 * m.m11) <= RIGID_TOL;
}

export interface FigPlacement {
  x: number;
  y: number;
  rotation?: number;
  flipX?: true;
  /** `false`: la matriz tenía escala o sesgo y se ignoró su parte lineal (solo se conservó el centro). */
  rigid: boolean;
}

/**
 * Coloca una caja local `(bx, by, bw, bh)` del nodo (normalmente `(0, 0, w, h)`) en el espacio del padre.
 * Rotación horaria en pantalla (`atan2(m10, m00)`); con determinante negativo, `flipX` y `R = M·S(−1, 1)`.
 * Con escala o sesgo (`rigid: false`) solo se conserva el centro, sin giro ni volteo.
 */
export function figPlacement(m: FigMatrix, bw: number, bh: number, bx = 0, by = 0): FigPlacement {
  const lx = bx + bw / 2, ly = by + bh / 2;
  const cx = m.m00 * lx + m.m01 * ly + m.m02;
  const cy = m.m10 * lx + m.m11 * ly + m.m12;
  const out: FigPlacement = { x: round2(cx - bw / 2), y: round2(cy - bh / 2), rigid: isRigid(m) };
  if (!out.rigid) return out;
  const flipped = m.m00 * m.m11 - m.m01 * m.m10 < 0;
  const deg = flipped ? Math.atan2(-m.m10, -m.m00) : Math.atan2(m.m10, m.m00);
  const rotation = normalizeRotation((deg * 180) / Math.PI);
  if (rotation !== 0) out.rotation = rotation;
  if (flipped) out.flipX = true;
  return out;
}

/** Aplica la matriz a un punto local. */
export function applyFig(m: FigMatrix, x: number, y: number): { x: number; y: number } {
  return { x: m.m00 * x + m.m01 * y + m.m02, y: m.m10 * x + m.m11 * y + m.m12 };
}

/** Caja alineada a los ejes (en el espacio del padre) de la caja local `(0, 0, w, h)` transformada. */
export function figAabb(m: FigMatrix, w: number, h: number): { x: number; y: number; w: number; h: number } {
  const pts = [applyFig(m, 0, 0), applyFig(m, w, 0), applyFig(m, 0, h), applyFig(m, w, h)];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Solo la parte lineal (para hornear escala o sesgo en la geometría de un vector). */
export const linearAffine = (m: FigMatrix): Affine => [m.m00, m.m10, m.m01, m.m11, 0, 0];
