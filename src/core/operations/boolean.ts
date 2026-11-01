import { BOOLEAN_NAMES, booleanProblem, uniqueIds, type BooleanOperation } from "./booleanCheck.ts";
import { clip, type ClipMultiPolygon, type ClipPair, type ClipRing } from "./clip.ts";
import { isFreeChild } from "../model/layout.ts";
import { flattenCubic, isStraight, pathBounds, roundTo2, segmentsOf, subCubic, type Segment, type Vec } from "../model/path.ts";
import { JavValidationError, type NodeInput } from "../model/schema.ts";
import { shapeOutline, type ShapeRadius } from "../model/shapes.ts";
import { apply, nodeMatrix } from "../model/transform.ts";
import { locate, type Located } from "../model/tree.ts";
import type { JavDocument, JavNode, NodeProps, PathPoint, SubPath } from "../model/types.ts";
import { MAX_BOOLEAN_OPERANDS, MAX_FLATTEN_VERTICES, MAX_PATH_POINTS } from "../model/vector.ts";
import { resolveNumber } from "../render/resolve.ts";
import { modesAt } from "../render/theme.ts";

export { BOOLEAN_NAMES, BOOLEAN_OPERATIONS, booleanProblem, type BooleanOperation } from "./booleanCheck.ts";

/**
 * Operaciones booleanas destructivas (spec 020 · D6): el resultado es un `path` nuevo en el espacio del
 * padre; quien llama (la op `boolean`) borra los operandos e inserta el resultado en el mismo lote.
 * Las formas se aplanan, se recortan con `clip.ts` y luego se reconstruyen sus curvas originales.
 */

/** Tolerancia de aplanado en px del padre. */
export const FLATTEN_TOLERANCE = 0.25;

/** Claves de estilo que el resultado hereda del operando de abajo. */
const INHERITED_KEYS = [
  "fill", "stroke", "shadow", "blur", "backdropBlur", "blendMode", "opacity", "strokeCap", "strokeJoin",
  "constraintX", "constraintY", "absolute",
] as const satisfies readonly (keyof NodeProps)[];

export interface BooleanResult {
  /** Padre de los operandos (null = raíz de la página). */
  parentId: string | null;
  /** Página de los operandos. */
  page: string;
  /** Índice de inserción entre los hermanos que quedan tras borrar los operandos. */
  index: number;
  /** Nodo `path` listo para `insert` (sin id). */
  node: NodeInput;
}

// ---------------------------------------------------------------------------
// Contornos en el espacio del padre

/** Tamaño numérico de un eje (un `$var` se resuelve; «fill»/«hug» no tienen tamaño propio aquí). */
function sizeOf(doc: JavDocument, v: unknown, modes: ReturnType<typeof modesAt>): number {
  if (typeof v === "number") return Math.max(0, v);
  if (typeof v === "string" && v.startsWith("$")) return Math.max(0, resolveNumber(doc, v, 0, modes));
  return 0;
}

function radiusOf(doc: JavDocument, node: JavNode, modes: ReturnType<typeof modesAt>): ShapeRadius | undefined {
  const r = node.radius;
  if (r === undefined) return undefined;
  if (Array.isArray(r)) {
    const [a, b, c, d] = r.map((v) => Math.max(0, resolveNumber(doc, v, 0, modes)));
    return [a!, b!, c!, d!];
  }
  return Math.max(0, resolveNumber(doc, r, 0, modes));
}

/** Segmentos del contorno del operando en el espacio del padre (subtrayectos abiertos se cierran). */
function operandSegments(doc: JavDocument, node: JavNode): Segment[][] {
  const modes = modesAt(doc, node.id);
  const w = sizeOf(doc, node.width, modes);
  const h = sizeOf(doc, node.height, modes);
  const outline = shapeOutline(node, w, h, radiusOf(doc, node, modes)) ?? [];
  // Afín desde el centro de la caja: exacto en béziers (sus puntos de control se transforman igual).
  const M = nodeMatrix(node);
  const ox = (node.x ?? 0) + w / 2, oy = (node.y ?? 0) + h / 2;
  const map = (p: Vec): Vec => {
    const q = apply(M, { x: p.x - w / 2, y: p.y - h / 2 });
    return { x: q.x + ox, y: q.y + oy };
  };
  return outline
    .filter((sub) => sub.points.length >= 2)
    .map((sub, i) =>
      segmentsOf({ ...sub, closed: true }, i).map((s) => ({ ...s, p0: map(s.p0), c1: map(s.c1), c2: map(s.c2), p1: map(s.p1) })),
    );
}

// ---------------------------------------------------------------------------
// Tabla de vértices aplanados (para reconstruir las curvas)

interface FlatRef {
  /** Segmento original (índice global). */
  seg: number;
  /** Índice en su aplanado (fraccionario en una intersección sobre una cuerda). */
  k: number;
  t: number;
}

const KEY_SCALE = 1e4;
const keyOf = (x: number, y: number) => `${Math.round(x * KEY_SCALE)},${Math.round(y * KEY_SCALE)}`;
const ON_CHORD = 1e-3;

/** «50 000»: separador de miles fijo (no depende del ICU del proceso). */
const thousands = (v: number) => String(v).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

class FlatTable {
  readonly segments: Segment[] = [];
  readonly flats: { p: Vec; t: number }[][] = [];
  private readonly map = new Map<string, FlatRef[]>();
  vertices = 0;

  /** Aplana un subtrayecto cerrado, registra sus vértices y devuelve su anillo (sin repetir el primero). */
  addRing(segs: Segment[]): ClipRing {
    const ring: ClipRing = [];
    for (const s of segs) {
      const seg = this.segments.length;
      const flat = flattenCubic(s, FLATTEN_TOLERANCE);
      this.segments.push(s);
      this.flats.push(flat);
      flat.forEach((f, k) => {
        const key = keyOf(f.p.x, f.p.y);
        const list = this.map.get(key);
        const ref = { seg, k, t: f.t };
        if (list) list.push(ref);
        else this.map.set(key, [ref]);
        // El último vértice de un segmento es el primero del siguiente: no se repite en el anillo.
        if (k < flat.length - 1) ring.push([f.p.x, f.p.y]);
      });
      this.vertices += flat.length - 1;
      if (this.vertices > MAX_FLATTEN_VERTICES) {
        throw new JavValidationError(`Formas demasiado complejas para combinarlas (más de ${thousands(MAX_FLATTEN_VERTICES)} vértices)`);
      }
    }
    return ring;
  }

  /** Referencias de un vértice del resultado (tolera el redondeo de la clave mirando las vecinas). */
  lookup(p: Vec): FlatRef[] {
    const direct = this.map.get(keyOf(p.x, p.y));
    if (direct) return direct;
    const kx = Math.round(p.x * KEY_SCALE), ky = Math.round(p.y * KEY_SCALE);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const hit = this.map.get(`${kx + dx},${ky + dy}`);
        if (hit) return hit.filter((r) => dist(this.flats[r.seg]![r.k]!.p, p) < 2 / KEY_SCALE);
      }
    }
    return [];
  }

  /** Un punto del resultado sobre una cuerda vecina de `ref` (intersección dentro de una curva aplanada). */
  onChordNear(ref: FlatRef, p: Vec): FlatRef | null {
    const flat = this.flats[ref.seg]!;
    const k = Math.round(ref.k);
    for (const [a, b] of [[k - 1, k], [k, k + 1]] as const) {
      if (a < 0 || b >= flat.length) continue;
      const A = flat[a]!, B = flat[b]!;
      const f = chordParam(A.p, B.p, p);
      if (f !== null) return { seg: ref.seg, k: a + f, t: A.t + f * (B.t - A.t) };
    }
    return null;
  }

  /** ¿Siguen los vértices aplanados entre `ka` y `kb` la recta entre ellos? (la librería quita colineales). */
  chordFollows(seg: number, ka: number, kb: number): boolean {
    const flat = this.flats[seg]!;
    const lo = Math.min(ka, kb), hi = Math.max(ka, kb);
    const A = pointAt(flat, lo), B = pointAt(flat, hi);
    for (let k = Math.floor(lo) + 1; k < hi; k++) if (distToSegment(flat[k]!.p, A, B) > ON_CHORD) return false;
    return true;
  }
}

const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

function pointAt(flat: { p: Vec }[], k: number): Vec {
  const i = Math.floor(k), f = k - i;
  const a = flat[i]!.p;
  if (f === 0 || i + 1 >= flat.length) return a;
  const b = flat[i + 1]!.p;
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}

/** Parámetro (0, 1) de `p` sobre el segmento AB si está en él (± ON_CHORD); null si no. */
function chordParam(A: Vec, B: Vec, p: Vec): number | null {
  const dx = B.x - A.x, dy = B.y - A.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return null;
  const f = ((p.x - A.x) * dx + (p.y - A.y) * dy) / len2;
  if (f <= 0 || f >= 1) return null;
  const off = Math.abs((p.x - A.x) * dy - (p.y - A.y) * dx) / Math.sqrt(len2);
  return off <= ON_CHORD ? f : null;
}

function distToSegment(p: Vec, A: Vec, B: Vec): number {
  const dx = B.x - A.x, dy = B.y - A.y;
  const len2 = dx * dx + dy * dy;
  const f = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - A.x) * dx + (p.y - A.y) * dy) / len2));
  return Math.hypot(p.x - (A.x + dx * f), p.y - (A.y + dy * f));
}

// ---------------------------------------------------------------------------
// Reconstrucción de curvas

interface EdgeOn {
  seg: number;
  a: FlatRef;
  b: FlatRef;
}

interface Piece {
  start: Vec;
  /** Puntos de control absolutos; ausentes = recta. */
  c1?: Vec;
  c2?: Vec;
}

/** Arista del resultado que recorre un segmento original, prefiriendo seguir con el de la arista anterior. */
function edgeOn(table: FlatTable, from: FlatRef[], to: FlatRef[], prev: EdgeOn | null): EdgeOn | null {
  let best: EdgeOn | null = null;
  for (const a of from) {
    for (const b of to) {
      if (a.seg !== b.seg || a.k === b.k) continue;
      if (Math.abs(a.k - b.k) > 1 && !table.chordFollows(a.seg, a.k, b.k)) continue;
      const cand = { seg: a.seg, a, b };
      if (prev && prev.seg === a.seg && prev.b.k === a.k && Math.sign(prev.b.k - prev.a.k) === Math.sign(b.k - a.k)) return cand;
      best ??= cand;
    }
  }
  return best;
}

const sameEdge = (x: EdgeOn | null, y: EdgeOn | null) => x === y || (!!x && !!y && x.seg === y.seg && x.a === y.a && x.b === y.b);

const continues = (prev: EdgeOn | null, next: EdgeOn | null) =>
  !!prev && !!next && prev.seg === next.seg && prev.b.k === next.a.k && Math.sign(prev.b.k - prev.a.k) === Math.sign(next.b.k - next.a.k);

function rebuildRing(table: FlatTable, ring: ClipRing): PathPoint[] {
  const verts: Vec[] = ring.map(([x, y]) => ({ x, y }));
  if (verts.length > 1 && dist(verts[0]!, verts[verts.length - 1]!) === 0) verts.pop();
  const n = verts.length;
  if (n < 3) return [];

  const refs = verts.map((v) => table.lookup(v));
  // Intersecciones (no están en la tabla) sobre una cuerda de una curva vecina: así la curva llega hasta ellas.
  for (let i = 0; i < n; i++) {
    if (refs[i]!.length) continue;
    const near = [...refs[(i - 1 + n) % n]!, ...refs[(i + 1) % n]!];
    const extra: FlatRef[] = [];
    for (const r of near) {
      const hit = table.onChordNear(r, verts[i]!);
      if (hit && !extra.some((e) => e.seg === hit.seg)) extra.push(hit);
    }
    refs[i] = extra;
  }

  // Cada arista prefiere continuar la anterior; la primera, la última (el anillo es cerrado). Primero se
  // encadena sin preferencia para conocer la última y, si eso cambia la primera, se vuelve a encadenar.
  const edges: (EdgeOn | null)[] = new Array(n).fill(null);
  const chainFrom = (first: EdgeOn | null) => {
    edges[0] = first;
    for (let i = 1; i < n; i++) edges[i] = edgeOn(table, refs[i]!, refs[(i + 1) % n]!, edges[i - 1]!);
  };
  chainFrom(edgeOn(table, refs[0]!, refs[1]!, null));
  const closing = edgeOn(table, refs[0]!, refs[1]!, edges[n - 1]!);
  if (!sameEdge(closing, edges[0]!)) chainFrom(closing);

  // Empieza en un límite de racha para no partir una curva en dos.
  let start = 0;
  for (let i = 0; i < n; i++) {
    if (!continues(edges[(i - 1 + n) % n]!, edges[i]!)) {
      start = i;
      break;
    }
  }

  const pieces: Piece[] = [];
  let i = 0;
  while (i < n) {
    const from = (start + i) % n;
    const e = edges[from]!;
    let len = 1;
    if (e) while (i + len < n && continues(edges[(start + i + len - 1) % n]!, edges[(start + i + len) % n]!)) len++;
    const to = (from + len) % n;
    const p0 = verts[from]!, p1 = verts[to]!;
    const seg = e ? table.segments[e.seg]! : null;
    if (e && seg && !isStraight(seg)) {
      const last = edges[(from + len - 1) % n]!;
      const piece = subCubic(seg, e.a.t, last.b.t);
      // Los extremos son los del resultado (exactos en las intersecciones); los controles, los de la curva.
      const off0 = { x: p0.x - piece.p0.x, y: p0.y - piece.p0.y };
      const off1 = { x: p1.x - piece.p1.x, y: p1.y - piece.p1.y };
      pieces.push({ start: p0, c1: { x: piece.c1.x + off0.x, y: piece.c1.y + off0.y }, c2: { x: piece.c2.x + off1.x, y: piece.c2.y + off1.y } });
    } else {
      pieces.push({ start: p0 });
    }
    i += len;
  }
  return piecesToPoints(pieces);
}

const SMOOTH_COS = Math.cos((0.5 * Math.PI) / 180);

function piecesToPoints(pieces: Piece[]): PathPoint[] {
  const m = pieces.length;
  const pts: PathPoint[] = pieces.map((p) => ({ x: p.start.x, y: p.start.y }));
  pieces.forEach((p, i) => {
    if (!p.c1 || !p.c2) return;
    const a = pts[i]!, b = pts[(i + 1) % m]!;
    a.out = [p.c1.x - a.x, p.c1.y - a.y];
    b.in = [p.c2.x - b.x, p.c2.y - b.y];
  });
  return removeCollinear(pts).map((p) => {
    if (p.in && p.out) {
      const li = Math.hypot(p.in[0], p.in[1]), lo = Math.hypot(p.out[0], p.out[1]);
      if (li > 0 && lo > 0 && -(p.in[0] * p.out[0] + p.in[1] * p.out[1]) / (li * lo) >= SMOOTH_COS) p.type = "smooth";
    }
    return p;
  });
}

const hasHandle = (h: [number, number] | undefined) => !!h && (h[0] !== 0 || h[1] !== 0);

/** Quita puntos de esquina sin manejadores alineados con sus vecinos (también los duplicados). */
function removeCollinear(input: PathPoint[]): PathPoint[] {
  const pts = [...input];
  let changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    for (let i = 0; i < pts.length && pts.length > 3; i++) {
      const prev = pts[(i - 1 + pts.length) % pts.length]!, p = pts[i]!, next = pts[(i + 1) % pts.length]!;
      if (hasHandle(p.in) || hasHandle(p.out) || hasHandle(prev.out) || hasHandle(next.in)) continue;
      const ax = p.x - prev.x, ay = p.y - prev.y, bx = next.x - p.x, by = next.y - p.y;
      const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
      const straight = la < 1e-9 || lb < 1e-9 || (Math.abs(ax * by - ay * bx) / (la * lb) < 1e-6 && ax * bx + ay * by > 0);
      if (straight) {
        pts.splice(i, 1);
        changed = true;
        i--;
      }
    }
  }
  return pts;
}

// ---------------------------------------------------------------------------
// Operación

const EMPTY: Readonly<Record<BooleanOperation, string>> = {
  union: "El resultado está vacío",
  subtract: "La resta lo borra todo",
  intersect: "La intersección está vacía: las formas no se tocan",
  exclude: "El resultado está vacío",
};

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const r2 = (v: number) => Math.round(v * 100) / 100 || 0;

export interface BooleanOptions {
  /** Nombre del resultado; por defecto el de la operación («Unión»…). */
  name?: string;
}

/**
 * Combina `ids` (orden indiferente: manda el de apilado, índice menor = abajo) y devuelve el `path`
 * resultante con dónde insertarlo. Lanza `JavValidationError` con el motivo de `booleanProblem` o con
 * los de la operación (vacío, demasiados vértices o puntos). No modifica el documento.
 */
export function booleanNode(doc: JavDocument, ids: readonly string[], operation: BooleanOperation, options: BooleanOptions = {}): BooleanResult {
  const problem = booleanProblem(doc, ids);
  if (problem) throw new JavValidationError(problem);
  const located = uniqueIds(ids).map((id) => locate(doc, id)!).sort((a, b) => a.index - b.index);
  const bottom = located[0]!, top = located[located.length - 1]!;

  const table = new FlatTable();
  const regions: ClipMultiPolygon[] = located.map(({ node }) => {
    const fillRule = node.type === "path" ? (node.fillRule ?? "nonzero") : "nonzero";
    const rings = operandSegments(doc, node).map((segs) => table.addRing(segs)).filter((r) => r.length >= 3);
    if (rings.length <= 1) return rings.map((r) => [r]);
    const [first, ...rest] = rings.map((r): ClipMultiPolygon => [[r]]);
    return run(() => clip(fillRule === "evenodd" ? "xor" : "union", first!, ...rest));
  });

  const [first, ...rest] = regions;
  const result = run(() => {
    switch (operation) {
      case "union": return clip("union", first!, ...rest);
      case "intersect": return clip("intersection", first!, ...rest);
      case "exclude": return clip("xor", first!, ...rest);
      case "subtract": return clip("difference", first!, ...rest);
    }
  });

  const paths: SubPath[] = [];
  for (const polygon of result) {
    for (const ring of polygon) {
      const points = rebuildRing(table, ring as ClipPair[]);
      if (points.length >= 3) paths.push({ points, closed: true });
    }
  }
  if (!paths.length) throw new JavValidationError(EMPTY[operation]);
  const total = paths.reduce((s, p) => s + p.points.length, 0);
  if (total > MAX_PATH_POINTS) {
    throw new JavValidationError(`El resultado tiene demasiados puntos (${total}; máximo ${MAX_PATH_POINTS})`);
  }

  const b = pathBounds(paths)!;
  const shifted = roundTo2(paths.map((sub) => ({ ...sub, points: sub.points.map((p) => ({ ...p, x: p.x - b.x, y: p.y - b.y })) })));
  const width = r2(b.w), height = r2(b.h);
  const node: NodeInput = {
    type: "path",
    name: options.name?.trim() || BOOLEAN_NAMES[operation],
    x: r2(b.x),
    y: r2(b.y),
    width,
    height,
    viewBox: [0, 0, width, height],
    paths: shifted,
    fillRule: "evenodd",
  };
  const style = node as Record<string, unknown>;
  for (const key of INHERITED_KEYS) {
    const v = bottom.node[key];
    if (v !== undefined) style[key] = clone(v);
  }
  return {
    parentId: bottom.parent?.id ?? null,
    page: bottom.page.id,
    index: top.index - (located.length - 1),
    node,
  };
}

/** La librería puede lanzar con geometría degenerada: se traduce a un error del lote. */
function run(fn: () => ClipMultiPolygon): ClipMultiPolygon {
  try {
    return fn();
  } catch (e) {
    if (e instanceof JavValidationError) throw e;
    throw new JavValidationError("No se pudieron combinar las formas: la geometría es degenerada");
  }
}
