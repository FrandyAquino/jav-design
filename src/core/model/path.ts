import type { NodeProps, PathPoint, SubPath } from "./types.ts";

/**
 * Geometría de trazados (spec 020 · D2). Todo segmento es una cúbica: una recta tiene `c1 = p0` y
 * `c2 = p1`. Puro y sin dependencias fuera de `types.ts`: lo comparten servidor, editor y exportación.
 */

export type Vec = { x: number; y: number };

export interface Segment {
  p0: Vec;
  c1: Vec;
  c2: Vec;
  p1: Vec;
  /** Índice del subtrayecto. */
  sub: number;
  /** Índice del punto de inicio; el de cierre lleva el del último punto. */
  index: number;
}

export interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface NearestHit {
  sub: number;
  index: number;
  t: number;
  point: Vec;
  dist: number;
}

/** Límites de `parsePathData`; por defecto los de la spec (D1). */
export interface ParseLimits {
  maxLength?: number;
  maxPoints?: number;
  maxSubpaths?: number;
}

/** Alfabeto de `pathD`: lo único que llega a `clip-path: path()` y al atributo `d` (contrato de seguridad). */
export const PATH_D_SAFE = /^[MLCZ0-9 .\-]*$/;

const DEFAULT_LIMITS: Required<ParseLimits> = { maxLength: 200_000, maxPoints: 5000, maxSubpaths: 100 };
const EPS = 1e-12;
const SMOOTH_TOLERANCE = (0.5 * Math.PI) / 180;
const SAMPLES_PER_SEGMENT = 16;
const MAX_FLATTEN_DEPTH = 16;
/** Tope de `fmt`: por debajo de 1e21 `toFixed` nunca usa exponente. */
const MAX_FMT = 1e15;

// ---------------------------------------------------------------------------
// Segmentos y béziers

const add = (a: Vec, h: [number, number] | undefined): Vec => (h ? { x: a.x + h[0], y: a.y + h[1] } : { x: a.x, y: a.y });
const lerp = (a: Vec, b: Vec, t: number): Vec => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const hasHandle = (h: [number, number] | undefined): h is [number, number] => !!h && (h[0] !== 0 || h[1] !== 0);

function segmentBetween(a: PathPoint, b: PathPoint, sub: number, index: number): Segment {
  return { p0: { x: a.x, y: a.y }, c1: add(a, a.out), c2: add(b, b.in), p1: { x: b.x, y: b.y }, sub, index };
}

/** Segmentos de un subtrayecto, incluido el de cierre si `closed`. */
export function segmentsOf(sub: SubPath, subIndex: number): Segment[] {
  const pts = sub.points;
  const out: Segment[] = [];
  for (let i = 0; i + 1 < pts.length; i++) out.push(segmentBetween(pts[i]!, pts[i + 1]!, subIndex, i));
  if (sub.closed && pts.length > 1) out.push(segmentBetween(pts[pts.length - 1]!, pts[0]!, subIndex, pts.length - 1));
  return out;
}

/** Recta: sin manejadores (los de control coinciden con los extremos). */
export function isStraight(s: Segment): boolean {
  return s.c1.x === s.p0.x && s.c1.y === s.p0.y && s.c2.x === s.p1.x && s.c2.y === s.p1.y;
}

export function cubicAt(s: Segment, t: number): Vec {
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return {
    x: a * s.p0.x + b * s.c1.x + c * s.c2.x + d * s.p1.x,
    y: a * s.p0.y + b * s.c1.y + c * s.c2.y + d * s.p1.y,
  };
}

function derivative(s: Segment, t: number): Vec {
  const u = 1 - t;
  const a = 3 * u * u, b = 6 * u * t, c = 3 * t * t;
  return {
    x: a * (s.c1.x - s.p0.x) + b * (s.c2.x - s.c1.x) + c * (s.p1.x - s.c2.x),
    y: a * (s.c1.y - s.p0.y) + b * (s.c2.y - s.c1.y) + c * (s.p1.y - s.c2.y),
  };
}

function secondDerivative(s: Segment, t: number): Vec {
  const u = 1 - t;
  return {
    x: 6 * u * (s.c2.x - 2 * s.c1.x + s.p0.x) + 6 * t * (s.p1.x - 2 * s.c2.x + s.c1.x),
    y: 6 * u * (s.c2.y - 2 * s.c1.y + s.p0.y) + 6 * t * (s.p1.y - 2 * s.c2.y + s.c1.y),
  };
}

/**
 * Dirección de la curva en `t` (derivada, sin normalizar). Si la derivada se anula (manejador nulo en un
 * extremo), usa la dirección hacia el siguiente punto de control distinto, y si todo coincide, (0, 0).
 */
export function tangentAt(s: Segment, t: number): Vec {
  const d = derivative(s, t);
  if (Math.hypot(d.x, d.y) > EPS) return d;
  const chain = t < 0.5 ? [s.p0, s.c1, s.c2, s.p1] : [s.p1, s.c2, s.c1, s.p0];
  const from = chain[0]!;
  for (let i = 1; i < chain.length; i++) {
    const p = chain[i]!;
    const v = { x: p.x - from.x, y: p.y - from.y };
    if (Math.hypot(v.x, v.y) > EPS) return t < 0.5 ? v : { x: -v.x, y: -v.y };
  }
  return { x: 0, y: 0 };
}

/** Parte la cúbica en `t` (de Casteljau). Las dos mitades conservan `sub` e `index`. */
export function splitCubic(s: Segment, t: number): [Segment, Segment] {
  const a = lerp(s.p0, s.c1, t), b = lerp(s.c1, s.c2, t), c = lerp(s.c2, s.p1, t);
  const d = lerp(a, b, t), e = lerp(b, c, t);
  const m = lerp(d, e, t);
  return [
    { p0: { ...s.p0 }, c1: a, c2: d, p1: m, sub: s.sub, index: s.index },
    { p0: { ...m }, c1: e, c2: c, p1: { ...s.p1 }, sub: s.sub, index: s.index },
  ];
}

/** Tramo de la cúbica entre `t0` y `t1` (con `t0 > t1` sale invertido). */
export function subCubic(s: Segment, t0: number, t1: number): Segment {
  if (t0 > t1) {
    const r = subCubic(s, t1, t0);
    return { ...r, p0: r.p1, c1: r.c2, c2: r.c1, p1: r.p0 };
  }
  const right = t1 >= 1 ? s : splitCubic(s, t1)[0];
  if (t0 <= 0) return right;
  const local = t1 <= 0 ? 0 : t0 / t1;
  const piece = splitCubic(right, local)[1];
  // Extremos exactos: evita restos de coma flotante en los puntos que comparten tramos vecinos.
  if (t1 >= 1) piece.p1 = { ...s.p1 };
  return piece;
}

/** Raíces en [0, 1] de a·t² + b·t + c. */
function quadRoots(a: number, b: number, c: number): number[] {
  const out: number[] = [];
  if (Math.abs(a) < EPS) {
    if (Math.abs(b) > EPS) out.push(-c / b);
  } else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      out.push((-b + sq) / (2 * a), (-b - sq) / (2 * a));
    }
  }
  return out.filter((t) => t > 0 && t < 1);
}

function axisExtrema(p0: number, c1: number, c2: number, p1: number): number[] {
  // B'(t)/3 = a·t² + b·t + c
  const a = -p0 + 3 * c1 - 3 * c2 + p1;
  const b = 2 * (p0 - 2 * c1 + c2);
  const c = c1 - p0;
  return quadRoots(a, b, c);
}

/** Caja exacta de la cúbica: extremos y raíces de la derivada en cada eje. */
export function cubicBounds(s: Segment): Bounds {
  let minX = Math.min(s.p0.x, s.p1.x), maxX = Math.max(s.p0.x, s.p1.x);
  let minY = Math.min(s.p0.y, s.p1.y), maxY = Math.max(s.p0.y, s.p1.y);
  for (const t of axisExtrema(s.p0.x, s.c1.x, s.c2.x, s.p1.x)) {
    const x = cubicAt(s, t).x;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
  }
  for (const t of axisExtrema(s.p0.y, s.c1.y, s.c2.y, s.p1.y)) {
    const y = cubicAt(s, t).y;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** Límites de todos los subtrayectos (curvas incluidas); `null` si no hay puntos. */
export function pathBounds(paths: readonly SubPath[]): Bounds | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const grow = (b: Bounds) => {
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.w > maxX) maxX = b.x + b.w;
    if (b.y + b.h > maxY) maxY = b.y + b.h;
  };
  paths.forEach((sub, i) => {
    for (const p of sub.points) grow({ x: p.x, y: p.y, w: 0, h: 0 });
    for (const s of segmentsOf(sub, i)) if (!isStraight(s)) grow(cubicBounds(s));
  });
  if (minX === Infinity) return null;
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

// ---------------------------------------------------------------------------
// Punto más cercano y aplanado

const dist2 = (a: Vec, b: Vec): number => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

/** Caja del polígono de control: contiene la curva y es barata para descartar segmentos lejanos. */
function hullFar(s: Segment, p: Vec, maxDist: number): boolean {
  const xs = [s.p0.x, s.c1.x, s.c2.x, s.p1.x], ys = [s.p0.y, s.c1.y, s.c2.y, s.p1.y];
  return (
    p.x < Math.min(...xs) - maxDist || p.x > Math.max(...xs) + maxDist ||
    p.y < Math.min(...ys) - maxDist || p.y > Math.max(...ys) + maxDist
  );
}

function nearestOnSegment(s: Segment, p: Vec): { t: number; point: Vec; d2: number } {
  let bestT = 0, bestD = dist2(s.p0, p);
  for (let i = 1; i <= SAMPLES_PER_SEGMENT; i++) {
    const t = i / SAMPLES_PER_SEGMENT;
    const d = dist2(cubicAt(s, t), p);
    if (d < bestD) { bestD = d; bestT = t; }
  }
  // Newton sobre f(t) = |B(t) − p|²; se queda con el mejor valor visto.
  let t = bestT;
  for (let k = 0; k < 6; k++) {
    const b = cubicAt(s, t), d1 = derivative(s, t), d2v = secondDerivative(s, t);
    const rx = b.x - p.x, ry = b.y - p.y;
    const f1 = rx * d1.x + ry * d1.y;
    const f2 = d1.x * d1.x + d1.y * d1.y + rx * d2v.x + ry * d2v.y;
    if (Math.abs(f2) < EPS) break;
    const next = Math.min(1, Math.max(0, t - f1 / f2));
    const dn = dist2(cubicAt(s, next), p);
    if (dn < bestD) { bestD = dn; bestT = next; }
    if (Math.abs(next - t) < 1e-9) break;
    t = next;
  }
  return { t: bestT, point: cubicAt(s, bestT), d2: bestD };
}

/** Punto del trazado más cercano a `p` a una distancia ≤ `maxDist` (o `null`). */
export function nearestOnPath(paths: readonly SubPath[], p: Vec, maxDist: number): NearestHit | null {
  let best: NearestHit | null = null;
  paths.forEach((sub, i) => {
    for (const s of segmentsOf(sub, i)) {
      if (hullFar(s, p, maxDist)) continue;
      const hit = nearestOnSegment(s, p);
      const dist = Math.sqrt(hit.d2);
      if (dist <= maxDist && (!best || dist < best.dist)) best = { sub: s.sub, index: s.index, t: hit.t, point: hit.point, dist };
    }
  });
  return best;
}

function distToLine(p: Vec, a: Vec, b: Vec): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < EPS) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / len;
}

/**
 * Polilínea de la cúbica con error ≤ `tolerance` (subdivisión adaptativa por planitud). Cada vértice lleva
 * su `t` en el segmento original (las booleanas lo usan para reconstruir las curvas). Recta = 2 vértices.
 */
export function flattenCubic(s: Segment, tolerance: number): { p: Vec; t: number }[] {
  const tol = tolerance > 0 ? tolerance : 0.25;
  const out: { p: Vec; t: number }[] = [{ p: { ...s.p0 }, t: 0 }];
  const walk = (seg: Segment, t0: number, t1: number, depth: number) => {
    // El polígono de control acota la curva: si sus manejadores están cerca de la cuerda, la cuerda vale.
    const flat = Math.max(distToLine(seg.c1, seg.p0, seg.p1), distToLine(seg.c2, seg.p0, seg.p1));
    if (flat <= tol || depth >= MAX_FLATTEN_DEPTH) {
      out.push({ p: t1 === 1 ? { ...s.p1 } : { ...seg.p1 }, t: t1 });
      return;
    }
    const [a, b] = splitCubic(seg, 0.5);
    const tm = (t0 + t1) / 2;
    walk(a, t0, tm, depth + 1);
    walk(b, tm, t1, depth + 1);
  };
  walk(s, 0, 1, 0);
  return out;
}

// ---------------------------------------------------------------------------
// viewBox → caja

type ViewBoxNode = Pick<NodeProps, "viewBox" | "width" | "height">;

function viewBoxScale(node: ViewBoxNode): { minX: number; minY: number; sx: number; sy: number } {
  const vb = node.viewBox;
  if (!vb) return { minX: 0, minY: 0, sx: 1, sy: 1 };
  const [minX, minY, vw, vh] = vb;
  const w = typeof node.width === "number" ? node.width : vw;
  const h = typeof node.height === "number" ? node.height : vh;
  // Un eje de tamaño 0 (línea horizontal o vertical) solo se desplaza: no hay nada que escalar.
  return { minX, minY, sx: vw > 0 ? w / vw : 1, sy: vh > 0 ? h / vh : 1 };
}

/** `viewBox` → px de la caja: `(p − min) · tamaño / tamaño del viewBox`. Sin `viewBox`, identidad. */
export function viewBoxMap(node: ViewBoxNode): (p: Vec) => Vec {
  const { minX, minY, sx, sy } = viewBoxScale(node);
  return (p) => ({ x: (p.x - minX) * sx, y: (p.y - minY) * sy });
}

/** Inversa de `viewBoxMap`: px de la caja → coordenadas de `viewBox`. */
export function viewBoxUnmap(node: ViewBoxNode): (p: Vec) => Vec {
  const { minX, minY, sx, sy } = viewBoxScale(node);
  return (p) => ({ x: p.x / (sx || 1) + minX, y: p.y / (sy || 1) + minY });
}

// ---------------------------------------------------------------------------
// Salida: `d` de SVG

/** Número con ≤ 2 decimales, sin exponente ni `-0`; lo no finito → 0. */
export function fmt(v: number): string {
  if (!Number.isFinite(v)) return "0";
  const r = Math.round(Math.max(-MAX_FMT, Math.min(MAX_FMT, v)) * 100) / 100;
  if (r === 0) return "0";
  let s = r.toFixed(2);
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s;
}

const pair = (p: Vec): string => `${fmt(p.x)} ${fmt(p.y)}`;

/**
 * `d` de SVG con `M`, `L` (sin manejadores), `C` y `Z`. `map` lleva cada punto (y cada punto de control
 * absoluto) a otro sistema, p. ej. `viewBoxMap(node)`. La salida cumple `PATH_D_SAFE`.
 */
export function pathD(paths: readonly SubPath[], map?: (p: Vec) => Vec): string {
  const m = map ?? ((p: Vec) => p);
  const parts: string[] = [];
  const seg = (a: PathPoint, b: PathPoint) => {
    if (!hasHandle(a.out) && !hasHandle(b.in)) parts.push(`L${pair(m(b))}`);
    else parts.push(`C${pair(m(add(a, a.out)))} ${pair(m(add(b, b.in)))} ${pair(m(b))}`);
  };
  for (const sub of paths) {
    const pts = sub.points;
    if (!pts.length) continue;
    parts.push(`M${pair(m(pts[0]!))}`);
    for (let i = 1; i < pts.length; i++) seg(pts[i - 1]!, pts[i]!);
    if (sub.closed) {
      const last = pts[pts.length - 1]!, first = pts[0]!;
      // El cierre recto lo dibuja `Z`; uno curvo necesita su `C` hasta el primer punto.
      if (pts.length > 1 && (hasHandle(last.out) || hasHandle(first.in))) seg(last, first);
      parts.push("Z");
    }
  }
  return parts.join(" ");
}

/** Redondea coordenadas y manejadores a 2 decimales; los manejadores que quedan en [0, 0] se quitan. */
export function roundTo2(paths: readonly SubPath[]): SubPath[] {
  const r = (v: number) => Math.round(v * 100) / 100 || 0;
  const h = (v: [number, number] | undefined): [number, number] | undefined => {
    if (!v) return undefined;
    const out: [number, number] = [r(v[0]), r(v[1])];
    return hasHandle(out) ? out : undefined;
  };
  return paths.map((sub) => {
    const points = sub.points.map((p) => {
      const q: PathPoint = { x: r(p.x), y: r(p.y) };
      const hin = h(p.in), hout = h(p.out);
      if (hin) q.in = hin;
      if (hout) q.out = hout;
      if (p.type) q.type = p.type;
      return q;
    });
    return sub.closed ? { points, closed: true } : { points };
  });
}

// ---------------------------------------------------------------------------
// Entrada: `d` de SVG → subtrayectos

class PathDataError extends Error {}

const fail = (pos: number, msg: string): never => {
  throw new PathDataError(`SVG inválido en la posición ${pos + 1}: ${msg}`);
};

const COMMANDS = "MmLlHhVvCcSsQqTtAaZz";
const isDigit = (c: string | undefined): boolean => c !== undefined && c >= "0" && c <= "9";
const isSpace = (c: string | undefined): boolean => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f";
const isLetter = (c: string | undefined): boolean => c !== undefined && ((c >= "a" && c <= "z") || (c >= "A" && c <= "Z"));
const isNumberStart = (c: string | undefined): boolean => isDigit(c) || c === "-" || c === "+" || c === ".";

/** Arco SVG (parametrización por extremos, SVG 1.1 F.6.5) → cúbicas de ≤ 90°. `null` = recta (radio 0). */
function arcToCubics(
  x1: number, y1: number, rxIn: number, ryIn: number, phiDeg: number,
  large: boolean, sweep: boolean, x2: number, y2: number,
): [Vec, Vec, Vec][] | null {
  let rx = Math.abs(rxIn), ry = Math.abs(ryIn);
  if (rx < EPS || ry < EPS) return null;
  const phi = (((phiDeg % 360) + 360) % 360) * (Math.PI / 180);
  const cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const xp = cos * dx + sin * dy, yp = -sin * dx + cos * dy;
  const lambda = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (lambda > 1) {
    const k = Math.sqrt(lambda);
    rx *= k;
    ry *= k;
  }
  const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
  const den = rx * rx * yp * yp + ry * ry * xp * xp;
  const coef = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, den > 0 ? num / den : 0));
  const cxp = (coef * rx * yp) / ry, cyp = (-coef * ry * xp) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const angle = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const ux = (xp - cxp) / rx, uy = (yp - cyp) / ry;
  const vx = (-xp - cxp) / rx, vy = (-yp - cyp) / ry;
  const theta1 = angle(1, 0, ux, uy);
  let delta = angle(ux, uy, vx, vy);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9));
  const step = delta / n;
  const k = (4 / 3) * Math.tan(step / 4);
  const toWorld = (x: number, y: number): Vec => ({ x: cx + cos * rx * x - sin * ry * y, y: cy + sin * rx * x + cos * ry * y });
  const out: [Vec, Vec, Vec][] = [];
  for (let i = 0; i < n; i++) {
    const a1 = theta1 + i * step, a2 = a1 + step;
    const c1a = Math.cos(a1), s1a = Math.sin(a1), c2a = Math.cos(a2), s2a = Math.sin(a2);
    const end = i === n - 1 ? { x: x2, y: y2 } : toWorld(c2a, s2a);
    out.push([toWorld(c1a - k * s1a, s1a + k * c1a), toWorld(c2a + k * s2a, s2a - k * c2a), end]);
  }
  return out;
}

function relHandle(from: Vec, to: Vec): [number, number] | undefined {
  const h: [number, number] = [to.x - from.x, to.y - from.y];
  return Math.abs(h[0]) > EPS || Math.abs(h[1]) > EPS ? h : undefined;
}

/** Marca `smooth` los puntos cuyos manejadores son colineales y opuestos (±0.5°). */
function inferSmooth(paths: SubPath[]): void {
  for (const sub of paths) {
    for (const p of sub.points) {
      if (!hasHandle(p.in) || !hasHandle(p.out)) continue;
      const ax = -p.in[0], ay = -p.in[1], bx = p.out[0], by = p.out[1];
      const ang = Math.atan2(Math.abs(ax * by - ay * bx), ax * bx + ay * by);
      if (ang <= SMOOTH_TOLERANCE) p.type = "smooth";
    }
  }
}

/**
 * Atributo `d` de SVG → subtrayectos (todos los comandos, absolutos y relativos). `Q`/`T` pasan a cúbicas
 * exactas y `A` a cúbicas de ≤ 90°. Lineal y sin expresiones regulares. Errores en español con la
 * posición (1 = primer carácter). Topes de longitud, puntos y subtrayectos para no gastar trabajo en
 * entradas que el esquema rechazaría igualmente.
 */
export function parsePathData(d: string, limits: ParseLimits = {}): SubPath[] {
  const lim = { ...DEFAULT_LIMITS, ...limits };
  if (d.length > lim.maxLength) {
    throw new PathDataError(`SVG inválido: el trazado tiene ${d.length} caracteres (máximo ${lim.maxLength})`);
  }
  const s = d;
  const len = s.length;
  let i = 0;

  const skipSep = () => {
    while (i < len && isSpace(s[i])) i++;
    if (s[i] === ",") {
      i++;
      while (i < len && isSpace(s[i])) i++;
    }
  };
  const skipSpace = () => {
    while (i < len && (isSpace(s[i]) || s[i] === ",")) i++;
  };
  const number = (): number => {
    const start = i;
    if (s[i] === "+" || s[i] === "-") i++;
    let digits = 0;
    while (isDigit(s[i])) { i++; digits++; }
    if (s[i] === ".") {
      i++;
      while (isDigit(s[i])) { i++; digits++; }
    }
    if (digits === 0) {
      i = start;
      return fail(start, "se esperaba un número");
    }
    if (s[i] === "e" || s[i] === "E") {
      let j = i + 1;
      if (s[j] === "+" || s[j] === "-") j++;
      if (isDigit(s[j])) {
        while (isDigit(s[j])) j++;
        i = j;
      }
    }
    const v = Number(s.slice(start, i));
    if (!Number.isFinite(v)) fail(start, "número fuera de rango");
    skipSep();
    return v;
  };
  const flag = (): boolean => {
    const c = s[i];
    if (c !== "0" && c !== "1") return fail(i, "se esperaba una bandera de arco (0 o 1)");
    i++;
    skipSep();
    return c === "1";
  };

  const subs: SubPath[] = [];
  let cur: SubPath | null = null;
  let pointCount = 0;
  let cx = 0, cy = 0, startX = 0, startY = 0;
  // Último punto de control de C/S y de Q/T, para reflejarlo en S y T.
  let lastCubic: Vec | null = null, lastQuad: Vec | null = null;

  const countPoint = (pos: number) => {
    if (++pointCount > lim.maxPoints) fail(pos, `más de ${lim.maxPoints} puntos en el trazado`);
  };
  const moveTo = (x: number, y: number, pos: number) => {
    if (subs.length >= lim.maxSubpaths) fail(pos, `más de ${lim.maxSubpaths} subtrayectos`);
    countPoint(pos);
    cur = { points: [{ x, y }] };
    subs.push(cur);
    cx = startX = x;
    cy = startY = y;
  };
  /** Tras `Z`, un comando de dibujo sin `M` empieza un subtrayecto nuevo en el punto inicial. */
  const ensure = (pos: number): SubPath => {
    if (!cur) moveTo(cx, cy, pos);
    return cur!;
  };
  const lineTo = (x: number, y: number, pos: number) => {
    const sub = ensure(pos);
    countPoint(pos);
    sub.points.push({ x, y });
    cx = x;
    cy = y;
  };
  const cubicTo = (c1: Vec, c2: Vec, x: number, y: number, pos: number) => {
    const sub = ensure(pos);
    const prev = sub.points[sub.points.length - 1]!;
    const out = relHandle(prev, c1);
    if (out) prev.out = out;
    else delete prev.out;
    countPoint(pos);
    const p: PathPoint = { x, y };
    const hin = relHandle(p, c2);
    if (hin) p.in = hin;
    sub.points.push(p);
    cx = x;
    cy = y;
  };
  const close = () => {
    const sub = cur;
    if (sub) {
      const pts = sub.points;
      const first = pts[0]!, last = pts[pts.length - 1]!;
      // Un `d` que vuelve al inicio antes de `Z` repite el primer punto: se funde con él.
      if (pts.length > 1 && Math.abs(first.x - last.x) < 1e-9 && Math.abs(first.y - last.y) < 1e-9) {
        if (last.in) first.in = last.in;
        else delete first.in;
        pts.pop();
        pointCount--;
      }
      sub.closed = true;
    }
    cur = null;
    cx = startX;
    cy = startY;
  };

  skipSpace();
  if (i >= len) throw new PathDataError("SVG inválido: el trazado está vacío");
  let cmd = "";
  while (true) {
    skipSpace();
    if (i >= len) break;
    const pos = i;
    const ch = s[i]!;
    if (COMMANDS.includes(ch)) {
      cmd = ch;
      i++;
      skipSpace();
      if (subs.length === 0 && cmd !== "M" && cmd !== "m") fail(pos, "el trazado debe empezar con M");
    } else if (isLetter(ch)) {
      fail(pos, `comando desconocido «${ch}»`);
    } else if (!cmd) {
      fail(pos, "el trazado debe empezar con M");
    } else if (cmd === "Z" || cmd === "z") {
      fail(pos, "se esperaba un comando");
    } else if (!isNumberStart(ch)) {
      fail(pos, `carácter inesperado «${ch}»`);
    }
    const rel = cmd === cmd.toLowerCase();
    const ox = rel ? cx : 0, oy = rel ? cy : 0;
    const upper = cmd.toUpperCase();
    let cubicCtrl: Vec | null = null, quadCtrl: Vec | null = null;
    switch (upper) {
      case "M": {
        const x = number() + ox, y = number() + oy;
        moveTo(x, y, pos);
        // Los pares que siguen a un M son rectas (SVG).
        cmd = rel ? "l" : "L";
        break;
      }
      case "L": {
        const x = number() + ox, y = number() + oy;
        lineTo(x, y, pos);
        break;
      }
      case "H":
        lineTo(number() + ox, cy, pos);
        break;
      case "V":
        lineTo(cx, number() + oy, pos);
        break;
      case "C": {
        const c1 = { x: number() + ox, y: number() + oy };
        const c2 = { x: number() + ox, y: number() + oy };
        const x = number() + ox, y = number() + oy;
        cubicTo(c1, c2, x, y, pos);
        cubicCtrl = c2;
        break;
      }
      case "S": {
        const c1 = lastCubic ? { x: 2 * cx - lastCubic.x, y: 2 * cy - lastCubic.y } : { x: cx, y: cy };
        const c2 = { x: number() + ox, y: number() + oy };
        const x = number() + ox, y = number() + oy;
        cubicTo(c1, c2, x, y, pos);
        cubicCtrl = c2;
        break;
      }
      case "Q":
      case "T": {
        const q: Vec = upper === "Q"
          ? { x: number() + ox, y: number() + oy }
          : lastQuad ? { x: 2 * cx - lastQuad.x, y: 2 * cy - lastQuad.y } : { x: cx, y: cy };
        const x = number() + ox, y = number() + oy;
        const p0 = { x: cx, y: cy };
        // Elevación de grado exacta: cuadrática → cúbica.
        cubicTo(lerp(p0, q, 2 / 3), lerp({ x, y }, q, 2 / 3), x, y, pos);
        quadCtrl = q;
        break;
      }
      case "A": {
        const rx = number(), ry = number(), rot = number();
        const large = flag(), sweep = flag();
        const x = number() + ox, y = number() + oy;
        if (x === cx && y === cy) break; // SVG: un arco a su propio inicio no dibuja nada.
        const cubics = arcToCubics(cx, cy, rx, ry, rot, large, sweep, x, y);
        if (!cubics) lineTo(x, y, pos);
        else for (const [c1, c2, end] of cubics) cubicTo(c1, c2, end.x, end.y, pos);
        break;
      }
      case "Z":
        close();
        break;
    }
    lastCubic = cubicCtrl;
    lastQuad = quadCtrl;
  }
  inferSmooth(subs);
  return subs;
}

/** ¿Es un error de `parsePathData` (entrada del agente) y no un fallo interno? */
export function isPathDataError(e: unknown): e is Error {
  return e instanceof PathDataError;
}
