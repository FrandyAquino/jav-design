// Tinta, láser y foco de la presentación (spec 036 · D6). Todo es efímero y en coordenadas del mundo de la página:
// nada de esto genera ops ni sale del editor.

export interface InkStroke {
  id: number;
  slideId: string;
  /** Grosor en mundo, fijado al empezar el trazo. */
  width: number;
  /** Puntos planos x0, y0, x1, y1… en mundo. */
  points: number[];
}

export const INK_LIMITS = { strokesPerSlide: 100, pointsPerStroke: 4000, totalPoints: 40000 } as const;

// Fuera de este margen un número ya no es una coordenada útil y String() empezaría a escribir exponentes.
const MAX_COORD = 1e9;

const pointCount = (stroke: InkStroke): number => stroke.points.length >> 1;

export function totalInkPoints(strokes: readonly InkStroke[]): number {
  let total = 0;
  for (const s of strokes) total += pointCount(s);
  return total;
}

export function canStartStroke(strokes: readonly InkStroke[], slideId: string): boolean {
  let onSlide = 0;
  for (const s of strokes) if (s.slideId === slideId) onSlide++;
  return onSlide < INK_LIMITS.strokesPerSlide && totalInkPoints(strokes) < INK_LIMITS.totalPoints;
}

const usable = (v: number): boolean => Number.isFinite(v) && Math.abs(v) <= MAX_COORD;

/**
 * Añade `p` si se aleja al menos `minDist` (mundo) del último punto. `total` = puntos de toda la sesión, este trazo
 * incluido. «same» = el punto no añade nada (cerca o no finito); «full» = un tope impide seguir este trazo.
 */
export function appendPoint(
  stroke: InkStroke,
  p: { x: number; y: number },
  minDist: number,
  total: number,
): InkStroke | "full" | "same" {
  if (!usable(p.x) || !usable(p.y)) return "same";
  const n = stroke.points.length;
  if (n >= 2) {
    const dx = p.x - stroke.points[n - 2]!;
    const dy = p.y - stroke.points[n - 1]!;
    const min = Number.isFinite(minDist) && minDist > 0 ? minDist : 0;
    if (dx * dx + dy * dy < min * min || (dx === 0 && dy === 0)) return "same";
  }
  if (pointCount(stroke) >= INK_LIMITS.pointsPerStroke || total >= INK_LIMITS.totalPoints) return "full";
  return { ...stroke, points: [...stroke.points, p.x, p.y] };
}

// Dos decimales bastan en mundo y dan siempre el mismo texto para el mismo valor (sin «-0» ni exponentes).
function num(v: number): string {
  const r = Math.round(v * 100) / 100;
  return r === 0 ? "0" : String(r);
}

/** Atributo `d` de SVG. Un trazo de un solo punto repite el punto para que el remate redondo pinte un círculo. */
export function strokePath(stroke: InkStroke): string {
  const parts: string[] = [];
  const pts = stroke.points;
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const x = pts[i]!;
    const y = pts[i + 1]!;
    if (!usable(x) || !usable(y)) continue;
    parts.push(`${num(x)} ${num(y)}`);
  }
  if (parts.length === 0) return "";
  if (parts.length === 1) parts.push(parts[0]!);
  return `M ${parts[0]} L ${parts.slice(1).join(" ")}`;
}

export function clearSlide(strokes: readonly InkStroke[], slideId: string): InkStroke[] {
  return strokes.filter((s) => s.slideId !== slideId);
}

/** Quita la tinta de diapositivas que ya no existen (borradas u ocultas durante la presentación). */
export function keepSlides(strokes: readonly InkStroke[], slideIds: ReadonlySet<string>): InkStroke[] {
  return strokes.filter((s) => slideIds.has(s.slideId));
}

export interface LaserPoint {
  x: number;
  y: number;
  t: number;
}

export const LASER_TRAIL_MS = 250;
export const LASER_IDLE_MS = 2000;
// A 120 Hz, 250 ms son ~30 puntos: el tope solo protege de relojes raros o eventos duplicados.
const MAX_TRAIL = 64;

/** El último punto es el del láser; los anteriores, su estela. Con movimiento reducido no hay estela. */
export function pushLaser(trail: readonly LaserPoint[], p: LaserPoint, reduced: boolean): LaserPoint[] {
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.t)) return [...trail];
  if (reduced) return [p];
  const from = p.t - LASER_TRAIL_MS;
  const kept = trail.filter((q) => q.t >= from && q.t <= p.t);
  kept.push(p);
  return kept.length > MAX_TRAIL ? kept.slice(kept.length - MAX_TRAIL) : kept;
}

/** Quita la estela vieja; el punto del láser se queda hasta `LASER_IDLE_MS` quieto. */
export function trimLaser(trail: readonly LaserPoint[], now: number, reduced: boolean): LaserPoint[] {
  const last = trail[trail.length - 1];
  if (!last || now - last.t > LASER_IDLE_MS) return [];
  if (reduced) return [last];
  const from = now - LASER_TRAIL_MS;
  const kept = trail.filter((q, i) => i === trail.length - 1 || q.t >= from);
  return kept.length === trail.length ? [...trail] : kept;
}

/** Radio del foco: 12 % del lado menor de lo visible, en mundo (igual en las dos ventanas). */
export function spotlightRadius(view: { w: number; h: number }): number {
  const side = Math.min(view.w, view.h);
  return Number.isFinite(side) && side > 0 ? side * 0.12 : 0;
}
