import { pathBounds, roundTo2, segmentsOf, isStraight, splitCubic, type Vec } from "../model/path.ts";
import { apply, nodeMatrix } from "../model/transform.ts";
import type { NodeProps, PathPoint, SubPath } from "../model/types.ts";

/**
 * Edición de puntos pura (spec 020 · D7). Todo en px de la caja del nodo (el editor convierte con
 * `viewBoxMap`/`viewBoxUnmap`). Ninguna función muta su entrada: devuelven `SubPath[]` nuevos.
 */

export interface PointRef {
  sub: number;
  point: number;
}

type Handle = [number, number];

const hasLength = (h: Handle | undefined): h is Handle => !!h && (h[0] !== 0 || h[1] !== 0);

/** Copia profunda de un punto (los manejadores son tuplas: compartirlas haría mutaciones cruzadas). */
function clonePoint(p: PathPoint): PathPoint {
  const q: PathPoint = { x: p.x, y: p.y };
  if (p.in) q.in = [p.in[0], p.in[1]];
  if (p.out) q.out = [p.out[0], p.out[1]];
  if (p.type) q.type = p.type;
  return q;
}

const cloneSub = (s: SubPath): SubPath => (s.closed ? { points: s.points.map(clonePoint), closed: true } : { points: s.points.map(clonePoint) });
const clonePaths = (paths: readonly SubPath[]): SubPath[] => paths.map(cloneSub);

function setHandle(p: PathPoint, which: "in" | "out", h: Handle | undefined): void {
  if (hasLength(h)) p[which] = h;
  else delete p[which];
}

const rel = (to: Vec, from: Vec): Handle => [to.x - from.x, to.y - from.y];

function pointAt(paths: readonly SubPath[], ref: PointRef): PathPoint | undefined {
  return paths[ref.sub]?.points[ref.point];
}

/** Vecinos de un punto en su subtrayecto (en uno cerrado dan la vuelta). */
function neighbors(sub: SubPath, i: number): { prev?: PathPoint; next?: PathPoint } {
  const pts = sub.points, n = pts.length;
  const prev = i > 0 ? pts[i - 1] : sub.closed && n > 2 ? pts[n - 1] : undefined;
  const next = i < n - 1 ? pts[i + 1] : sub.closed && n > 2 ? pts[0] : undefined;
  return { prev, next };
}

/** Mueve los puntos (y sus manejadores, que son relativos). Referencias repetidas o fuera de rango se ignoran. */
export function movePoints(paths: readonly SubPath[], refs: readonly PointRef[], dx: number, dy: number): SubPath[] {
  const out = clonePaths(paths);
  const seen = new Set<string>();
  for (const r of refs) {
    const key = `${r.sub}:${r.point}`;
    const p = pointAt(out, r);
    if (!p || seen.has(key)) continue;
    seen.add(key);
    p.x += dx;
    p.y += dy;
  }
  return out;
}

/**
 * Lleva el manejador `which` del punto a la posición absoluta `to` (px de la caja). En un punto `smooth`
 * el opuesto gira para seguir colineal y conserva su longitud; `breakSmooth` (⌥) pasa el punto a esquina
 * y mueve solo este. Un manejador que acaba en el punto se quita.
 */
export function moveHandle(paths: readonly SubPath[], ref: PointRef, which: "in" | "out", to: Vec, breakSmooth: boolean): SubPath[] {
  const out = clonePaths(paths);
  const p = pointAt(out, ref);
  if (!p) return out;
  const h = rel(to, p);
  setHandle(p, which, h);
  if (p.type === "smooth") {
    if (breakSmooth) delete p.type;
    else {
      const other = which === "in" ? "out" : "in";
      const o = p[other];
      const len = Math.hypot(h[0], h[1]);
      if (hasLength(o) && len > 0) {
        const olen = Math.hypot(o[0], o[1]);
        setHandle(p, other, [(-h[0] / len) * olen, (-h[1] / len) * olen]);
      }
    }
  }
  return out;
}

/**
 * Esquina → suave: manejadores tangentes en la dirección vecino anterior → siguiente, de 1/3 de la
 * distancia a cada vecino (un extremo de un abierto solo recibe el que mira a su vecino). Suave → esquina
 * sin manejadores.
 */
export function toggleSmooth(paths: readonly SubPath[], ref: PointRef): SubPath[] {
  const out = clonePaths(paths);
  const sub = out[ref.sub];
  const p = sub?.points[ref.point];
  if (!sub || !p) return out;
  if (p.type === "smooth") {
    delete p.type;
    delete p.in;
    delete p.out;
    return out;
  }
  const { prev, next } = neighbors(sub, ref.point);
  const a = prev ?? p, b = next ?? p;
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return out; // vecinos encima del punto: no hay tangente que tomar
  const ux = dx / len, uy = dy / len;
  delete p.in;
  delete p.out;
  if (prev) {
    const d = Math.hypot(prev.x - p.x, prev.y - p.y) / 3;
    setHandle(p, "in", [-ux * d, -uy * d]);
  }
  if (next) {
    const d = Math.hypot(next.x - p.x, next.y - p.y) / 3;
    setHandle(p, "out", [ux * d, uy * d]);
  }
  p.type = "smooth";
  return out;
}

/**
 * Parte el segmento que empieza en el punto `index` (el de cierre lleva el del último) en `t` (el de la
 * cúbica, tal cual sale de `nearestOnPath`) con de Casteljau: la forma no cambia. El punto nuevo queda en
 * `index + 1` y es `smooth` si el segmento era curvo. `t` fuera de (0, 1) o segmento inexistente: sin cambios.
 */
export function insertPoint(paths: readonly SubPath[], sub: number, index: number, t: number): SubPath[] {
  const out = clonePaths(paths);
  const s = out[sub];
  if (!s || !(t > 0 && t < 1)) return out;
  const seg = segmentsOf(s, sub).find((g) => g.index === index);
  if (!seg) return out;
  const pts = s.points;
  const a = pts[index]!;
  const bi = index + 1 < pts.length ? index + 1 : 0;
  const b = pts[bi]!;
  if (isStraight(seg)) {
    pts.splice(index + 1, 0, { x: seg.p0.x + (seg.p1.x - seg.p0.x) * t, y: seg.p0.y + (seg.p1.y - seg.p0.y) * t });
    return out;
  }
  const [l, r] = splitCubic(seg, t);
  setHandle(a, "out", rel(l.c1, l.p0));
  setHandle(b, "in", rel(r.c2, r.p1));
  const m: PathPoint = { x: l.p1.x, y: l.p1.y, type: "smooth" };
  setHandle(m, "in", rel(l.c2, l.p1));
  setHandle(m, "out", rel(r.c1, r.p0));
  pts.splice(index + 1, 0, m);
  return out;
}

/**
 * Corta el segmento que empieza en `index`. Cerrado → abierto empezando tras el corte; abierto → dos
 * subtrayectos (los de un punto se descartan). Los manejadores que quedan colgando en los extremos nuevos
 * (los del tramo cortado) se quitan.
 */
export function cutSegment(paths: readonly SubPath[], sub: number, index: number): SubPath[] {
  const out = clonePaths(paths);
  const s = out[sub];
  if (!s) return out;
  const pts = s.points, n = pts.length;
  if (index < 0 || index >= n || (!s.closed && index >= n - 1)) return out;
  const trimEnds = (points: PathPoint[]): SubPath => {
    delete points[0]!.in;
    delete points[points.length - 1]!.out;
    return { points };
  };
  let replacement: SubPath[];
  if (s.closed) {
    const rotated = [...pts.slice(index + 1), ...pts.slice(0, index + 1)];
    replacement = rotated.length >= 2 ? [trimEnds(rotated)] : [];
  } else {
    replacement = [pts.slice(0, index + 1), pts.slice(index + 1)].filter((p) => p.length >= 2).map(trimEnds);
  }
  out.splice(sub, 1, ...replacement);
  return out;
}

/**
 * Borra puntos; los vecinos se unen conservando sus manejadores. Un subtrayecto con < 2 puntos sale;
 * si no queda ninguno devuelve `[]` (el editor borra el nodo).
 */
export function deletePoints(paths: readonly SubPath[], refs: readonly PointRef[]): SubPath[] {
  const drop = new Set(refs.map((r) => `${r.sub}:${r.point}`));
  const out: SubPath[] = [];
  paths.forEach((s, si) => {
    const points = s.points.filter((_, pi) => !drop.has(`${si}:${pi}`)).map(clonePoint);
    if (points.length < 2) return;
    out.push(s.closed ? { points, closed: true } : { points });
  });
  return out;
}

/**
 * Añade un punto a un extremo de un subtrayecto abierto (Pluma dentro de edición). `point` viene en el
 * orden en que se dibuja (`out` hacia lo próximo, `in` hacia lo trazado): con `atStart` el trazado va al
 * revés, así que sus manejadores se intercambian. Un subtrayecto cerrado no cambia.
 */
export function appendPoint(paths: readonly SubPath[], sub: number, atStart: boolean, point: PathPoint): SubPath[] {
  const out = clonePaths(paths);
  const s = out[sub];
  if (!s || s.closed) return out;
  const p = clonePoint(point);
  if (atStart) {
    const hin = p.in, hout = p.out;
    delete p.in;
    delete p.out;
    setHandle(p, "out", hin);
    setHandle(p, "in", hout);
    s.points.unshift(p);
  } else s.points.push(p);
  return out;
}

/** Cierra un subtrayecto abierto de ≥ 2 puntos (segmento del último al primero). */
export function closeSubpath(paths: readonly SubPath[], sub: number): SubPath[] {
  const out = clonePaths(paths);
  const s = out[sub];
  if (s && s.points.length >= 2) s.closed = true;
  return out;
}

/** Empieza un subtrayecto nuevo al final con un punto (queda en `{ sub: paths.length, point: 0 }`). */
export function addSubpath(paths: readonly SubPath[], point: PathPoint): SubPath[] {
  return [...clonePaths(paths), { points: [clonePoint(point)] }];
}

type RebaseNode = Pick<NodeProps, "x" | "y" | "width" | "height" | "rotation" | "flipX" | "flipY">;

export interface RebaseOptions {
  /**
   * Se coloca con x/y (`isFreeChild`). Por defecto sí; en el flujo de un auto layout pásalo a `false`:
   * entonces solo cambia el tamaño (la posición la decide el layout).
   */
  free?: boolean;
}

const r2 = (v: number): number => Math.round(v * 100) / 100 || 0;

/**
 * «Hornea» la geometría editada: `paths` (px de la caja vieja) pasan a empezar en (0, 0) de sus límites
 * exactos, con `viewBox = [0, 0, w, h]` y el tamaño nuevo. Para que nada salte en pantalla, también girado
 * o volteado, con `b` = esquina de los límites en la caja vieja, `c`/`c′` centros viejo/nuevo (locales) y
 * `M = nodeMatrix(node)`: `pos′ = pos + c − c′ + M·(b + c′ − c)` (sin giro, `pos + b`). Sin puntos devuelve
 * solo `{ paths: [] }`. Valores a 2 decimales.
 */
export function rebasePath(node: RebaseNode, paths: readonly SubPath[], options: RebaseOptions = {}): Partial<NodeProps> {
  const b = pathBounds(paths);
  if (!b) return { paths: [] };
  const shifted = roundTo2(movePoints(paths, paths.flatMap((s, si) => s.points.map((_, pi) => ({ sub: si, point: pi }))), -b.x, -b.y));
  const w = r2(b.w), h = r2(b.h);
  const props: Partial<NodeProps> = { paths: shifted, viewBox: [0, 0, w, h], width: w, height: h };
  if (options.free === false) return props;
  const ow = typeof node.width === "number" ? node.width : 0;
  const oh = typeof node.height === "number" ? node.height : 0;
  const c = { x: ow / 2, y: oh / 2 }, c2 = { x: w / 2, y: h / 2 };
  const d = apply(nodeMatrix(node), { x: b.x + c2.x - c.x, y: b.y + c2.y - c.y });
  props.x = r2((node.x ?? 0) + c.x - c2.x + d.x);
  props.y = r2((node.y ?? 0) + c.y - c2.y + d.y);
  return props;
}
