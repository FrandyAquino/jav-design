/**
 * Geometría calculada por Figma (`fillGeometry`/`strokeGeometry`) → subtrayectos de un `path` de Jav
 * (spec 026 · D6, T4). Puro.
 *
 * `commandsBlob` **(a verificar)**: secuencia de un byte de orden + float32 little endian, en coordenadas
 * locales del nodo: 0 cerrar · 1 mover (x, y) · 2 línea (x, y) · 3 cuadrática (x1, y1, x, y) · 4 cúbica
 * (x1, y1, x2, y2, x, y). Todo el formato está aislado en `commandsToPaths`.
 */
import { pathBounds, roundTo2 } from "../model/path.ts";
import type { FillRule, PathPoint, SubPath } from "../model/types.ts";
import { MAX_COORD, MAX_PATH_POINTS, MAX_SUBPATHS, pathPointTotal } from "../model/vector.ts";
import type { FigGeometry, FigNodeProps, WarningKey } from "./figTypes.ts";

const ARGS: Record<number, number> = { 0: 0, 1: 2, 2: 2, 3: 4, 4: 6 };
const SAME = 1e-6;

/**
 * Lee un `commandsBlob`. Orden desconocida, datos cortos, coordenadas no finitas, o dibujar sin un «mover»
 * previo → `null` (el nodo se omite con aviso). Las cuadráticas pasan a cúbicas exactas. Un subtrayecto
 * cerrado cuyo último punto repite el primero se funde con él (conserva el manejador de entrada). Los de un
 * solo punto se descartan. No aplica topes de complejidad (eso es `toPathGeometry`), pero el trabajo es
 * lineal en el tamaño del blob.
 */
export function commandsToPaths(blob: Uint8Array): SubPath[] | null {
  const r = readCommands(blob, Number.POSITIVE_INFINITY);
  return r === TOO_COMPLEX ? null : r;
}

/** Marca de «el blob supera `MAX_PATH_POINTS`/`MAX_SUBPATHS`»: se deja de leer en cuanto se pasa. */
export const TOO_COMPLEX = "tooComplex" as const;

/** `commandsToPaths` que corta al pasar `maxPoints` puntos (o `MAX_SUBPATHS` subtrayectos si es finito). */
function readCommands(blob: Uint8Array, maxPoints: number): SubPath[] | null | typeof TOO_COMPLEX {
  const maxSubpaths = Number.isFinite(maxPoints) ? MAX_SUBPATHS : Number.POSITIVE_INFINITY;
  let points = 0;
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const out: SubPath[] = [];
  let cur: SubPath | null = null;
  /** Inicio del último subtrayecto: tras un «cerrar», dibujar sin «mover» empieza ahí (como en SVG). */
  let start: PathPoint | null = null;
  let i = 0;
  const finish = () => {
    if (cur && cur.points.length >= 2) out.push(cur);
    cur = null;
  };
  const last = (): PathPoint | null => {
    if (cur) return cur.points[cur.points.length - 1]!;
    if (!start) return null;
    // Reabrir desde el inicio del subtrayecto cerrado.
    cur = { points: [{ x: start.x, y: start.y }] };
    return cur.points[0]!;
  };
  while (i < blob.length) {
    if (points > maxPoints || out.length > maxSubpaths) return TOO_COMPLEX;
    const cmd = blob[i++]!;
    const n = ARGS[cmd];
    if (n === undefined || i + n * 4 > blob.length) return null;
    const a: number[] = [];
    for (let k = 0; k < n; k++, i += 4) {
      const v = view.getFloat32(i, true);
      if (!Number.isFinite(v)) return null;
      a.push(v);
    }
    if (cmd === 0) {
      if (cur) {
        const pts = cur.points;
        const first = pts[0]!, end = pts[pts.length - 1]!;
        if (pts.length > 1 && Math.abs(first.x - end.x) < SAME && Math.abs(first.y - end.y) < SAME) {
          if (end.in) first.in = end.in;
          pts.pop();
        }
        cur.closed = true;
        finish();
      }
      continue;
    }
    points++;
    if (cmd === 1) {
      finish();
      start = { x: a[0]!, y: a[1]! };
      cur = { points: [{ x: a[0]!, y: a[1]! }] };
      continue;
    }
    const prev = last();
    if (!prev || !cur) return null;
    const pts: PathPoint[] = (cur as SubPath).points;
    if (cmd === 2) {
      pts.push({ x: a[0]!, y: a[1]! });
    } else if (cmd === 3) {
      // Cuadrática Q → cúbica: c1 = p0 + ⅔(q − p0), c2 = p + ⅔(q − p).
      const [qx, qy, x, y] = a as [number, number, number, number];
      const out1: [number, number] = [(2 / 3) * (qx - prev.x), (2 / 3) * (qy - prev.y)];
      const in1: [number, number] = [(2 / 3) * (qx - x), (2 / 3) * (qy - y)];
      setOut(prev, out1);
      pts.push(withIn({ x, y }, in1));
    } else {
      const [x1, y1, x2, y2, x, y] = a as [number, number, number, number, number, number];
      setOut(prev, [x1 - prev.x, y1 - prev.y]);
      pts.push(withIn({ x, y }, [x2 - x, y2 - y]));
    }
  }
  finish();
  if (points > maxPoints || out.length > maxSubpaths) return TOO_COMPLEX;
  return out;
}

function setOut(p: PathPoint, h: [number, number]) {
  if (h[0] !== 0 || h[1] !== 0) p.out = h;
  else delete p.out;
}

function withIn(p: PathPoint, h: [number, number]): PathPoint {
  if (h[0] !== 0 || h[1] !== 0) p.in = h;
  return p;
}

/** Resultado listo para un nodo `path`: `paths` relativos a `bounds` y `viewBox = [0, 0, w, h]`. */
export interface FigPathGeometry {
  paths: SubPath[];
  fillRule: FillRule;
  viewBox: [number, number, number, number];
  /**
   * Caja de la geometría en coordenadas locales del nodo de Figma. T3 coloca el `path` en
   * `(x + bounds.x, y + bounds.y)` con `width = bounds.w`, `height = bounds.h` (la geometría puede salirse
   * de la caja del nodo, p. ej. `strokeGeometry`). Un eje de grosor 0 mide 1, centrado (como la Línea).
   */
  bounds: { x: number; y: number; w: number; h: number };
}

export interface FigGeometryPart {
  paths: SubPath[];
  fillRule: FillRule;
}

const ruleOf = (g: FigGeometry): FillRule => (g.windingRule === "ODD" || g.windingRule === "EVENODD" ? "evenodd" : "nonzero");

/** Caché de blobs leídos por índice (`readBlob`): lo comparte toda una conversión. Solo lectura. */
export type BlobPaths = Map<number, readonly SubPath[] | null | typeof TOO_COMPLEX>;

/** Blob `index` leído una sola vez por conversión y cortado al pasar los topes del modelo. */
function readBlob(blobs: readonly Uint8Array[], index: number, cache?: BlobPaths): readonly SubPath[] | null | typeof TOO_COMPLEX {
  const hit = cache?.get(index);
  if (hit !== undefined) return hit;
  const blob = Number.isInteger(index) && index >= 0 ? blobs[index] : undefined;
  // Holgura de un punto por subtrayecto: el «cerrar» funde el último punto con el primero después de contarlo.
  const r = blob ? readCommands(blob, MAX_PATH_POINTS + MAX_SUBPATHS) : null;
  cache?.set(index, r);
  return r;
}

/**
 * Cada geometría del nodo (`which`) leída, en coordenadas locales. Alguna ilegible o ninguna → `null`; alguna
 * por encima de `MAX_PATH_POINTS`/`MAX_SUBPATHS` → `TOO_COMPLEX` (sin leer el resto del blob). Con `cache`, cada
 * blob se lee una vez por conversión; los subtrayectos devueltos se comparten y no se deben mutar.
 */
export function geometryParts(
  node: FigNodeProps,
  blobs: readonly Uint8Array[],
  which: "fill" | "stroke",
  cache?: BlobPaths,
): FigGeometryPart[] | null | typeof TOO_COMPLEX {
  const geoms = (which === "fill" ? node.fillGeometry : node.strokeGeometry) ?? [];
  if (geoms.length === 0) return null;
  const out: FigGeometryPart[] = [];
  for (const g of geoms) {
    const paths = readBlob(blobs, g.commandsBlob, cache);
    if (paths === null || paths === TOO_COMPLEX) return paths;
    if (paths.length > 0) out.push({ paths: paths as SubPath[], fillRule: ruleOf(g) });
  }
  return out.length > 0 ? out : null;
}

/**
 * Subtrayectos en coordenadas locales → `FigPathGeometry`: caja (`pathBounds`), desplazados al origen,
 * redondeados (`roundTo2`) y con los topes del modelo (`MAX_PATH_POINTS`, `MAX_SUBPATHS`, `MAX_COORD`). Si se
 * pasa de un tope → `null` y aviso `pathTooComplex`.
 */
export function toPathGeometry(paths: readonly SubPath[], fillRule: FillRule, warn?: (key: WarningKey) => void): FigPathGeometry | null {
  if (paths.length === 0) return null;
  if (paths.length > MAX_SUBPATHS || pathPointTotal(paths) > MAX_PATH_POINTS) {
    warn?.("pathTooComplex");
    return null;
  }
  const b = pathBounds(paths);
  if (!b) return null;
  let { x, y, w, h } = b;
  if (w < 0.01) {
    x -= 0.5;
    w = 1;
  }
  if (h < 0.01) {
    y -= 0.5;
    h = 1;
  }
  const lim = (v: number) => Math.abs(v) <= MAX_COORD;
  if (![x, y, x + w, y + h].every(lim)) {
    warn?.("pathTooComplex");
    return null;
  }
  const shifted = roundTo2(
    paths.map((sub) => ({ ...sub, points: sub.points.map((p) => ({ ...p, x: p.x - x, y: p.y - y })) })),
  );
  const r = (v: number) => Math.round(v * 100) / 100 || 0;
  const width = Math.max(0.01, r(w)), height = Math.max(0.01, r(h));
  return { paths: shifted, fillRule, viewBox: [0, 0, width, height], bounds: { x: r(x), y: r(y), w: width, h: height } };
}

/**
 * Geometría del nodo como **un** `path`: todas sus geometrías como subtrayectos del mismo trazado. Si tienen
 * reglas de relleno distintas devuelve `null`: T3 hace entonces un `group` con `geometryParts` +
 * `toPathGeometry` por parte (D6). Ilegible → `null` y aviso `unreadable`; demasiado complejo →
 * `pathTooComplex`.
 */
export function geometryPath(
  node: FigNodeProps,
  blobs: readonly Uint8Array[],
  which: "fill" | "stroke",
  warn?: (key: WarningKey) => void,
): FigPathGeometry | null {
  const geoms = (which === "fill" ? node.fillGeometry : node.strokeGeometry) ?? [];
  if (geoms.length === 0) return null;
  const parts = geometryParts(node, blobs, which);
  if (parts === TOO_COMPLEX) {
    warn?.("pathTooComplex");
    return null;
  }
  if (!parts) {
    warn?.("unreadable");
    return null;
  }
  const rules = new Set(parts.map((p) => p.fillRule));
  if (rules.size > 1) return null;
  return toPathGeometry(parts.flatMap((p) => p.paths), parts[0]!.fillRule, warn);
}
