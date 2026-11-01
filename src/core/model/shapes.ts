import { cubicAt, roundTo2, splitCubic, viewBoxMap, type Segment, type Vec } from "./path.ts";
import type { ArrowHead, FillRule, JavNode, PathPoint, SubPath } from "./types.ts";
import { DEFAULT_INNER_RADIUS, DEFAULT_POLYGON_POINTS, DEFAULT_STAR_POINTS, MAX_POINT_COUNT, MIN_INNER_RADIUS, MIN_POINT_COUNT } from "./vector.ts";

/**
 * Formas generadas (spec 020 · D2): polígono, estrella, rect, elipse, esquinas redondeadas y remates
 * de flecha. Todo en px de la caja del nodo (origen arriba a la izquierda, y hacia abajo), puro.
 */

export type { Vec };

/** Radios ya resueltos (sin `$variables`): uno o uno por esquina en orden CSS (SI, SD, ID, II). */
export type ShapeRadius = number | readonly [number, number, number, number];

/** Lo que una forma necesita leer de su nodo. */
export type ShapeSource = Pick<JavNode, "type" | "paths" | "viewBox" | "pointCount" | "innerRadius" | "fillRule">;

/** Constante de la cúbica que aproxima un cuarto de círculo (spec: 0.5523). */
export const KAPPA = 0.5523;
const EPS = 1e-9;

// ── utilidades privadas ───────────────────────────────────────────────────────────────

const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k });
const len = (a: Vec): number => Math.hypot(a.x, a.y);
const unit = (a: Vec): Vec => {
  const l = len(a);
  return l < EPS ? { x: 0, y: 0 } : { x: a.x / l, y: a.y / l };
};
const tuple = (v: Vec): [number, number] => [v.x || 0, v.y || 0];
const isZero = (h: [number, number] | undefined): boolean => !h || (Math.abs(h[0]) < EPS && Math.abs(h[1]) < EPS);

function finite(n: number | undefined, fallback: number): number {
  return typeof n === "number" && Number.isFinite(n) ? n : fallback;
}

function countOf(n: number | undefined, fallback: number): number {
  return Math.min(MAX_POINT_COUNT, Math.max(MIN_POINT_COUNT, Math.round(finite(n, fallback))));
}

/** Punto sin manejadores nulos (la forma compacta: ausente = sin manejador). */
function pt(p: Vec, inH?: Vec, outH?: Vec, smooth?: boolean): PathPoint {
  const out: PathPoint = { x: p.x || 0, y: p.y || 0 };
  if (inH && len(inH) > EPS) out.in = tuple(inH);
  if (outH && len(outH) > EPS) out.out = tuple(outH);
  if (smooth && out.in && out.out) out.type = "smooth";
  return out;
}

/** Escala los vértices para que su AABB sea exactamente [0, 0, w, h] (como Figma). */
function fitToBox(points: Vec[], w: number, h: number): Vec[] {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  const sw = maxX - minX > EPS ? w / (maxX - minX) : 0;
  const sh = maxY - minY > EPS ? h / (maxY - minY) : 0;
  return points.map((p) => ({ x: (p.x - minX) * sw, y: (p.y - minY) * sh }));
}

/**
 * Redondea un polígono cerrado con un radio por vértice. `clampHalf`: el corte no pasa de la mitad
 * de cada lado (polígonos); sin él los radios ya vienen recortados (rect, a la manera de CSS).
 */
function roundPolygon(vertices: Vec[], radii: number[], clampHalf: boolean): SubPath {
  const n = vertices.length;
  const raw: PathPoint[] = [];
  for (let i = 0; i < n; i++) {
    const v = vertices[i];
    const prev = vertices[(i - 1 + n) % n];
    const next = vertices[(i + 1) % n];
    const toPrev = sub(prev, v);
    const toNext = sub(next, v);
    const lp = len(toPrev);
    const ln = len(toNext);
    const r = Math.max(0, finite(radii[i], 0));
    if (r < EPS || lp < EPS || ln < EPS) {
      raw.push(pt(v));
      continue;
    }
    const u1 = mul(toPrev, 1 / lp);
    const u2 = mul(toNext, 1 / ln);
    const cos = Math.max(-1, Math.min(1, u1.x * u2.x + u1.y * u2.y));
    const theta = Math.acos(cos);
    const tanHalf = Math.tan(theta / 2);
    // θ ≈ π: vértice en línea recta, nada que redondear.
    if (!Number.isFinite(tanHalf) || tanHalf > 1e9 || tanHalf < EPS) {
      raw.push(pt(v));
      continue;
    }
    let d = r / tanHalf;
    if (clampHalf) d = Math.min(d, lp / 2, ln / 2);
    else d = Math.min(d, lp, ln);
    if (d < EPS) {
      raw.push(pt(v));
      continue;
    }
    const rEff = d * tanHalf;
    const phi = Math.PI - theta;
    const handle = (4 / 3) * Math.tan(phi / 4) * rEff;
    const a = add(v, mul(u1, d));
    const b = add(v, mul(u2, d));
    raw.push(pt(a, undefined, mul(u1, -handle)));
    raw.push(pt(b, mul(u2, -handle), undefined));
  }
  return { points: mergeCoincident(raw), closed: true };
}

/** Une puntos consecutivos que caen en el mismo sitio (dos arcos que se tocan): uno suave. */
function mergeCoincident(points: PathPoint[]): PathPoint[] {
  const out: PathPoint[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 1e-7 && Math.abs(last.y - p.y) < 1e-7) {
      out[out.length - 1] = merge(last, p);
    } else out.push(p);
  }
  if (out.length > 1) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.abs(last.x - first.x) < 1e-7 && Math.abs(last.y - first.y) < 1e-7) {
      out[0] = merge(last, first);
      out.pop();
    }
  }
  return out;
}

function merge(a: PathPoint, b: PathPoint): PathPoint {
  const m: PathPoint = { x: a.x, y: a.y };
  const inH = a.in ?? b.in;
  const outH = b.out ?? a.out;
  if (inH && !isZero(inH)) m.in = inH;
  if (outH && !isZero(outH)) m.out = outH;
  if (m.in && m.out) m.type = "smooth";
  return m;
}

// ── formas ────────────────────────────────────────────────────────────────────────────

/** Vértices de un polígono regular en el círculo unidad: el primero arriba, en sentido horario. */
function regularVertices(count: number): Vec[] {
  const out: Vec[] = [];
  for (let i = 0; i < count; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / count;
    out.push({ x: Math.cos(a), y: Math.sin(a) });
  }
  return out;
}

/** Polígono regular ajustado a la caja (un triángulo llena el alto). `radius` redondea cada esquina. */
export function polygonPaths(w: number, h: number, pointCount?: number, radius = 0): SubPath[] {
  const count = countOf(pointCount, DEFAULT_POLYGON_POINTS);
  return [roundCorners(fitToBox(regularVertices(count), w, h), radius)];
}

/** Estrella: vértices alternos exterior/interior (`innerRadius · R`), ajustada a la caja. */
export function starPaths(w: number, h: number, pointCount?: number, innerRadius?: number, radius = 0): SubPath[] {
  const count = countOf(pointCount, DEFAULT_STAR_POINTS);
  const inner = Math.min(1, Math.max(MIN_INNER_RADIUS, finite(innerRadius, DEFAULT_INNER_RADIUS)));
  const vertices: Vec[] = [];
  for (let i = 0; i < count * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / count;
    const r = i % 2 === 0 ? 1 : inner;
    vertices.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
  }
  return [roundCorners(fitToBox(vertices, w, h), radius)];
}

/**
 * Polígono cerrado con esquinas redondeadas: en cada vértice corta `d = min(r / tan(θ/2), lado/2)`
 * y pone un arco cúbico (κ = 4/3·tan(φ/4)). `r = 0` deja las esquinas vivas.
 */
export function roundCorners(points: readonly Vec[], r: number): SubPath {
  return roundPolygon([...points], points.map(() => r), true);
}

/** Radios por esquina recortados como CSS: si dos vecinos no caben en su lado, todos se reducen a la vez. */
export function clampRectRadii(w: number, h: number, radius: ShapeRadius): [number, number, number, number] {
  const r = (typeof radius === "number" ? [radius, radius, radius, radius] : [...radius]).map((v) => Math.max(0, finite(v, 0))) as [
    number, number, number, number,
  ];
  const [tl, tr, br, bl] = r;
  let f = 1;
  const check = (side: number, a: number, b: number): void => {
    if (a + b > side) f = Math.min(f, side / (a + b));
  };
  check(Math.max(0, w), tl, tr);
  check(Math.max(0, w), bl, br);
  check(Math.max(0, h), tl, bl);
  check(Math.max(0, h), tr, br);
  return f < 1 ? (r.map((v) => v * f) as [number, number, number, number]) : r;
}

/** Rectángulo con un radio por esquina (SI, SD, ID, II), empezando arriba a la izquierda en sentido horario. */
export function rectPaths(w: number, h: number, radius: ShapeRadius = 0): SubPath[] {
  const [tl, tr, br, bl] = clampRectRadii(w, h, radius);
  const corners: Vec[] = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
  return [roundPolygon(corners, [tl, tr, br, bl], false)];
}

/** Elipse inscrita en la caja: cuatro cúbicas (κ = 0.5523) desde arriba en sentido horario. */
export function ellipsePaths(w: number, h: number): SubPath[] {
  const rx = w / 2;
  const ry = h / 2;
  const kx = KAPPA * rx;
  const ky = KAPPA * ry;
  return [{
    closed: true,
    points: [
      pt({ x: rx, y: 0 }, { x: -kx, y: 0 }, { x: kx, y: 0 }, true),
      pt({ x: w, y: ry }, { x: 0, y: -ky }, { x: 0, y: ky }, true),
      pt({ x: rx, y: h }, { x: kx, y: 0 }, { x: -kx, y: 0 }, true),
      pt({ x: 0, y: ry }, { x: 0, y: ky }, { x: 0, y: -ky }, true),
    ],
  }];
}

// ── remates ───────────────────────────────────────────────────────────────────────────

export interface ArrowShape {
  paths: SubPath[];
  /** true: se rellena con el color del borde (sin trazo); false: se traza con el mismo grosor. */
  filled: boolean;
}

/** Cuánto se acorta el trazo bajo un remate para que no asome por delante de la punta. */
export function arrowInset(kind: ArrowHead | undefined, strokeWidth: number): number {
  const sw = Math.max(0, strokeWidth);
  if (kind === "triangle") return 2 * sw;
  if (kind === "circle") return 1.5 * sw;
  if (kind === "diamond") return 1.75 * sw;
  return 0;
}

/**
 * Remate en `tip` apuntando hacia `dir` (dirección de avance del trazo en ese extremo, hacia fuera).
 * Tamaños proporcionales al grosor: `line` chevron de 4·sw y 60°; `triangle` 4·sw × 3.5·sw relleno;
 * `circle` Ø 3·sw; `diamond` 3.5·sw; `bar` 4·sw perpendicular. Las formas rellenas acaban en `tip`.
 */
export function arrowHead(kind: ArrowHead | undefined, tip: Vec, dir: Vec, strokeWidth: number): ArrowShape | null {
  if (!kind || kind === "none") return null;
  const sw = Math.max(0, strokeWidth);
  if (sw <= 0) return null;
  const u = unit(dir);
  if (len(u) < EPS) return null;
  const n = { x: -u.y, y: u.x };
  const at = (along: number, across: number): Vec => add(tip, add(mul(u, along), mul(n, across)));
  switch (kind) {
    case "line": {
      const l = 4 * sw;
      const back = l * Math.cos(Math.PI / 6);
      const side = l * Math.sin(Math.PI / 6);
      return { filled: false, paths: [{ points: [pt(at(-back, side)), pt(tip), pt(at(-back, -side))] }] };
    }
    case "triangle":
      return { filled: true, paths: [{ closed: true, points: [pt(tip), pt(at(-4 * sw, -1.75 * sw)), pt(at(-4 * sw, 1.75 * sw))] }] };
    case "circle": {
      const r = 1.5 * sw;
      const c = at(-r, 0);
      const k = KAPPA * r;
      return {
        filled: true,
        paths: [{
          closed: true,
          points: [
            pt({ x: c.x, y: c.y - r }, { x: -k, y: 0 }, { x: k, y: 0 }, true),
            pt({ x: c.x + r, y: c.y }, { x: 0, y: -k }, { x: 0, y: k }, true),
            pt({ x: c.x, y: c.y + r }, { x: k, y: 0 }, { x: -k, y: 0 }, true),
            pt({ x: c.x - r, y: c.y }, { x: 0, y: k }, { x: 0, y: -k }, true),
          ],
        }],
      };
    }
    case "diamond": {
      const half = 1.75 * sw;
      return {
        filled: true,
        paths: [{ closed: true, points: [pt(tip), pt(at(-half, -half)), pt(at(-2 * half, 0)), pt(at(-half, half))] }],
      };
    }
    case "bar":
      return { filled: false, paths: [{ points: [pt(at(0, -2 * sw)), pt(at(0, 2 * sw))] }] };
    default:
      return null;
  }
}

/** Parámetro t donde la cúbica deja `dist` de longitud por recorrer hasta su final (por muestreo). */
function tFromEnd(c: Segment, dist: number): number {
  const N = 64;
  const pts: Vec[] = [];
  for (let i = 0; i <= N; i++) pts.push(cubicAt(c, i / N));
  let acc = 0;
  for (let i = N; i > 0; i--) {
    const step = len(sub(pts[i], pts[i - 1]));
    if (acc + step >= dist) return (i - (dist - acc) / Math.max(step, EPS)) / N;
    acc += step;
  }
  return 0;
}

function endCubic(a: PathPoint, b: PathPoint): Segment {
  const p0 = { x: a.x, y: a.y };
  const p1 = { x: b.x, y: b.y };
  return {
    p0,
    c1: a.out ? { x: a.x + a.out[0], y: a.y + a.out[1] } : p0,
    c2: b.in ? { x: b.x + b.in[0], y: b.y + b.in[1] } : p1,
    p1,
    sub: 0,
    index: 0,
  };
}

/** Dirección de avance (hacia fuera) en el último punto de un subtrayecto abierto, o null si es degenerado. */
function endDirection(points: readonly PathPoint[], atStart: boolean): { tip: Vec; dir: Vec } | null {
  if (points.length < 2) return null;
  const ordered = atStart ? [...points].reverse().map(reversePoint) : points;
  const c = endCubic(ordered[ordered.length - 2], ordered[ordered.length - 1]);
  for (const from of [c.c2, c.c1, c.p0]) {
    const d = sub(c.p1, from);
    if (len(d) > EPS) return { tip: c.p1, dir: unit(d) };
  }
  return null;
}

/** Recorrer un punto al revés intercambia sus manejadores. */
function reversePoint(p: PathPoint): PathPoint {
  const r: PathPoint = { x: p.x, y: p.y };
  if (p.out) r.in = p.out;
  if (p.in) r.out = p.in;
  if (p.type) r.type = p.type;
  return r;
}

/** Acorta el final de un subtrayecto abierto `dist` px a lo largo de su último tramo. */
function trimEnd(points: PathPoint[], dist: number): PathPoint[] {
  if (dist <= 0 || points.length < 2) return points;
  const a = points[points.length - 2];
  const b = points[points.length - 1];
  const c = endCubic(a, b);
  // Tramo recto (sin manejadores): sigue recto al acortarlo (sale como `L` en `pathD`). Dividir la cúbica degenerada
  // dejaría controles sobre la recta y una `C` innecesaria.
  if (len(sub(c.c1, c.p0)) <= EPS && len(sub(c.c2, c.p1)) <= EPS) {
    const span = sub(c.p1, c.p0);
    const total = len(span);
    const k = total > EPS ? Math.max(0, total - dist) / total : 0;
    const na: PathPoint = { ...a };
    delete na.out;
    if (na.type === "smooth") delete na.type;
    return [...points.slice(0, -2), na, pt({ x: c.p0.x + span.x * k, y: c.p0.y + span.y * k })];
  }
  const t = Math.max(0, tFromEnd(c, dist));
  const [head] = splitCubic(c, t);
  const na: PathPoint = { ...a };
  const outH = sub(head.c1, head.p0);
  if (len(outH) > EPS) na.out = tuple(outH);
  else delete na.out;
  if (na.type === "smooth" && !(na.in && na.out)) delete na.type;
  const inH = sub(head.c2, head.p1);
  const nb = pt(head.p1, inH);
  return [...points.slice(0, -2), na, nb];
}

export interface ArrowedPaths {
  /** Los subtrayectos que se trazan, ya acortados bajo los remates rellenos. */
  paths: SubPath[];
  /** Remates en orden: por cada subtrayecto abierto, el del inicio y luego el del final. */
  heads: ArrowShape[];
}

/**
 * Remates de un trazado: para cada subtrayecto abierto, `startArrow` en el primer punto y `endArrow`
 * en el último (los cerrados no llevan). Devuelve los subtrayectos acortados para que no asomen.
 */
export function applyArrows(paths: readonly SubPath[], startArrow: ArrowHead | undefined, endArrow: ArrowHead | undefined, strokeWidth: number): ArrowedPaths {
  const heads: ArrowShape[] = [];
  const out: SubPath[] = [];
  const has = (k: ArrowHead | undefined): boolean => !!k && k !== "none";
  for (const sp of paths) {
    if (sp.closed || sp.points.length < 2 || (!has(startArrow) && !has(endArrow)) || strokeWidth <= 0) {
      out.push(sp);
      continue;
    }
    let points = sp.points.map((p) => ({ ...p }));
    const end = has(endArrow) ? endDirection(points, false) : null;
    const start = has(startArrow) ? endDirection(points, true) : null;
    const startHead = start ? arrowHead(startArrow, start.tip, start.dir, strokeWidth) : null;
    const endHead = end ? arrowHead(endArrow, end.tip, end.dir, strokeWidth) : null;
    if (startHead) heads.push(startHead);
    if (endHead) heads.push(endHead);
    if (end) points = trimEnd(points, arrowInset(endArrow, strokeWidth));
    if (start) {
      const reversed = trimEnd(points.slice().reverse().map(reversePoint), arrowInset(startArrow, strokeWidth));
      points = reversed.reverse().map(reversePoint);
    }
    out.push({ ...sp, points });
  }
  return { paths: out, heads };
}

// ── nodos ─────────────────────────────────────────────────────────────────────────────

function firstRadius(radius: ShapeRadius | undefined): number {
  if (radius === undefined) return 0;
  return Math.max(0, finite(typeof radius === "number" ? radius : radius[0], 0));
}

/** `viewBox` → px de la caja con `viewBoxMap`; los manejadores (relativos) se escalan igual. */
function mapViewBox(node: ShapeSource, w: number, h: number): SubPath[] {
  const map = viewBoxMap({ viewBox: node.viewBox, width: w, height: h });
  const o = map({ x: 0, y: 0 });
  const rel = (v: [number, number]): [number, number] => {
    const q = map({ x: v[0], y: v[1] });
    return [q.x - o.x || 0, q.y - o.y || 0];
  };
  return (node.paths ?? []).map((sp) => {
    const mapped: SubPath = {
      points: sp.points.map((p) => {
        const m = map(p);
        const q: PathPoint = { x: m.x || 0, y: m.y || 0 };
        if (p.in && !isZero(p.in)) q.in = rel(p.in);
        if (p.out && !isZero(p.out)) q.out = rel(p.out);
        if (p.type) q.type = p.type;
        return q;
      }),
    };
    if (sp.closed) mapped.closed = true;
    return mapped;
  });
}

/** Geometría de un path, polígono o estrella en px de la caja (w × h). Otros tipos: `[]`. */
export function vectorPaths(node: ShapeSource, w: number, h: number, radius?: ShapeRadius): SubPath[] {
  if (node.type === "path") return mapViewBox(node, w, h);
  if (node.type === "polygon") return polygonPaths(w, h, node.pointCount, firstRadius(radius));
  if (node.type === "star") return starPaths(w, h, node.pointCount, node.innerRadius, firstRadius(radius));
  return [];
}

/** Contorno de cualquier forma (rect y elipse incluidos) en px de la caja; null si el tipo no es una forma. */
export function shapeOutline(node: ShapeSource, w: number, h: number, radius?: ShapeRadius): SubPath[] | null {
  if (node.type === "rect") return rectPaths(w, h, radius ?? 0);
  if (node.type === "ellipse") return ellipsePaths(w, h);
  if (node.type === "path" || node.type === "polygon" || node.type === "star") return vectorPaths(node, w, h, radius);
  return null;
}

const r2 = (n: number): number => Math.round(n * 100) / 100 || 0;

export interface PathProps {
  type: "path";
  paths: SubPath[];
  viewBox: [number, number, number, number];
  fillRule: FillRule;
}

/**
 * Geometría de «Convertir en trazado»: la forma en px de la caja (`viewBox = [0, 0, w, h]`), a 2
 * decimales. Solo la geometría: quien llama conserva el resto de claves que admite un path.
 * null si el nodo no es una forma.
 */
export function toPathProps(node: ShapeSource, w: number, h: number, radius?: ShapeRadius): PathProps | null {
  const outline = shapeOutline(node, w, h, radius);
  if (!outline) return null;
  return {
    type: "path",
    paths: roundTo2(outline),
    viewBox: [0, 0, r2(Math.max(0, w)), r2(Math.max(0, h))],
    fillRule: node.type === "path" ? (node.fillRule ?? "nonzero") : "nonzero",
  };
}
