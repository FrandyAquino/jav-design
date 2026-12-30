import type { NodeProps } from "./types.ts";

/** Rotación y volteo de un nodo (spec 013 · D1). */
export type TransformProps = Pick<NodeProps, "rotation" | "flipX" | "flipY">;

/** Parte lineal de una transformación 2D, en el orden de `DOMMatrix`: x' = a·x + c·y, y' = b·x + d·y. */
export type Mat2 = [a: number, b: number, c: number, d: number];

export type Corner = "nw" | "ne" | "sw" | "se";

export const ROTATION_SNAP = 15;

export const IDENTITY: Mat2 = [1, 0, 0, 1];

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

/** Sitio, tamaño y giro propios de una capa, para comprobar que nadie los cambió mientras se decidía algo con ellos. */
export const geometryKey = (n: { x?: unknown; y?: unknown; width?: unknown; height?: unknown; rotation?: unknown }): string =>
  JSON.stringify([n.x ?? null, n.y ?? null, n.width ?? null, n.height ?? null, n.rotation ?? null]);

/** Tiradores de redimensionado: cuatro esquinas y cuatro lados (spec 014 · D1). */
export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export const HANDLES: readonly Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export interface ResizeOptions {
  absolute: boolean;
  keepRatio?: boolean;
  fromCenter?: boolean;
  /** Con `keepRatio` en una esquina, eje que manda; sin él, el que más cambió. */
  lead?: "x" | "y";
  /** Límites de tamaño del nodo (spec 015 · D7): se recortan antes de colocar el ancla, así el borde opuesto no se mueve. */
  limits?: { minW?: number; maxW?: number; minH?: number; maxH?: number };
  /** Redondeo de tamaño y posición (Sprint 6 · B): entero por defecto; sin ajuste a píxeles, centésimas. */
  round?: (v: number) => number;
}

/** Recorta a [min, max] (gana el mínimo si min > max, como CSS). */
const clampTo = (v: number, min: number | undefined, max: number | undefined): number => {
  let out = v;
  if (typeof max === "number") out = Math.min(out, max);
  if (typeof min === "number") out = Math.max(out, min);
  return out;
};

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Signo del tirador por eje: −1 = borde de inicio (w/n), 1 = borde final (e/s), 0 = el tirador no toca ese eje. */
const handleSign = (handle: Handle): { x: -1 | 0 | 1; y: -1 | 0 | 1 } => ({
  x: handle.includes("w") ? -1 : handle.includes("e") ? 1 : 0,
  y: handle.includes("n") ? -1 : handle.includes("s") ? 1 : 0,
});

/**
 * Punto fijo del redimensionado en ejes locales, en medias cajas desde el centro (−1 = borde de inicio).
 * Sin Alt es lo opuesto al tirador (en un lado, el centro del lado opuesto); con Alt, el centro.
 */
export function resizeAnchor(handle: Handle, fromCenter: boolean): { x: -1 | 0 | 1; y: -1 | 0 | 1 } {
  if (fromCenter) return { x: 0, y: 0 };
  const s = handleSign(handle);
  return { x: (-s.x || 0) as -1 | 0 | 1, y: (-s.y || 0) as -1 | 0 | 1 };
}

/**
 * Redimensiona desde un tirador local de un nodo (girado o no) con Mayús (proporción) y Alt (desde el centro).
 * `delta` va en coordenadas del padre. Devuelve solo los ejes que cambia el tirador (spec 014 · D2):
 * con Mayús en un lado, también el otro eje; `x/y` solo si `absolute` y la posición puede cambiar.
 */
export function resizeBox(
  start: Box,
  t: TransformProps,
  handle: Handle,
  delta: { x: number; y: number },
  opts: ResizeOptions,
): { x?: number; y?: number; width?: number; height?: number } {
  const sign = handleSign(handle);
  const snapPx = opts.round ?? Math.round;
  const fromCenter = !!opts.fromCenter;
  const keepRatio = !!opts.keepRatio && start.w >= 1 && start.h >= 1;
  const m = nodeMatrix(t);
  const local = apply(invert(m), delta);
  const k = fromCenter ? 2 : 1;
  // Tamaños sin redondear: el borde arrastrado se mueve lo que dice el puntero y, con Alt, también el opuesto.
  let rw = start.w + sign.x * local.x * k;
  let rh = start.h + sign.y * local.y * k;
  let writeW = sign.x !== 0;
  let writeH = sign.y !== 0;
  if (keepRatio) {
    const ratio = start.w / start.h;
    const widthLeads = sign.y === 0 || (sign.x !== 0 && (opts.lead ? opts.lead === "x" : Math.abs(rw - start.w) / start.w >= Math.abs(rh - start.h) / start.h));
    if (widthLeads) rh = Math.max(1, snapPx(Math.max(1, rw))) / ratio;
    else rw = Math.max(1, snapPx(Math.max(1, rh))) * ratio;
    writeW = writeH = true;
  }
  const lim = opts.limits;
  let width = writeW ? Math.max(1, snapPx(rw)) : start.w;
  let height = writeH ? Math.max(1, snapPx(rh)) : start.h;
  if (lim) {
    // Con Mayús el recorte puede romper la proporción (como Figma).
    if (writeW) width = Math.max(1, clampTo(width, lim.minW, lim.maxW));
    if (writeH) height = Math.max(1, clampTo(height, lim.minH, lim.maxH));
  }
  const out: { x?: number; y?: number; width?: number; height?: number } = {};
  if (writeW) out.width = width;
  if (writeH) out.height = height;
  if (!opts.absolute) return out;
  // Ancla: lo opuesto al tirador; en el eje que el tirador no toca (lado + Mayús), el centro.
  const anchor = resizeAnchor(handle, fromCenter);
  if (isIdentity(m)) {
    // Sin transformación, x/y solo se mueven si el ancla no es el borde de inicio. Con ancla en el borde
    // final es la fórmula histórica del Canvas (x + w − w'), para no mover nada por redondeo.
    if (writeW && anchor.x !== -1) out.x = snapPx(start.x + ((start.w - width) * (1 + anchor.x)) / 2);
    if (writeH && anchor.y !== -1) out.y = snapPx(start.y + ((start.h - height) * (1 + anchor.y)) / 2);
    return out;
  }
  // C' = P_ancla − M·(ancla' − mitad'): el ancla queda fija en el padre.
  const p = apply(m, { x: (anchor.x * start.w) / 2, y: (anchor.y * start.h) / 2 });
  const q = apply(m, { x: (anchor.x * width) / 2, y: (anchor.y * height) / 2 });
  const cx = start.x + start.w / 2 + p.x - q.x;
  const cy = start.y + start.h / 2 + p.y - q.y;
  out.x = snapPx(cx - width / 2);
  out.y = snapPx(cy - height / 2);
  return out;
}

const MIRROR_X: Record<Handle, Handle> = { nw: "ne", ne: "nw", w: "e", e: "w", sw: "se", se: "sw", n: "n", s: "s" };
const MIRROR_Y: Record<Handle, Handle> = { nw: "sw", sw: "nw", n: "s", s: "n", ne: "se", se: "ne", e: "e", w: "w" };

/**
 * Como `resizeBox`, pero al pasar del borde opuesto la caja crece hacia el otro lado (como en Figma). `crossed` dice
 * en qué ejes locales, para voltear el contenido que lo necesite.
 */
export function resizeAcross(start: Box, t: TransformProps, handle: Handle, delta: { x: number; y: number }, opts: ResizeOptions): { patch: ReturnType<typeof resizeBox>; crossed: { x: boolean; y: boolean } } {
  const sign = handleSign(handle), m = nodeMatrix(t), k = opts.fromCenter ? 2 : 1;
  const local = apply(invert(m), delta);
  const w = start.w + sign.x * local.x * k, h = start.h + sign.y * local.y * k;
  const crossed = { x: opts.absolute && w < 0, y: opts.absolute && h < 0 };
  if (!crossed.x && !crossed.y) return { patch: resizeBox(start, t, handle, delta, opts), crossed };
  // El eje que manda con Mayús sale del gesto original: en la caja reflejada el recorrido es otro y la medida saltaría.
  const lead = Math.abs(w - start.w) / start.w >= Math.abs(h - start.h) / start.h ? "x" : "y";
  // La caja reflejada en su ancla, arrastrada desde el tirador contrario hasta el mismo punto.
  const shift = apply(m, { x: crossed.x && !opts.fromCenter ? -sign.x * start.w : 0, y: crossed.y && !opts.fromCenter ? -sign.y * start.h : 0 });
  const mirrored = apply(m, { x: crossed.x ? (sign.x * (w + start.w)) / k : local.x, y: crossed.y ? (sign.y * (h + start.h)) / k : local.y });
  const other = crossed.x ? MIRROR_X[handle] : handle;
  const patch = resizeBox({ ...start, x: start.x + shift.x, y: start.y + shift.y }, t, crossed.y ? MIRROR_Y[other] : other, mirrored, { ...opts, lead });
  // Con el ancla en el borde de inicio `resizeBox` no escribe la posición, pero aquí cambió respecto al original.
  const round = opts.round ?? Math.round;
  if (patch.x === undefined && shift.x !== 0) patch.x = round(start.x + shift.x);
  if (patch.y === undefined && shift.y !== 0) patch.y = round(start.y + shift.y);
  return { patch, crossed };
}

/**
 * Redimensiona desde una esquina local de un nodo girado/volteado dejando fija la esquina opuesta en el padre.
 * `delta` va en coordenadas del padre; `absolute` = el nodo se coloca con x/y (raíz o frame libre).
 * Envoltorio de `resizeBox` sin modificadores (spec 013), que siempre devuelve los dos ejes.
 */
export function resizeRotated(
  start: Box,
  t: TransformProps,
  corner: Corner,
  delta: { x: number; y: number },
  absolute: boolean,
): { x?: number; y?: number; width: number; height: number } {
  const r = resizeBox(start, t, corner, delta, { absolute });
  return { ...r, width: r.width ?? start.w, height: r.height ?? start.h };
}

/**
 * Factor de cada eje local de un nodo cuando su caja visual se estira con diag(sx, sy) en el mundo:
 * longitud del eje local estirado. `A` = matriz acumulada (ancestros · propia).
 */
export function localAxisScale(A: Mat2, sx: number, sy: number): { x: number; y: number } {
  return { x: Math.hypot(sx * A[0], sy * A[1]), y: Math.hypot(sx * A[2], sy * A[3]) };
}

/** Una capa de una selección múltiple al empezar a redimensionarla (spec 014 · D6). */
export interface GroupItem {
  /** Caja sin girar en coordenadas del padre. */
  box: Box;
  /** Centro visual en el mundo. */
  center: { x: number; y: number };
  /** Matriz acumulada en el mundo (ancestros · propia). */
  A: Mat2;
  /** Mundo → padre: inversa de la matriz de los ancestros. */
  toParent: Mat2;
  /** Se coloca con x/y (raíz o frame libre); en auto layout el flujo la coloca. */
  absolute: boolean;
}

/**
 * Nueva caja de una capa cuando la caja común pasa de `groupStart` a `groupEnd` (mundo). La rotación se conserva:
 * el tamaño sale del eje local estirado y el centro se mapea con el afín de la caja común.
 * Un eje cuyo factor local es exactamente 1 no se escribe (así no pasa a fijo un hug/fill que no se tocó).
 */
export function groupResizeRect(item: GroupItem, groupStart: Box, groupEnd: Box, round: (value: number) => number = Math.round, crossed = { x: false, y: false }): { x?: number; y?: number; width?: number; height?: number } {
  const sx = groupStart.w > 0 ? groupEnd.w / groupStart.w : 1;
  const sy = groupStart.h > 0 ? groupEnd.h / groupStart.h : 1;
  const f = localAxisScale(item.A, sx, sy);
  const { box } = item;
  const out: { x?: number; y?: number; width?: number; height?: number } = {};
  const width = f.x === 1 ? box.w : Math.max(1, round(box.w * f.x));
  const height = f.y === 1 ? box.h : Math.max(1, round(box.h * f.y));
  if (f.x !== 1) out.width = width;
  if (f.y !== 1) out.height = height;
  if (!item.absolute) return out;
  // Al cruzar el borde opuesto el orden se invierte: lo que estaba a la izquierda queda a la derecha.
  const across = (at: number, size: number, flipped: boolean) => (flipped ? size - at : at);
  const cx = groupEnd.x + across((item.center.x - groupStart.x) * sx, groupEnd.w, crossed.x);
  const cy = groupEnd.y + across((item.center.y - groupStart.y) * sy, groupEnd.h, crossed.y);
  const d = apply(item.toParent, { x: cx - item.center.x, y: cy - item.center.y });
  if (d.x !== 0 || width !== box.w) out.x = round(box.x + d.x + (box.w - width) / 2);
  if (d.y !== 0 || height !== box.h) out.y = round(box.y + d.y + (box.h - height) / 2);
  return out;
}
