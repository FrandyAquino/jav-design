/**
 * Geometría del extractor v2 (spec 066 · D2, fila «`bounds` es la caja alineada a los ejes»; F1-T3). Puro.
 *
 * `DOMSnapshot` da de cada layout su caja **alineada a los ejes** (AABB) en coordenadas de documento, ya con la
 * transformación aplicada. Para que una capa girada salga girada en Jav hace falta la caja **sin girar** y el
 * ángulo. Se reconstruyen así:
 *
 * - El ángulo sale de la parte lineal del `transform` computado (`matrix(a, b, c, d, e, f)` o `matrix3d(…)`
 *   afín). Se acepta un giro rígido o reflexión rígida (más traslación), con la tolerancia
 *   `RIGID_TOLERANCE`. Escala, sesgo, perspectiva o una cadena que no se entiende → `transformed` (el aviso de
 *   siempre, la caja se queda alineada como en v1).
 * - El centro de un rectángulo girado coincide con el centro de su AABB, gire alrededor del origen que gire.
 *   Por eso `transform-origin` **no hace falta**: `bounds` ya es la posición final, y la caja sin girar es la
 *   de tamaño sin girar centrada en el centro del AABB (la semántica de `WebNode.rot` fijada por F1-T5).
 * - El tamaño sin girar sale de `offsetRects` (ancho y alto de layout, que ignoran las transformaciones) si el
 *   layout lo trae; si no (nodos de texto), se despeja del AABB y el ángulo. Cerca de 45° ese sistema es
 *   singular: entonces la caja se queda alineada y se marca `transformed`.
 * - El giro es **absoluto**: el de los ancestros rígidos más el propio. Un descendiente sin `transform` de un
 *   elemento girado también sale girado. Bajo un ancestro con escala o sesgo nada se reconstruye (AABB, sin
 *   `rot`): v1 hacía lo mismo y el aviso ya lo lleva el ancestro.
 */
import { composeTransform, normalizeRotation } from "../../model/transform.ts";
import type { WebBox } from "../webTree.ts";
import type { SnapshotRect } from "./snapshotTypes.ts";

/**
 * Tolerancia de «giro rígido» sobre la matriz computada. Chrome serializa con 6 cifras significativas (error
 * ~1e-6); 1e-3 equivale a un 0,1 % de escala o sesgo: menos de 1 px en una caja de 1000 px. Por encima, la
 * transformación no es un giro y la caja sin girar no sería fiel.
 */
export const RIGID_TOLERANCE = 1e-3;
/** |cos² − sin²| mínimo para despejar el tamaño sin girar del AABB (≈ 1,4° alrededor de 45°). */
export const SOLVE_MIN_DET = 0.05;
/** Giros absolutos menores (grados) se consideran cero, como `parseWebTree` (|rot| < 0,01 se descarta). */
export const MIN_ROTATION = 0.01;

/** Afín 2D en el orden de `DOMMatrix`: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export interface Affine2D {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
}

export type ParsedTransform =
  | { readonly kind: "none" }
  | { readonly kind: "affine"; readonly m: Affine2D }
  /** `matrix3d` con perspectiva o mezcla de z, o una cadena que no se entiende: no expresable sin girar. */
  | { readonly kind: "other" };

const NUM = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

function numbers(body: string, count: number): number[] | null {
  const parts = body.split(",");
  if (parts.length !== count) return null;
  const out: number[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const s = parts[i].trim();
    if (!NUM.test(s)) return null;
    const n = Number(s);
    if (!Number.isFinite(n)) return null;
    out[i] = n;
  }
  return out;
}

/**
 * Lee el `transform` computado. El motor siempre lo resuelve a `none`, `matrix(6)` o `matrix3d(16)`; cualquier
 * otra cosa (dato hostil, versión distinta) es `other`, que es la salida conservadora.
 */
export function parseTransform(css: string): ParsedTransform {
  const s = css.trim().toLowerCase();
  if (s === "" || s === "none") return { kind: "none" };
  const m2 = /^matrix\(([^()]*)\)$/.exec(s);
  if (m2) {
    const v = numbers(m2[1], 6);
    return v ? { kind: "affine", m: { a: v[0], b: v[1], c: v[2], d: v[3], e: v[4], f: v[5] } } : { kind: "other" };
  }
  const m3 = /^matrix3d\(([^()]*)\)$/.exec(s);
  if (m3) {
    const v = numbers(m3[1], 16);
    if (!v) return { kind: "other" };
    // Columna mayor: m11 m12 m13 m14 | m21 m22 m23 m24 | m31 m32 m33 m34 | m41 m42 m43 m44. Es un afín 2D si la
    // parte z no mezcla con x/y y no hay perspectiva; la traslación en z (m43) no cambia la proyección.
    const t = RIGID_TOLERANCE;
    const zero = [2, 3, 6, 7, 8, 9, 11];
    for (const k of zero) if (Math.abs(v[k]) > t) return { kind: "other" };
    if (Math.abs(v[10] - 1) > t || Math.abs(v[15] - 1) > t) return { kind: "other" };
    return { kind: "affine", m: { a: v[0], b: v[1], c: v[4], d: v[5], e: v[12], f: v[13] } };
  }
  return { kind: "other" };
}

/**
 * Ángulo en grados de un afín que es giro + traslación (sin escala ni sesgo), en (−180, 180]; `null` si no lo
 * es. Una traslación pura da 0.
 */
export function rigidRotation(m: Affine2D, tolerance = RIGID_TOLERANCE): number | null {
  const { a, b, c, d } = m;
  if (Math.abs(a - d) > tolerance || Math.abs(b + c) > tolerance) return null;
  if (Math.abs(a * a + b * b - 1) > 2 * tolerance) return null;
  return normalizeRotation((Math.atan2(b, a) * 180) / Math.PI);
}

/** Resumen de un `transform` computado: sin efecto en la caja, giro rígido de `deg`, u otra cosa. */
export type TransformClass = { readonly kind: "none" } | { readonly kind: "rotate" | "flip"; readonly deg: number } | { readonly kind: "other" };

export function classifyTransform(css: string): TransformClass {
  const p = parseTransform(css);
  if (p.kind === "none") return p;
  if (p.kind === "other") return p;
  const { a, b, c, d } = p.m;
  const flipped = a * d - b * c < 0;
  const deg = rigidRotation(flipped ? { ...p.m, a: -a, b: -b } : p.m);
  if (deg === null) return { kind: "other" };
  if (flipped) return { kind: "flip", deg };
  // Traslación pura: `bounds` ya la incluye, la caja es exacta.
  return Math.abs(deg) < MIN_ROTATION ? { kind: "none" } : { kind: "rotate", deg };
}

const r2 = (n: number): number => Math.round(n * 100) / 100 || 0;

/** AABB tal cual, redondeado a centésimas (como v1). */
export function rectBox(r: SnapshotRect): WebBox {
  return { x: r2(r.x), y: r2(r.y), w: r2(Math.max(0, r.w)), h: r2(Math.max(0, r.h)) };
}

/**
 * Tamaño sin girar de un rectángulo cuyo AABB es `aabb` al girarlo `deg` grados:
 * W = w·|cos| + h·|sin|, H = w·|sin| + h·|cos|. `null` si el sistema es singular (cerca de 45°) o el resultado
 * no es un tamaño (AABB que no viene de un rectángulo girado).
 */
export function solveUnrotatedSize(aabb: SnapshotRect, deg: number): { w: number; h: number } | null {
  const rad = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  const det = c * c - s * s;
  if (Math.abs(det) < SOLVE_MIN_DET) return null;
  const w = (aabb.w * c - aabb.h * s) / det;
  const h = (aabb.h * c - aabb.w * s) / det;
  // Un poco negativo es redondeo del motor (cajas de 0 px de ancho); muy negativo, otra forma.
  if (w < -1 || h < -1) return null;
  return { w: Math.max(0, w), h: Math.max(0, h) };
}

/** Caja sin girar de tamaño `size` centrada en el centro del AABB. */
export function centeredBox(aabb: SnapshotRect, size: { w: number; h: number }): WebBox {
  const cx = aabb.x + aabb.w / 2;
  const cy = aabb.y + aabb.h / 2;
  return { x: r2(cx - size.w / 2), y: r2(cy - size.h / 2), w: r2(size.w), h: r2(size.h) };
}

/** Marco de giro heredado por los descendientes. */
export interface GeometryFrame {
  /** Giro absoluto acumulado (grados, (−180, 180]). */
  readonly rot: number;
  readonly flipX?: true;
  /** `false` si algún ancestro tiene escala, sesgo o 3D: debajo no se reconstruye nada. */
  readonly rigid: boolean;
}

export const ROOT_FRAME: GeometryFrame = Object.freeze({ rot: 0, rigid: true });

export interface ElementGeometry {
  /** Caja final: sin girar y centrada si hay `rot`; si no, el AABB. */
  readonly box: WebBox;
  /** Giro absoluto (0 = sin giro). */
  readonly rot: number;
  readonly flipX?: true;
  /** Escala, sesgo, 3D o giro no reconstruible: la caja es el AABB (el aviso de siempre). */
  readonly transformed: boolean;
  /** Marco para los hijos. */
  readonly frame: GeometryFrame;
}

/**
 * Geometría de un layout: `aabb` (su `bounds`), su `transform` computado (`""` en texto y layouts sin estilo
 * propio), su tamaño de layout (`offsetRects`, `null` si no vino) y el marco del padre.
 */
export function elementGeometry(aabb: SnapshotRect, transformCss: string, offsetSize: { w: number; h: number } | null, parent: GeometryFrame): ElementGeometry {
  const own = classifyTransform(transformCss);
  if (!parent.rigid) {
    // Bajo una escala o un sesgo: AABB, como v1. Solo se avisa del elemento que tiene la transformación.
    return { box: rectBox(aabb), rot: 0, transformed: own.kind !== "none", frame: parent };
  }
  if (own.kind === "other") return { box: rectBox(aabb), rot: 0, transformed: true, frame: { rot: 0, rigid: false } };
  const turn = own.kind === "rotate" || own.kind === "flip" ? own : null;
  const orientation = composeTransform({ rotation: parent.rot, flipX: parent.flipX }, { rotation: turn?.deg, flipX: turn?.kind === "flip" });
  const rot = orientation.rotation ?? 0;
  const flipX = orientation.flipX ? true : undefined;
  const frame: GeometryFrame = rot === parent.rot && flipX === parent.flipX ? parent : { rot, flipX, rigid: true };
  if (Math.abs(rot) < MIN_ROTATION) return { box: rectBox(aabb), rot: 0, flipX, transformed: false, frame };
  const size = offsetSize && offsetSize.w >= 0 && offsetSize.h >= 0 && (offsetSize.w > 0 || offsetSize.h > 0) ? offsetSize : solveUnrotatedSize(aabb, rot);
  if (!size) return { box: rectBox(aabb), rot: 0, transformed: true, frame };
  return { box: centeredBox(aabb, size), rot, flipX, transformed: false, frame };
}
