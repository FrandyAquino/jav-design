import type { NodeProps } from "./types.ts";

/** Rotación y volteo de un nodo (spec 013 · D1). */
export type TransformProps = Pick<NodeProps, "rotation" | "flipX" | "flipY">;

/** Parte lineal de una transformación 2D, en el orden de `DOMMatrix`: x' = a·x + c·y, y' = b·x + d·y. */
export type Mat2 = [a: number, b: number, c: number, d: number];

export type Corner = "nw" | "ne" | "sw" | "se";

export const ROTATION_SNAP = 15;

const IDENTITY: Mat2 = [1, 0, 0, 1];

const rotationOf = (n: TransformProps): number => (typeof n.rotation === "number" && Number.isFinite(n.rotation) ? n.rotation : 0);

const round = (v: number, digits: number): number => {
  const f = 10 ** digits;
  // `|| 0` convierte −0 en 0.
  return Math.round(v * f) / f || 0;
};

/** Lleva un ángulo a (−180, 180] con 2 decimales; −0 → 0 y lo no finito → 0. */
export function normalizeRotation(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  let r = ((deg % 360) + 360) % 360;
  if (r > 180) r -= 360;
  r = round(r, 2);
  // El redondeo puede dejar −180 (p. ej. −179.999): el intervalo es abierto por abajo.
  return r === -180 ? 180 : r;
}

/** Redondea a 1° o, con Mayús, a múltiplos de 15° del valor absoluto; normalizado. */
export function snapRotation(deg: number, shift: boolean): number {
  const step = shift ? ROTATION_SNAP : 1;
  return normalizeRotation(Math.round(deg / step) * step);
}

/** Coseno y seno exactos en múltiplos de 90° para que 90° no deje restos como 6e−17. */
function cosSin(deg: number): [number, number] {
  const r = ((deg % 360) + 360) % 360;
  if (r === 0) return [1, 0];
  if (r === 90) return [0, 1];
  if (r === 180) return [-1, 0];
  if (r === 270) return [0, -1];
  const rad = (deg * Math.PI) / 180;
  return [Math.cos(rad), Math.sin(rad)];
}

/** M = R(rotation) · S(flipX ? −1 : 1, flipY ? −1 : 1). */
export function nodeMatrix(n: TransformProps): Mat2 {
  const [cos, sin] = cosSin(rotationOf(n));
  const sx = n.flipX ? -1 : 1;
  const sy = n.flipY ? -1 : 1;
  // `|| 0` evita −0, que rompería comparaciones exactas (deepEqual) con la identidad.
  return [cos * sx || 0, sin * sx || 0, -sin * sy || 0, cos * sy || 0];
}

/** m · n (se aplica primero n). */
export function multiply(m: Mat2, n: Mat2): Mat2 {
  return [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3]];
}

export function invert(m: Mat2): Mat2 {
  const det = m[0] * m[3] - m[1] * m[2];
  if (det === 0) return [...IDENTITY];
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det];
}

export function apply(m: Mat2, p: { x: number; y: number }): { x: number; y: number } {
  return { x: m[0] * p.x + m[2] * p.y, y: m[1] * p.x + m[3] * p.y };
}

/** Determinante negativo: la orientación está invertida (un número impar de volteos). */
export function isFlipped(m: Mat2): boolean {
  return m[0] * m[3] - m[1] * m[2] < 0;
}

const isIdentity = (m: Mat2): boolean => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1;

const cssNumber = (v: number): string => String(round(v, 4));

/** CSS `transform` del nodo (`rotate(30deg) scale(-1, 1)`), o `undefined` si no hay nada que aplicar. */
export function transformCss(n: TransformProps): string | undefined {
  const r = round(rotationOf(n), 4);
  const parts: string[] = [];
  // ±360 es neutro igual que 0: se omite como el resto de partes neutras.
  if (r % 360 !== 0) parts.push(`rotate(${cssNumber(r)}deg)`);
  if (n.flipX || n.flipY) parts.push(`scale(${n.flipX ? -1 : 1}, ${n.flipY ? -1 : 1})`);
  return parts.length ? parts.join(" ") : undefined;
}

/** Ancho y alto de la caja alineada a los ejes que envuelve una caja w×h girada (el volteo no la cambia). */
export function rotatedAabb(w: number, h: number, rotation: number): { w: number; h: number } {
  const [cos, sin] = cosSin(Number.isFinite(rotation) ? rotation : 0);
  const c = Math.abs(cos);
  const s = Math.abs(sin);
  return { w: round(w * c + h * s, 6), h: round(w * s + h * c, 6) };
}

/** Forma canónica: solo las claves no neutras. */
function canonical(rotation: number, flipX: boolean, flipY: boolean): TransformProps {
  const out: TransformProps = {};
  const r = normalizeRotation(rotation);
  if (r !== 0) out.rotation = r;
  if (flipX) out.flipX = true;
  if (flipY) out.flipY = true;
  return out;
}

/**
 * Transformación de un hijo al sacarlo de su padre (desagrupar): Mp·Mh = R(Rp ± Rh)·S(fxp ⊕ fxh, fyp ⊕ fyh),
 * porque S·R(h) = R(−h)·S cuando S invierte la orientación. Devuelve la forma canónica (sin claves neutras):
 * quien la escriba debe poner `null` en las que falten.
 */
export function composeTransform(parent: TransformProps, child: TransformProps): TransformProps {
  const flippedParent = !!parent.flipX !== !!parent.flipY;
  const rotation = rotationOf(parent) + (flippedParent ? -rotationOf(child) : rotationOf(child));
  return canonical(rotation, !!parent.flipX !== !!child.flipX, !!parent.flipY !== !!child.flipY);
}

/**
 * Voltear en ejes de pantalla (como Figma): S(−1,1)·R(r)·S = R(−r)·S(−1,1)·S, así que se alterna el
 * volteo y se cambia el signo de la rotación. `null` = quitar la clave.
 */
export function flipPatch(n: TransformProps, axis: "x" | "y"): { rotation: number | null; flipX?: true | null; flipY?: true | null } {
  const r = normalizeRotation(-rotationOf(n));
  const rotation = r === 0 ? null : r;
  return axis === "x" ? { rotation, flipX: n.flipX ? null : true } : { rotation, flipY: n.flipY ? null : true };
}

/**
 * Redimensiona desde una esquina local de un nodo girado/volteado dejando fija la esquina opuesta en el padre.
 * `delta` va en coordenadas del padre; `absolute` = el nodo se coloca con x/y (raíz o frame libre).
 */
export function resizeRotated(
  start: { x: number; y: number; w: number; h: number },
  t: TransformProps,
  corner: Corner,
  delta: { x: number; y: number },
  absolute: boolean,
): { x?: number; y?: number; width: number; height: number } {
  const west = corner.includes("w");
  const north = corner.includes("n");
  const m = nodeMatrix(t);
  const local = apply(invert(m), delta);
  const width = Math.max(1, Math.round(west ? start.w - local.x : start.w + local.x));
  const height = Math.max(1, Math.round(north ? start.h - local.y : start.h + local.y));
  if (!absolute) return { width, height };
  if (isIdentity(m)) {
    // Mismas cuentas que el redimensionado sin rotación de siempre (Canvas), para no mover nada por redondeo.
    const out: { x?: number; y?: number; width: number; height: number } = { width, height };
    if (west) out.x = Math.round(start.x + start.w - width);
    if (north) out.y = Math.round(start.y + start.h - height);
    return out;
  }
  // Esquina opuesta, relativa al centro, antes y después.
  const ox = west ? 1 : -1;
  const oy = north ? 1 : -1;
  const p = apply(m, { x: (ox * start.w) / 2, y: (oy * start.h) / 2 });
  const q = apply(m, { x: (ox * width) / 2, y: (oy * height) / 2 });
  const cx = start.x + start.w / 2 + p.x - q.x;
  const cy = start.y + start.h / 2 + p.y - q.y;
  return { x: Math.round(cx - width / 2), y: Math.round(cy - height / 2), width, height };
}
