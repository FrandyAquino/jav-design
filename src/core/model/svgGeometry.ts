/**
 * Geometría de la importación de SVG (spec 023 · D2), pura: matrices afines, `transform`, `viewBox` con
 * `preserveAspectRatio`, longitudes y formas básicas → subtrayectos. Los números se leen con un analizador
 * lineal propio (sin expresiones regulares sobre la entrada).
 */
import type { PathPoint, SubPath } from "./types.ts";
import { ellipsePaths, KAPPA } from "./shapes.ts";
import type { SvgElement } from "./svgXml.ts";

/** Matriz afín de SVG `[a, b, c, d, e, f]`: x′ = a·x + c·y + e, y′ = b·x + d·y + f. */
export type Affine = [a: number, b: number, c: number, d: number, e: number, f: number];

export const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];
const EPS = 1e-9;

/** `m · n`: aplica primero `n` y luego `m` (como `transform="m n"` en SVG). */
export function multiplyAffine(m: Affine, n: Affine): Affine {
  const [a, b, c, d, e, f] = m;
  const [a2, b2, c2, d2, e2, f2] = n;
  return [a * a2 + c * b2, b * a2 + d * b2, a * c2 + c * d2, b * c2 + d * d2, a * e2 + c * f2 + e, b * e2 + d * f2 + f];
}

export const translateAffine = (x: number, y: number): Affine => [1, 0, 0, 1, x, y];

export function applyAffinePoint(m: Affine, x: number, y: number): { x: number; y: number } {
  return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
}

/** Transforma subtrayectos: puntos con la matriz entera y manejadores (relativos) con su parte lineal. Exacto para cúbicas. */
export function applyAffine(paths: readonly SubPath[], m: Affine): SubPath[] {
  const [a, b, c, d, e, f] = m;
  const lin = (h: [number, number]): [number, number] => [a * h[0] + c * h[1], b * h[0] + d * h[1]];
  return paths.map((sub) => {
    const points = sub.points.map((p) => {
      const q: PathPoint = { x: a * p.x + c * p.y + e, y: b * p.x + d * p.y + f };
      if (p.in) q.in = lin(p.in);
      if (p.out) q.out = lin(p.out);
      if (p.type) q.type = p.type;
      return q;
    });
    return sub.closed ? { points, closed: true } : { points };
  });
}

/** Determinante de la parte lineal (área). */
export const affineDet = (m: Affine): number => m[0] * m[3] - m[1] * m[2];

/**
 * Qué conserva la matriz: `translate-scale` (sin giro ni sesgo, escalas positivas), `rotate-uniform` (giro
 * con escala uniforme positiva, sin sesgo ni volteo) o `general` (todo lo demás).
 */
export function affineKind(m: Affine): "translate-scale" | "rotate-uniform" | "general" {
  const [a, b, c, d] = m;
  const tol = 1e-6 * Math.max(1, Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d));
  if (Math.abs(b) <= tol && Math.abs(c) <= tol && a > tol && d > tol) return "translate-scale";
  if (Math.abs(a - d) <= tol && Math.abs(b + c) <= tol && a * a + b * b > tol * tol) return "rotate-uniform";
  return "general";
}

/** Escala y giro (grados, horario en pantalla) de una matriz `rotate-uniform`. */
export function rotationScale(m: Affine): { scale: number; rotation: number } {
  return { scale: Math.hypot(m[0], m[1]), rotation: (Math.atan2(m[1], m[0]) * 180) / Math.PI };
}

/**
 * Descompone una matriz sin sesgo (columnas ortogonales) en `R(rotation) · S(sx, ±sy)`; `flipY` si la parte
 * lineal invierte la orientación. `null` si hay sesgo o es degenerada.
 */
export function decomposeNoSkew(m: Affine): { sx: number; sy: number; rotation: number; flipY: boolean } | null {
  const [a, b, c, d] = m;
  const sx = Math.hypot(a, b);
  const sy = Math.hypot(c, d);
  if (sx < EPS || sy < EPS) return null;
  if (Math.abs(a * c + b * d) > 1e-6 * sx * sy) return null;
  return { sx, sy, rotation: (Math.atan2(b, a) * 180) / Math.PI, flipY: affineDet(m) < 0 };
}

// ── Números ──────────────────────────────────────────────────────────────────────────────────

const isDigit = (c: string | undefined) => c !== undefined && c >= "0" && c <= "9";
const isSep = (c: string | undefined) => c === " " || c === "\n" || c === "\t" || c === "\r" || c === "\f";

/** Lector de números de SVG (`1e-3`, `.5.5`, `-1-2`) sobre `s` desde `pos`. */
class NumberReader {
  i = 0;
  constructor(private s: string) {}
  skipSpace() {
    while (this.i < this.s.length && isSep(this.s[this.i])) this.i++;
  }
  skipSep() {
    this.skipSpace();
    if (this.s[this.i] === ",") {
      this.i++;
      this.skipSpace();
    }
  }
  done(): boolean {
    this.skipSpace();
    return this.i >= this.s.length;
  }
  peek(): string | undefined {
    return this.s[this.i];
  }
  /** Número o `null` si no hay uno aquí. No consume separadores. */
  number(): number | null {
    const s = this.s;
    const start = this.i;
    let k = start;
    if (s[k] === "+" || s[k] === "-") k++;
    let digits = 0;
    while (isDigit(s[k])) { k++; digits++; }
    if (s[k] === ".") {
      k++;
      while (isDigit(s[k])) { k++; digits++; }
    }
    if (digits === 0) return null;
    if (s[k] === "e" || s[k] === "E") {
      let j = k + 1;
      if (s[j] === "+" || s[j] === "-") j++;
      if (isDigit(s[j])) {
        while (isDigit(s[j])) j++;
        k = j;
      }
    }
    const v = Number(s.slice(start, k));
    if (!Number.isFinite(v)) return null;
    this.i = k;
    return v;
  }
}

/** Lista de números separados por espacios o comas; `null` si hay algo más. */
export function parseNumberList(s: string): number[] | null {
  const r = new NumberReader(s);
  const out: number[] = [];
  r.skipSpace();
  while (!r.done()) {
    const v = r.number();
    if (v === null) return null;
    out.push(v);
    r.skipSep();
  }
  return out;
}

/** Longitud en px o sin unidad; `%`, `em`, `mm`… → `null` (D2: se usa el `viewBox` o la caja del contenido). */
export function parseLength(v: string | undefined): number | null {
  if (v === undefined) return null;
  const r = new NumberReader(v);
  r.skipSpace();
  const n = r.number();
  if (n === null) return null;
  if (v[r.i] === "p" && v[r.i + 1] === "x") r.i += 2;
  return r.done() ? n : null;
}

/** `viewBox` con ancho y alto > 0; `null` si falta o no vale (SVG: un viewBox inválido se ignora). */
export function parseViewBox(v: string | undefined): [number, number, number, number] | null {
  if (v === undefined) return null;
  const nums = parseNumberList(v);
  if (!nums || nums.length !== 4) return null;
  const [x, y, w, h] = nums as [number, number, number, number];
  return w > 0 && h > 0 ? [x, y, w, h] : null;
}

// ── transform ────────────────────────────────────────────────────────────────────────────────

const TRANSFORM_ARGS: Readonly<Record<string, readonly number[]>> = {
  matrix: [6],
  translate: [1, 2],
  scale: [1, 2],
  rotate: [1, 3],
  skewx: [1],
  skewy: [1],
};

const rad = (deg: number) => (deg * Math.PI) / 180;

function transformOf(name: string, v: readonly number[]): Affine {
  switch (name) {
    case "matrix":
      return [v[0]!, v[1]!, v[2]!, v[3]!, v[4]!, v[5]!];
    case "translate":
      return [1, 0, 0, 1, v[0]!, v[1] ?? 0];
    case "scale":
      return [v[0]!, 0, 0, v[1] ?? v[0]!, 0, 0];
    case "rotate": {
      const cos = Math.cos(rad(v[0]!)), sin = Math.sin(rad(v[0]!));
      const r: Affine = [cos, sin, -sin, cos, 0, 0];
      if (v.length === 1) return r;
      const cx = v[1]!, cy = v[2]!;
      return multiplyAffine(multiplyAffine(translateAffine(cx, cy), r), translateAffine(-cx, -cy));
    }
    case "skewx":
      return [1, 0, Math.tan(rad(v[0]!)), 1, 0, 0];
    default:
      return [1, Math.tan(rad(v[0]!)), 0, 1, 0, 0];
  }
}

/**
 * Atributo `transform` → matriz (`matrix`, `translate`, `scale`, `rotate(a [cx cy])`, `skewX`, `skewY`,
 * encadenados con espacios o comas). Vacío → identidad. Inválido → `null` (el elemento se ignora con aviso).
 */
export function parseTransform(s: string | undefined): Affine | null {
  if (s === undefined) return IDENTITY;
  const len = s.length;
  let i = 0;
  let m: Affine = IDENTITY;
  const space = () => {
    while (i < len && (isSep(s[i]) || s[i] === ",")) i++;
  };
  space();
  while (i < len) {
    const start = i;
    while (i < len && ((s[i]! >= "a" && s[i]! <= "z") || (s[i]! >= "A" && s[i]! <= "Z"))) i++;
    const name = s.slice(start, i).toLowerCase();
    const counts = Object.hasOwn(TRANSFORM_ARGS, name) ? TRANSFORM_ARGS[name] : undefined;
    if (!counts) return null;
    while (i < len && isSep(s[i])) i++;
    if (s[i] !== "(") return null;
    const close = s.indexOf(")", i);
    if (close < 0) return null;
    const args = parseNumberList(s.slice(i + 1, close));
    if (!args || !counts.includes(args.length)) return null;
    m = multiplyAffine(m, transformOf(name, args));
    i = close + 1;
    space();
  }
  return m.every(Number.isFinite) ? m : null;
}

// ── viewBox ──────────────────────────────────────────────────────────────────────────────────

/**
 * Matriz del `viewBox` a un viewport de `w × h` según `preserveAspectRatio` (por defecto `xMidYMid meet`;
 * `none` y los nueve `x…Y…` con `meet`/`slice`). Un valor desconocido se trata como el predeterminado.
 */
export function viewBoxMatrix(viewBox: readonly [number, number, number, number], w: number, h: number, preserveAspectRatio?: string): Affine {
  const [vx, vy, vw, vh] = viewBox;
  const parts = (preserveAspectRatio ?? "").trim().split(/\s+/).filter(Boolean);
  let align = parts[0] ?? "xMidYMid";
  if (align === "defer") align = parts[1] ?? "xMidYMid";
  const slice = parts.includes("slice");
  let sx = w / vw;
  let sy = h / vh;
  if (align === "none") return [sx, 0, 0, sy, -vx * sx, -vy * sy];
  const ax = align.slice(0, 4), ay = align.slice(4);
  const valid = ["xMin", "xMid", "xMax"].includes(ax) && ["YMin", "YMid", "YMax"].includes(ay);
  const s = slice ? Math.max(sx, sy) : Math.min(sx, sy);
  sx = sy = s;
  const ex = !valid || ax === "xMid" ? (w - vw * s) / 2 : ax === "xMax" ? w - vw * s : 0;
  const ey = !valid || ay === "YMid" ? (h - vh * s) / 2 : ay === "YMax" ? h - vh * s : 0;
  return [s, 0, 0, s, ex - vx * s, ey - vy * s];
}

// ── Formas básicas ───────────────────────────────────────────────────────────────────────────

const num = (el: SvgElement, key: string, fallback: number | null = 0): number | null => {
  const v = el.attrs[key];
  if (v === undefined) return fallback;
  return parseLength(v);
};

function translatePaths(paths: SubPath[], dx: number, dy: number): SubPath[] {
  return applyAffine(paths, translateAffine(dx, dy));
}

/** Rectángulo con esquinas elípticas `rx × ry` (cúbicas con KAPPA), desde arriba a la izquierda en sentido horario. */
export function roundedRectPaths(x: number, y: number, w: number, h: number, rx: number, ry: number): SubPath[] {
  if (rx <= 0 || ry <= 0) {
    return [{ closed: true, points: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }] }];
  }
  const kx = KAPPA * rx, ky = KAPPA * ry;
  const raw: PathPoint[] = [
    { x: x + rx, y, in: [-kx, 0] },
    { x: x + w - rx, y, out: [kx, 0] },
    { x: x + w, y: y + ry, in: [0, -ky] },
    { x: x + w, y: y + h - ry, out: [0, ky] },
    { x: x + w - rx, y: y + h, in: [kx, 0] },
    { x: x + rx, y: y + h, out: [-kx, 0] },
    { x, y: y + h - ry, in: [0, ky] },
    { x, y: y + ry, out: [0, -ky] },
  ];
  // Con rx = w/2 (o ry = h/2) el lado recto mide 0: los dos puntos se funden en uno suave.
  const points: PathPoint[] = [];
  for (const p of raw) {
    const prev = points[points.length - 1];
    if (prev && Math.abs(prev.x - p.x) < EPS && Math.abs(prev.y - p.y) < EPS) {
      if (p.out) prev.out = p.out;
      prev.type = "smooth";
      continue;
    }
    points.push({ ...p });
  }
  const first = points[0]!, last = points[points.length - 1]!;
  if (points.length > 1 && Math.abs(first.x - last.x) < EPS && Math.abs(first.y - last.y) < EPS) {
    if (last.in) first.in = last.in;
    first.type = "smooth";
    points.pop();
  }
  return [{ closed: true, points }];
}

/** Radios efectivos de un `<rect>` (SVG 2: uno ausente o negativo toma el otro; recortados a la mitad del lado). */
export function rectRadii(el: SvgElement, w: number, h: number): { rx: number; ry: number } {
  const read = (k: string) => {
    const v = el.attrs[k];
    if (v === undefined) return null;
    const n = parseLength(v);
    return n === null || n < 0 ? null : n;
  };
  let rx = read("rx"), ry = read("ry");
  if (rx === null) rx = ry ?? 0;
  if (ry === null) ry = rx;
  return { rx: Math.min(rx, w / 2), ry: Math.min(ry, h / 2) };
}

/** `points` de polyline/polygon: pares de números; uno impar al final se descarta (como el navegador). */
function polyPoints(el: SvgElement): PathPoint[] | null {
  const nums = parseNumberList(el.attrs.points ?? "");
  if (!nums) return null;
  const out: PathPoint[] = [];
  for (let k = 0; k + 1 < nums.length; k += 2) out.push({ x: nums[k]!, y: nums[k + 1]! });
  return out;
}

/**
 * Forma básica (rect, circle, ellipse, line, polyline, polygon) → subtrayectos en coordenadas de usuario.
 * `null` si no dibuja nada (tamaño 0, medidas ausentes o no válidas, menos de 2 puntos) o no es una forma básica.
 */
export function shapeToPaths(el: SvgElement): SubPath[] | null {
  switch (el.name) {
    case "rect": {
      const x = num(el, "x"), y = num(el, "y"), w = num(el, "width", null), h = num(el, "height", null);
      if (x === null || y === null || w === null || h === null || w <= 0 || h <= 0) return null;
      const { rx, ry } = rectRadii(el, w, h);
      return roundedRectPaths(x, y, w, h, rx, ry);
    }
    case "circle": {
      const cx = num(el, "cx"), cy = num(el, "cy"), r = num(el, "r", null);
      if (cx === null || cy === null || r === null || r <= 0) return null;
      return translatePaths(ellipsePaths(2 * r, 2 * r), cx - r, cy - r);
    }
    case "ellipse": {
      const cx = num(el, "cx"), cy = num(el, "cy"), rx = num(el, "rx", null), ry = num(el, "ry", null);
      if (cx === null || cy === null || rx === null || ry === null || rx <= 0 || ry <= 0) return null;
      return translatePaths(ellipsePaths(2 * rx, 2 * ry), cx - rx, cy - ry);
    }
    case "line": {
      const x1 = num(el, "x1"), y1 = num(el, "y1"), x2 = num(el, "x2"), y2 = num(el, "y2");
      if (x1 === null || y1 === null || x2 === null || y2 === null) return null;
      return [{ points: [{ x: x1, y: y1 }, { x: x2, y: y2 }] }];
    }
    case "polyline":
    case "polygon": {
      const points = polyPoints(el);
      if (!points || points.length < 2) return null;
      return [el.name === "polygon" ? { points, closed: true } : { points }];
    }
    default:
      return null;
  }
}
