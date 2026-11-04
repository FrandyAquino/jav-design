// Spec 034 · D10: trazador propio (TS puro, determinista) para «Vectorizar». Imagen RGBA → capas de color con
// subtrayectos (spec 020/023), acotado en píxeles, colores, iteraciones, anillos y puntos. Sin `Math.random`:
// mismas entradas → mismo resultado. Lo ejecuta el worker del editor; el servidor revalida el nodo (T2).
import { MAX_PATH_POINTS, MAX_SUBPATHS } from "../model/vector.ts";
import type { NodeInput } from "../model/schema.ts";
import type { PathPoint, SubPath } from "../model/types.ts";
import type { VectorDetail } from "./assets.ts";

export const TRACE_LIMITS = {
  maxSide: 512,
  samples: 65_536,
  iterations: 8,
  minColors: 2,
  maxColors: 16,
  maxPoints: 40_000,
  maxNodes: 17,
} as const;

export interface TraceOptions {
  colors: number;
  detail: VectorDetail;
  smooth: boolean;
}

export interface TraceLayer {
  /** `#rrggbb` */
  color: string;
  paths: SubPath[];
  /** Píxeles (de la imagen reducida) de este color, sin acumular. */
  area: number;
}

export interface TraceResult {
  /** Medidas de la imagen reducida (= `viewBox` de cada trazado). */
  width: number;
  height: number;
  /** De abajo arriba: área descendente. */
  layers: TraceLayer[];
  /** Se dejaron anillos fuera por algún tope. */
  trimmed: boolean;
}

/** Tolerancia de Ramer–Douglas–Peucker y área mínima de anillo (px² de la imagen reducida) por detalle. */
const DETAIL: Record<VectorDetail, { tolerance: number; minArea: number }> = {
  low: { tolerance: 1.6, minArea: 24 },
  medium: { tolerance: 0.9, minArea: 8 },
  high: { tolerance: 0.45, minArea: 3 },
};

/** Tope de vértices crudos (antes de simplificar) que se procesan en total: corta el trabajo en imágenes ruidosas. */
const MAX_RAW_VERTICES = 4_000_000;
/** Lado máximo del muestreo por píxel al reducir (≤ 4×4 lecturas por píxel destino). */
const DOWNSAMPLE_TAPS = 4;
/** Giro (radianes) a partir del cual un punto suavizado se queda en esquina. */
const CORNER_TURN = (80 * Math.PI) / 180;
const TRANSPARENT = 255;
/** Pasadas de simplificación por capa (tolerancia ×1, ×2, ×4, ×8) antes de recortar anillos por puntos. */
const TOLERANCE_PASSES = 4;

const clampInt = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v)));
const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
const hex2 = (v: number) => clampInt(v, 0, 255).toString(16).padStart(2, "0");

interface Reduced {
  w: number;
  h: number;
  /** RGB por píxel (3 bytes) */
  rgb: Uint8Array;
  /** 1 = opaco (alfa medio ≥ 128) */
  opaque: Uint8Array;
}

/** Reduce a ≤ `maxSide` de lado con media de caja (≤ 4×4 muestras por píxel); color ponderado por alfa. */
function reduce(rgba: Uint8ClampedArray, width: number, height: number): Reduced {
  const scale = Math.min(1, TRACE_LIMITS.maxSide / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const rgb = new Uint8Array(w * h * 3);
  const opaque = new Uint8Array(w * h);
  const sx = width / w, sy = height / h;
  const tx = Math.max(1, Math.min(DOWNSAMPLE_TAPS, Math.floor(sx))), ty = Math.max(1, Math.min(DOWNSAMPLE_TAPS, Math.floor(sy)));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let j = 0; j < ty; j++) {
        const py = Math.min(height - 1, Math.floor(y * sy + ((j + 0.5) * sy) / ty));
        for (let i = 0; i < tx; i++) {
          const px = Math.min(width - 1, Math.floor(x * sx + ((i + 0.5) * sx) / tx));
          const k = (py * width + px) * 4;
          const al = rgba[k + 3];
          r += rgba[k] * al;
          g += rgba[k + 1] * al;
          b += rgba[k + 2] * al;
          a += al;
        }
      }
      const o = y * w + x;
      const n = tx * ty;
      if (a / n >= 128) {
        opaque[o] = 1;
        rgb[o * 3] = Math.round(r / a);
        rgb[o * 3 + 1] = Math.round(g / a);
        rgb[o * 3 + 2] = Math.round(b / a);
      }
    }
  }
  return { w, h, rgb, opaque };
}

const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

/**
 * k-means determinista: ≤ 65 536 muestras con paso fijo, semillas en percentiles de luminancia, ≤ 8 iteraciones.
 * Devuelve la etiqueta de cada píxel (255 = transparente) y los centros que quedaron con píxeles.
 */
function quantize(img: Reduced, k: number): { labels: Uint8Array; centers: [number, number, number][]; counts: number[] } {
  const total = img.w * img.h;
  const opaqueIdx: number[] = [];
  for (let i = 0; i < total; i++) if (img.opaque[i]) opaqueIdx.push(i);
  const labels = new Uint8Array(total).fill(TRANSPARENT);
  if (opaqueIdx.length === 0) return { labels, centers: [], counts: [] };

  const step = Math.max(1, Math.ceil(opaqueIdx.length / TRACE_LIMITS.samples));
  const samples: number[] = [];
  for (let i = 0; i < opaqueIdx.length && samples.length < TRACE_LIMITS.samples; i += step) samples.push(opaqueIdx[i]);
  const px = (i: number) => [img.rgb[i * 3], img.rgb[i * 3 + 1], img.rgb[i * 3 + 2]] as const;

  const byLuma = samples.slice().sort((a, b) => {
    const [ar, ag, ab] = px(a), [br, bg, bb] = px(b);
    return luma(ar, ag, ab) - luma(br, bg, bb) || a - b;
  });
  let centers: [number, number, number][] = [];
  for (let c = 0; c < k; c++) {
    const [r, g, b] = px(byLuma[Math.min(byLuma.length - 1, Math.floor(((c + 0.5) / k) * byLuma.length))]);
    centers.push([r, g, b]);
  }

  const nearest = (r: number, g: number, b: number) => {
    let best = 0, bestD = Infinity;
    for (let c = 0; c < centers.length; c++) {
      const dr = r - centers[c][0], dg = g - centers[c][1], db = b - centers[c][2];
      const d = dr * dr + dg * dg + db * db;
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  };

  for (let it = 0; it < TRACE_LIMITS.iterations; it++) {
    const sum = centers.map(() => [0, 0, 0, 0]);
    for (const s of samples) {
      const [r, g, b] = px(s);
      const acc = sum[nearest(r, g, b)];
      acc[0] += r;
      acc[1] += g;
      acc[2] += b;
      acc[3]++;
    }
    let moved = false;
    const next = centers.map((c, i): [number, number, number] => {
      const n = sum[i][3];
      if (!n) return c;
      const m: [number, number, number] = [sum[i][0] / n, sum[i][1] / n, sum[i][2] / n];
      if (Math.abs(m[0] - c[0]) + Math.abs(m[1] - c[1]) + Math.abs(m[2] - c[2]) > 0.5) moved = true;
      return m;
    });
    centers = next;
    if (!moved) break;
  }

  // Centros con el mismo color en hex se funden (el primero gana): evita capas idénticas.
  const keyOf = (c: [number, number, number]) => c.map(hex2).join("");
  const seen = new Map<string, number>();
  const kept: [number, number, number][] = [];
  for (const c of centers) {
    const key = keyOf(c);
    if (!seen.has(key)) {
      seen.set(key, kept.length);
      kept.push(c);
    }
  }
  centers = kept;

  const counts = centers.map(() => 0);
  for (const i of opaqueIdx) {
    const [r, g, b] = px(i);
    const c = nearest(r, g, b);
    labels[i] = c;
    counts[c]++;
  }
  return { labels, centers, counts };
}

// ── Marching squares ────────────────────────────────────────────────────────────────────────────────────────
// Muestras en los centros de píxel; celdas de x = -1…w-1, y = -1…h-1 (fuera = vacío, así todo anillo se cierra).
// Bordes de celda: 0 = arriba, 1 = derecha, 2 = abajo, 3 = izquierda. Esquinas: a (arriba-izq), b, c, d (abajo-izq).
type Seg = readonly [number, number];
/** Pares de bordes por caso (bits a=8, b=4, c=2, d=1), orientados con lo lleno a la derecha (y hacia abajo). */
const CASES: readonly (readonly Seg[])[] = buildCases();

function buildCases(): Seg[][] {
  // Coordenadas locales: esquinas a(0,0) b(1,0) c(1,1) d(0,1); puntos medios de borde.
  const corner = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const mid = [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]];
  const edgeCorners = [[0, 1], [1, 2], [2, 3], [3, 0]];
  const out: Seg[][] = [];
  for (let c = 0; c < 16; c++) {
    const filled = [(c >> 3) & 1, (c >> 2) & 1, (c >> 1) & 1, c & 1];
    const cross = [0, 1, 2, 3].filter((e) => filled[edgeCorners[e][0]] !== filled[edgeCorners[e][1]]);
    let pairs: [number, number][] = [];
    if (cross.length === 2) pairs = [[cross[0], cross[1]]];
    else if (cross.length === 4) {
      // Silla: las esquinas llenas quedan separadas (conectividad 4 de lo lleno).
      pairs = filled[0] ? [[0, 3], [1, 2]] : [[0, 1], [2, 3]];
    }
    out.push(
      pairs.map(([e1, e2]) => {
        // Esquina de referencia: la compartida por los dos bordes o, si son opuestos, la «a».
        const shared = edgeCorners[e1].find((q) => edgeCorners[e2].includes(q));
        const ref = shared ?? 0;
        const [x1, y1] = mid[e1], [x2, y2] = mid[e2];
        const [qx, qy] = corner[ref];
        // Lado de ref respecto a e1→e2: con y hacia abajo, cross > 0 = a la derecha.
        const side = (x2 - x1) * (qy - y1) - (y2 - y1) * (qx - x1);
        const refRight = side > 0;
        return (refRight === !!filled[ref] ? [e1, e2] : [e2, e1]) as Seg;
      }),
    );
  }
  return out;
}

interface Ring {
  pts: number[]; // x0, y0, x1, y1, …
  area: number; // con signo
}

/** Anillos cerrados del contorno de `mask` (1 = dentro), en coordenadas de píxel [0, w] × [0, h]. */
function contours(mask: Uint8Array, w: number, h: number, budget: { vertices: number; cut: boolean }): Ring[] {
  const W = w + 2;
  const keyCount = (h + 2) * W * 2;
  const next = new Int32Array(keyCount).fill(-1);
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < w && y < h ? mask[y * w + x] : 0);
  // Claves de borde: horizontal entre esquinas (i, j)-(i+1, j); vertical entre (i, j)-(i, j+1).
  const hKey = (i: number, j: number) => ((j + 1) * W + (i + 1)) * 2;
  const vKey = (i: number, j: number) => ((j + 1) * W + (i + 1)) * 2 + 1;
  const edgeKey = (x: number, y: number, e: number) =>
    e === 0 ? hKey(x, y) : e === 1 ? vKey(x + 1, y) : e === 2 ? hKey(x, y + 1) : vKey(x, y);
  const starts: number[] = [];
  for (let y = -1; y < h; y++) {
    for (let x = -1; x < w; x++) {
      const c = (at(x, y) << 3) | (at(x + 1, y) << 2) | (at(x + 1, y + 1) << 1) | at(x, y + 1);
      if (c === 0 || c === 15) continue;
      for (const [e1, e2] of CASES[c]) {
        const k1 = edgeKey(x, y, e1);
        next[k1] = edgeKey(x, y, e2);
        starts.push(k1);
      }
    }
  }
  const point = (key: number): [number, number] => {
    const cell = key >> 1;
    const i = (cell % W) - 1, j = Math.floor(cell / W) - 1;
    // Centro de píxel = (i + 0.5, j + 0.5); punto medio entre dos centros vecinos.
    return key & 1 ? [i + 0.5, j + 1] : [i + 1, j + 0.5];
  };
  const rings: Ring[] = [];
  for (const s of starts) {
    if (next[s] < 0) continue;
    const pts: number[] = [];
    let k = s;
    while (next[k] >= 0) {
      const [px, py] = point(k);
      pts.push(px, py);
      const n = next[k];
      next[k] = -1;
      k = n;
    }
    budget.vertices -= pts.length / 2;
    if (budget.vertices < 0) {
      budget.cut = true;
      return rings;
    }
    if (pts.length < 6) continue;
    rings.push({ pts: collinear(pts), area: signedArea(pts) });
  }
  return rings;
}

function signedArea(pts: readonly number[]): number {
  let a = 0;
  const n = pts.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += pts[i * 2] * pts[j * 2 + 1] - pts[j * 2] * pts[i * 2 + 1];
  }
  return a / 2;
}

/** Quita los vértices alineados exactamente (rectas de marching squares). */
function collinear(pts: number[]): number[] {
  const n = pts.length / 2;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = (i - 1 + n) % n, q = (i + 1) % n;
    const ax = pts[i * 2] - pts[p * 2], ay = pts[i * 2 + 1] - pts[p * 2 + 1];
    const bx = pts[q * 2] - pts[i * 2], by = pts[q * 2 + 1] - pts[i * 2 + 1];
    if (Math.abs(ax * by - ay * bx) > 1e-9) out.push(pts[i * 2], pts[i * 2 + 1]);
  }
  return out.length >= 6 ? out : pts;
}

/** Ramer–Douglas–Peucker sobre un anillo cerrado (iterativo, sin recursión). */
function simplifyRing(pts: readonly number[], tol: number): number[] {
  const n = pts.length / 2;
  if (n <= 3) return pts.slice();
  // Partir por el vértice 0 y el más lejano a él.
  let far = 0, farD = -1;
  for (let i = 1; i < n; i++) {
    const d = (pts[i * 2] - pts[0]) ** 2 + (pts[i * 2 + 1] - pts[1]) ** 2;
    if (d > farD) {
      farD = d;
      far = i;
    }
  }
  const keep = new Uint8Array(n + 1);
  keep[0] = keep[far] = keep[n] = 1;
  const X = (i: number) => pts[(i % n) * 2], Y = (i: number) => pts[(i % n) * 2 + 1];
  const tol2 = tol * tol;
  const stack: [number, number][] = [[0, far], [far, n]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    if (b - a < 2) continue;
    const ax = X(a), ay = Y(a), dx = X(b) - ax, dy = Y(b) - ay;
    const len2 = dx * dx + dy * dy;
    let idx = -1, best = tol2;
    for (let i = a + 1; i < b; i++) {
      const px = X(i) - ax, py = Y(i) - ay;
      const d = len2 > 0 ? (px * dy - py * dx) ** 2 / len2 : px * px + py * py;
      if (d > best) {
        best = d;
        idx = i;
      }
    }
    if (idx >= 0) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i * 2], pts[i * 2 + 1]);
  return out;
}

/** Anillo → subtrayecto cerrado; con `smooth`, manejadores de Catmull-Rom (las esquinas cerradas se respetan). */
function toSubPath(pts: readonly number[], smooth: boolean): SubPath {
  const n = pts.length / 2;
  const points: PathPoint[] = [];
  for (let i = 0; i < n; i++) {
    const x = pts[i * 2], y = pts[i * 2 + 1];
    const p: PathPoint = { x: r2(x), y: r2(y) };
    if (smooth) {
      const pi = (i - 1 + n) % n, ni = (i + 1) % n;
      const px = pts[pi * 2], py = pts[pi * 2 + 1], nx = pts[ni * 2], ny = pts[ni * 2 + 1];
      const a1 = Math.atan2(y - py, x - px), a2 = Math.atan2(ny - y, nx - x);
      let turn = Math.abs(a2 - a1);
      if (turn > Math.PI) turn = 2 * Math.PI - turn;
      if (turn < CORNER_TURN) {
        // Manejador de Catmull-Rom (tensión 1/6), recortado a un tercio del lado más corto para no hacer bucles.
        let hx = (nx - px) / 6, hy = (ny - py) / 6;
        const lim = Math.min(Math.hypot(x - px, y - py), Math.hypot(nx - x, ny - y)) / 3;
        const len = Math.hypot(hx, hy);
        if (len > lim && len > 0) {
          hx *= lim / len;
          hy *= lim / len;
        }
        const ox = r2(hx), oy = r2(hy);
        if (ox !== 0 || oy !== 0) {
          p.in = [r2(-hx), r2(-hy)];
          p.out = [ox, oy];
          p.type = "smooth";
        }
      }
    }
    points.push(p);
  }
  return { points, closed: true };
}

function validInput(rgba: unknown, width: number, height: number): boolean {
  return (
    rgba instanceof Uint8ClampedArray &&
    Number.isInteger(width) && Number.isInteger(height) && width >= 1 && height >= 1 &&
    rgba.length === width * height * 4
  );
}

/**
 * Imagen RGBA → capas de color (D10). Reduce a ≤ 512 px, cuantiza a `colors` (2…16), traza por color con máscara
 * acumulada (ese color y todos los de encima, sin rendijas), descarta anillos pequeños, simplifica (RDP) y, con
 * `smooth`, pone cúbicas. Topes: ≤ 100 subtrayectos y ≤ 5000 puntos por capa, ≤ 40 000 en total (se quedan los
 * anillos de más área; `trimmed` lo avisa). Entrada inválida → resultado vacío.
 */
export function traceImage(rgba: Uint8ClampedArray, width: number, height: number, o: TraceOptions): TraceResult {
  if (!validInput(rgba, width, height)) return { width: 1, height: 1, layers: [], trimmed: false };
  const k = clampInt(Number.isFinite(o.colors) ? o.colors : 6, TRACE_LIMITS.minColors, TRACE_LIMITS.maxColors);
  const detail = DETAIL[o.detail] ?? DETAIL.medium;
  const img = reduce(rgba, width, height);
  const { labels, centers, counts } = quantize(img, k);

  // Orden de pintado: área descendente (abajo el mayor). rank[c] = posición de la capa del centro c.
  const order = centers.map((_, i) => i).filter((i) => counts[i] > 0).sort((a, b) => counts[b] - counts[a] || a - b);
  const rank = new Int16Array(centers.length).fill(-1);
  order.forEach((c, r) => (rank[c] = r));

  const budget = { vertices: MAX_RAW_VERTICES, cut: false };
  let trimmed = false;
  const total = img.w * img.h;
  const mask = new Uint8Array(total);
  interface Candidate { layer: number; ring: number[]; area: number }
  const perLayer: Candidate[][] = [];
  for (let r = 0; r < order.length; r++) {
    for (let i = 0; i < total; i++) {
      const l = labels[i];
      mask[i] = l !== TRANSPARENT && rank[l] >= r ? 1 : 0;
    }
    const rings = (budget.cut ? [] : contours(mask, img.w, img.h, budget)).filter((ring) => Math.abs(ring.area) >= detail.minArea);
    rings.sort((a, b) => Math.abs(b.area) - Math.abs(a.area));
    // Topes por trazado: ≤ MAX_SUBPATHS anillos, ≤ MAX_PATH_POINTS puntos. Si no caben los puntos, se vuelve a
    // simplificar con el doble de tolerancia (hasta ×8) antes de dejar anillos fuera.
    let kept: Candidate[] = [];
    let dropped = false;
    for (let pass = 0, tol = detail.tolerance; pass < TOLERANCE_PASSES; pass++, tol *= 2) {
      kept = [];
      dropped = false;
      let pts = 0;
      let overPoints = false;
      for (const ring of rings) {
        if (kept.length >= MAX_SUBPATHS) {
          dropped = true;
          break;
        }
        const simple = simplifyRing(ring.pts, tol);
        if (simple.length < 6) continue;
        const n = simple.length / 2;
        if (pts + n > MAX_PATH_POINTS) {
          dropped = overPoints = true;
          continue;
        }
        kept.push({ layer: r, ring: simple, area: Math.abs(ring.area) });
        pts += n;
      }
      if (!overPoints) break;
    }
    if (dropped) trimmed = true;
    perLayer.push(kept);
  }
  if (budget.cut) trimmed = true;

  // Tope global de puntos: entran primero los anillos de más área, de cualquier capa.
  const all = perLayer.flat().sort((a, b) => b.area - a.area || a.layer - b.layer);
  let used = 0;
  const admitted = new Set<Candidate>();
  for (const c of all) {
    const n = c.ring.length / 2;
    if (used + n > TRACE_LIMITS.maxPoints) {
      trimmed = true;
      continue;
    }
    admitted.add(c);
    used += n;
  }

  const layers: TraceLayer[] = [];
  for (let r = 0; r < order.length && layers.length < TRACE_LIMITS.maxNodes - 1; r++) {
    const rings = perLayer[r].filter((c) => admitted.has(c));
    if (!rings.length) continue;
    const c = centers[order[r]];
    layers.push({ color: `#${c.map(hex2).join("")}`, paths: rings.map((x) => toSubPath(x.ring, o.smooth)), area: counts[order[r]] });
  }
  return { width: img.w, height: img.h, layers, trimmed };
}

/** Puntos totales de un resultado (lo cuenta el cliente para el informe y el servidor para revalidar). */
export function tracePointCount(r: TraceResult): number {
  let n = 0;
  for (const l of r.layers) for (const s of l.paths) n += s.points.length;
  return n;
}

const NAME_MAX = 60;

/** Resultado → `frame` con un `path` por color (`evenodd`, `viewBox` del tamaño reducido), del tamaño pedido. */
export function traceToNode(r: TraceResult, o: { name: string; width: number; height: number }): NodeInput {
  const size = (v: number) => (Number.isFinite(v) && v > 0 ? r2(v) : 1);
  const width = size(o.width), height = size(o.height);
  const raw = typeof o.name === "string" ? o.name.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim() : "";
  const name = ([...raw].length > NAME_MAX ? [...raw].slice(0, NAME_MAX - 1).join("").trimEnd() + "…" : raw) || "Vector";
  return {
    type: "frame",
    name,
    width,
    height,
    clip: true,
    children: r.layers.map((l, i) => ({
      type: "path",
      name: `Color ${i + 1}`,
      x: 0,
      y: 0,
      width,
      height,
      viewBox: [0, 0, r.width, r.height],
      fillRule: "evenodd",
      fill: l.color,
      paths: l.paths,
    })),
  };
}
