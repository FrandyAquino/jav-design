import { snapMove, type SnapTargets, type WorldGuide, type WorldRect } from "./snap.ts";

/**
 * Espaciado inteligente (Sprint 6 · C): al mover, imanta a una distribución equidistante con los hermanos de la
 * misma fila (horizontal) o columna (vertical) y devuelve las separaciones iguales para dibujarlas. Puro y
 * determinista: mismo resultado para la misma entrada; sin bucles que dependan del resultado.
 */

type Axis = "x" | "y";

/** Separación medida en el mundo: segmento de `from` a `to` en `axis`, a la altura `cross` del otro eje. */
export interface WorldGap {
  axis: Axis;
  from: number;
  to: number;
  cross: number;
}

/** Hermanos que se miran como mucho (los más cercanos a la caja): evita un coste cuadrático grande en páginas llenas. */
export const MAX_SPACING_PEERS = 60;
/** Diferencia en px del mundo por debajo de la cual dos separaciones se consideran iguales al dibujarlas. */
const SAME_GAP = 0.5;

const start = (r: WorldRect, a: Axis) => (a === "x" ? r.x : r.y);
const size = (r: WorldRect, a: Axis) => (a === "x" ? r.w : r.h);
const end = (r: WorldRect, a: Axis) => start(r, a) + size(r, a);
const other = (a: Axis): Axis => (a === "x" ? "y" : "x");

/** Solape en el eje cruzado (> 0 si comparten fila o columna). */
function crossOverlap(a: WorldRect, b: WorldRect, axis: Axis): number {
  const c = other(axis);
  return Math.min(end(a, c), end(b, c)) - Math.max(start(a, c), start(b, c));
}

/** Centro del solape cruzado: altura a la que se dibuja la separación. */
function crossMid(a: WorldRect, b: WorldRect, axis: Axis): number {
  const c = other(axis);
  return (Math.max(start(a, c), start(b, c)) + Math.min(end(a, c), end(b, c))) / 2;
}

interface Candidate {
  /** Inicio de la caja en `axis` que deja las separaciones iguales. */
  pos: number;
  gap: number;
}

/**
 * Posiciones candidatas en un eje para una caja de tamaño `len` entre los hermanos `row` (ya en su fila, ordenados
 * por inicio): en medio de dos vecinos, o a continuación / antes de un par con la misma separación.
 */
function candidates(row: WorldRect[], len: number, axis: Axis): Candidate[] {
  const out: Candidate[] = [];
  for (let i = 0; i + 1 < row.length; i++) {
    const a = row[i]!;
    const b = row[i + 1]!;
    const free = start(b, axis) - end(a, axis);
    if (free <= 0) continue;
    // Entre a y b: la misma separación a cada lado.
    const between = (free - len) / 2;
    if (between > 0) out.push({ pos: end(a, axis) + between, gap: between });
    // Detrás de b o delante de a, con la separación del par.
    out.push({ pos: end(b, axis) + free, gap: free });
    out.push({ pos: start(a, axis) - free - len, gap: free });
  }
  return out;
}

/** La caja en `pos` no pisa a ningún hermano de la fila (ni queda a menos de 0 de él). */
function fits(row: WorldRect[], pos: number, len: number, axis: Axis): boolean {
  return row.every((r) => end(r, axis) <= pos + 1e-6 || start(r, axis) >= pos + len - 1e-6);
}

/**
 * Hermanos en la fila de `box` según `axis`, sin solapes entre ellos en ese eje, ordenados por inicio y luego por
 * tamaño (orden total: el resultado no depende del orden de entrada).
 */
function rowOf(box: WorldRect, peers: readonly WorldRect[], axis: Axis): WorldRect[] {
  return peers
    .filter((p) => crossOverlap(p, box, axis) > 0 && size(p, axis) > 0)
    .sort((p, q) => start(p, axis) - start(q, axis) || end(p, axis) - end(q, axis) || start(p, other(axis)) - start(q, other(axis)));
}

/**
 * Imán de distribución en un eje: el candidato válido más cercano dentro de `limit` (px del mundo). Devuelve el
 * desplazamiento extra y las separaciones iguales a dibujar (las de la caja y las de los pares de la fila que miden
 * lo mismo). `null` si nada encaja.
 */
export function spacingSnapAxis(box: WorldRect, peers: readonly WorldRect[], axis: Axis, limit: number): { delta: number; gaps: WorldGap[] } | null {
  const row = rowOf(box, peers, axis);
  if (row.length < 2) return null;
  const len = size(box, axis);
  let best: Candidate | null = null;
  for (const c of candidates(row, len, axis)) {
    const d = c.pos - start(box, axis);
    if (Math.abs(d) > limit || !fits(row, c.pos, len, axis)) continue;
    // Empate: gana el primero (orden de la fila); así el resultado es estable.
    if (!best || Math.abs(d) < Math.abs(best.pos - start(box, axis)) - 1e-9) best = c;
  }
  if (!best) return null;
  const delta = best.pos - start(box, axis);
  const placed: WorldRect = axis === "x" ? { ...box, x: best.pos } : { ...box, y: best.pos };
  const all = [...row, placed].sort((p, q) => start(p, axis) - start(q, axis));
  const gaps: WorldGap[] = [];
  for (let i = 0; i + 1 < all.length; i++) {
    const a = all[i]!;
    const b = all[i + 1]!;
    const g = start(b, axis) - end(a, axis);
    if (Math.abs(g - best.gap) <= SAME_GAP && (a === placed || b === placed || crossOverlap(a, b, axis) > 0)) {
      gaps.push({ axis, from: end(a, axis), to: start(b, axis), cross: crossMid(a, b, axis) });
    }
  }
  return { delta, gaps };
}

/** Los `MAX_SPACING_PEERS` hermanos más cercanos al centro de la caja (orden estable). */
export function nearestPeers(box: WorldRect, peers: readonly WorldRect[]): WorldRect[] {
  if (peers.length <= MAX_SPACING_PEERS) return [...peers];
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const dist = (r: WorldRect) => Math.hypot(r.x + r.w / 2 - cx, r.y + r.h / 2 - cy);
  return peers
    .map((r, i) => ({ r, i, d: dist(r) }))
    .sort((a, b) => a.d - b.d || a.i - b.i)
    .slice(0, MAX_SPACING_PEERS)
    .map((x) => x.r);
}

/**
 * Mover con imanes de alineación (`snapMove`) y de espaciado. Por eje gana el que menos corrige; a igualdad, la
 * alineación. `round` redondea el desplazamiento final (entero con ajuste a píxeles).
 */
export function smartMove(
  box: WorldRect,
  dx: number,
  dy: number,
  targets: SnapTargets | null,
  peers: readonly WorldRect[],
  limit: number,
  round: (v: number) => number = Math.round,
): { dx: number; dy: number; guides: WorldGuide[]; gaps: WorldGap[] } {
  const align = targets ? snapMove(box, dx, dy, targets, limit, (v) => v) : { dx, dy, guides: [] as WorldGuide[] };
  const moved: WorldRect = { x: box.x + dx, y: box.y + dy, w: box.w, h: box.h };
  const near = nearestPeers(moved, peers);
  const sx = spacingSnapAxis(moved, near, "x", limit);
  const sy = spacingSnapAxis(moved, near, "y", limit);
  // Una guía vertical (w = 0) es un imán en x; una horizontal, en y.
  const hitX = align.guides.some((g) => g.w === 0);
  const hitY = align.guides.some((g) => g.h === 0 && g.w !== 0);
  const useX = !!sx && (!hitX || Math.abs(sx.delta) < Math.abs(align.dx - dx) - 1e-9);
  const useY = !!sy && (!hitY || Math.abs(sy.delta) < Math.abs(align.dy - dy) - 1e-9);
  const ndx = useX ? dx + sx!.delta : align.dx;
  const ndy = useY ? dy + sy!.delta : align.dy;
  // Las guías de alineación del eje que ganó el espaciado ya no valen.
  const guides = align.guides.filter((g) => (g.w === 0 ? !useX : !useY));
  const gaps = [...(useX ? sx!.gaps : []), ...(useY ? sy!.gaps : [])];
  return { dx: round(ndx), dy: round(ndy), guides, gaps };
}
