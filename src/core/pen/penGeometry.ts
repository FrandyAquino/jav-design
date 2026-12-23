/**
 * Formas, iconos y transformaciones de Pen → Jav (spec 064 · constructor 2). Puro.
 *
 * Contrato: cada función lee el nodo crudo y devuelve las props de forma de Jav (tipo incluido) o `null` si el
 * nodo se omite (con aviso ya emitido). No escriben en el nodo de salida; el orquestador fusiona.
 * - `rectangle` → `rect`; `ellipse` → `ellipse` (arcos y anillos: `path` exacto); `polygon` → `polygon`; `path` → `path`.
 * - Rotación: Pen gira en sentido ANTIHORARIO alrededor de la esquina SUPERIOR IZQUIERDA; Jav, horario alrededor del
 *   CENTRO de la caja sin girar (`core/model/transform.ts`). `penTransform` hace la cuenta y corrige x/y.
 */
import { FALLBACK_ICON } from "../render/icons.ts";
import { iconCatalogIfLoaded } from "../render/iconSets.ts";
import { pathBounds, parsePathData } from "../model/path.ts";
import type { NodeInput } from "../model/schema.ts";
import type { IconSetId, ImageCrop, PathPoint, SubPath } from "../model/types.ts";
import { MAX_COORD, MAX_POINT_COUNT, MIN_POINT_COUNT } from "../model/vector.ts";
import { isSafeIdent } from "../model/safe.ts";
import { oneLine } from "../model/text.ts";
import { apply, nodeMatrix, normalizeRotation } from "../model/transform.ts";
import { penSolid } from "./penPaints.ts";
import { clamp, num, penBool, penNum, penStr, str, type PenCtx, type PenObj } from "./penShared.ts";

export const PEN_GEOMETRY_WARN = {
  badPath: "Un trazado de Pen no se pudo leer y se omitió.",
  iconFamily: "Iconos de una familia que Jav no tiene: se usó Lucide.",
  iconStyle: "Jav solo tiene Material Symbols Outlined: los iconos Rounded y Sharp de Pen se pegaron como Outlined.",
  iconWeight: "Jav no tiene el grosor (weight) de los iconos de Pen: se usó el normal.",
  imageCrop: "Un recorte de imagen de Pen no se pudo reproducir: se muestra la imagen sin recortar o ajustada.",
} as const;

export type PenPathProps = Pick<NodeInput, "type" | "paths" | "viewBox" | "fillRule" | "strokeCap" | "strokeJoin">;
export type PenIconProps = Pick<NodeInput, "type" | "icon" | "iconSet" | "color">;
export type PenTransformProps = Pick<NodeInput, "rotation" | "flipX" | "flipY">;

/** `cornerRadius` (uno o cuatro) → `radius` de Jav (frame y rect). */
export function penCornerRadius(raw: PenObj, ctx: PenCtx): NodeInput["radius"] | undefined {
  const r = raw.cornerRadius;
  const one = penNum(r, ctx);
  if (one) return Math.min(9999, Math.max(0, one));
  if (Array.isArray(r) && r.length === 4) return r.map((x) => clamp(penNum(x, ctx) ?? 0, 0, 9999)) as [number, number, number, number];
  return undefined;
}

/** Remates y uniones del trazo (path, polygon y arcos convertidos a path). */
export function penStrokeShape(raw: PenObj): Pick<NodeInput, "strokeCap" | "strokeJoin"> {
  const out: Pick<NodeInput, "strokeCap" | "strokeJoin"> = {};
  if (raw.strokeLinecap === "round" || raw.strokeLinecap === "square") out.strokeCap = raw.strokeLinecap;
  if (raw.strokeLinejoin === "round" || raw.strokeLinejoin === "bevel") out.strokeJoin = raw.strokeLinejoin;
  return out;
}

/** `viewBox` explícito de Pen: 4 números finitos con ancho y alto > 0. */
function readViewBox(v: unknown): [number, number, number, number] | null {
  if (!Array.isArray(v) || v.length !== 4) return null;
  const n = v.map(num);
  if (n.some((x) => x === undefined)) return null;
  const [x, y, w, h] = n as [number, number, number, number];
  return w > 0 && h > 0 ? [x, y, w, h] : null;
}

const inCoordRange = (vs: readonly number[]): boolean => vs.every((v) => Number.isFinite(v) && Math.abs(v) <= MAX_COORD);

/** Puntos y manejadores dentro del rango que valida el servidor (los manejadores no entran en `pathBounds`). */
function pointsInRange(paths: readonly SubPath[]): boolean {
  for (const sp of paths) {
    for (const p of sp.points) {
      if (!inCoordRange([p.x, p.y, ...(p.in ?? []), ...(p.out ?? [])])) return false;
    }
  }
  return true;
}

/** `path` de Pen → `path` de Jav (geometría SVG con los topes de `parsePathData`), o `null` con aviso. */
export function penPath(raw: PenObj, ctx: PenCtx): PenPathProps | null {
  let paths;
  try {
    paths = parsePathData(str(raw.geometry) ?? "");
  } catch {
    ctx.warn(PEN_GEOMETRY_WARN.badPath);
    return null;
  }
  const b = pathBounds(paths);
  if (!b) return null;
  // Sin `viewBox`, Pen ajusta la geometría a su caja (la caja ajustada de la curva) y la estira a width × height.
  const viewBox = readViewBox(raw.viewBox) ?? [b.x, b.y, Math.max(b.w, 0.01), Math.max(b.h, 0.01)];
  // Jav solo admite coordenadas en ±MAX_COORD: un trazado fuera de rango tumbaría el pegado entero; se omite él.
  if (!inCoordRange([b.x, b.y, b.x + b.w, b.y + b.h, ...viewBox, viewBox[0] + viewBox[2], viewBox[1] + viewBox[3]]) || !pointsInRange(paths)) {
    ctx.warn(PEN_GEOMETRY_WARN.badPath);
    return null;
  }
  const out: PenPathProps = { type: "path", paths, viewBox, ...penStrokeShape(raw) };
  if (raw.fillRule === "evenodd") out.fillRule = "evenodd";
  return out;
}

// ── Arcos de elipse: Jav no los tiene, así que se generan como `path` en una caja de 100 × 100 que se estira a la
// del nodo (un arco de círculo estirado es el arco paramétrico de la elipse). Ángulos de Pen: antihorarios desde la
// derecha, con la Y de pantalla hacia abajo. Cúbicas de ≤ 90° con k = 4/3·tan(Δ/4).
const ARC_BOX = 100;
const C = ARC_BOX / 2;
const r6 = (v: number) => Math.round(v * 1e6) / 1e6 || 0;
const onCircle = (r: number, a: number) => ({ x: r6(C + r * Math.cos(a)), y: r6(C - r * Math.sin(a)) });
/** Derivada respecto al ángulo, por unidad de radio. */
const tangent = (a: number) => ({ x: -Math.sin(a), y: -Math.cos(a) });

/** Puntos de un arco de radio `r` de `a0` a `a0 + sweep` (radianes, signo = sentido); el primero sin `in` y el último sin `out`. */
function arcPoints(r: number, a0: number, sweep: number): PathPoint[] {
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9));
  const delta = sweep / n;
  const k = (4 / 3) * Math.tan(delta / 4) * r;
  const pts: PathPoint[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + delta * i;
    const p: PathPoint = onCircle(r, a);
    const t = tangent(a);
    if (i > 0) p.in = [r6(-k * t.x), r6(-k * t.y)];
    if (i < n) p.out = [r6(k * t.x), r6(k * t.y)];
    pts.push(p);
  }
  return pts;
}

/** Círculo completo cerrado (cuatro cúbicas). */
function circle(r: number): SubPath {
  const pts = arcPoints(r, 0, 2 * Math.PI);
  const last = pts.pop()!;
  pts[0]!.in = last.in;
  return { points: pts, closed: true };
}

/** Anillo, sector o sector de anillo de Pen en la caja de 100 × 100. */
export function ellipseArcPaths(innerRadius: number, startDeg: number, sweepDeg: number): SubPath[] {
  const R = C, ri = C * clamp(innerRadius, 0, 1);
  const sweep = (clamp(sweepDeg, -360, 360) * Math.PI) / 180;
  const a0 = (startDeg * Math.PI) / 180;
  if (Math.abs(sweepDeg) >= 360) return ri > 0 ? [circle(R), circle(ri)] : [circle(R)];
  // Barrido 0: el sector degenera en su borde radial (sin área; con trazo, una línea).
  if (Math.abs(sweep) < 1e-6) return [{ points: [onCircle(ri, a0), onCircle(R, a0)] }];
  const outer = arcPoints(R, a0, sweep);
  if (ri <= 0) return [{ points: [{ x: C, y: C }, ...outer], closed: true }];
  const inner = arcPoints(ri, a0 + sweep, -sweep);
  return [{ points: [...outer, ...inner], closed: true }];
}

/** `ellipse` de Pen → `ellipse` de Jav, o `path` exacto si es un anillo o un arco. */
export function penEllipse(raw: PenObj, ctx: PenCtx): Pick<NodeInput, "type" | "paths" | "viewBox" | "fillRule" | "strokeCap" | "strokeJoin"> {
  const inner = clamp(penNum(raw.innerRadius, ctx) ?? 0, 0, 1);
  const sweep = clamp(penNum(raw.sweepAngle, ctx) ?? 360, -360, 360);
  const start = penNum(raw.startAngle, ctx) ?? 0;
  if (inner <= 0 && Math.abs(sweep) >= 360) return { type: "ellipse" };
  const paths = ellipseArcPaths(inner, start, sweep);
  return { type: "path", paths, viewBox: [0, 0, ARC_BOX, ARC_BOX], ...(paths.length > 1 ? { fillRule: "evenodd" as const } : {}), ...penStrokeShape(raw) };
}

/**
 * `polygon` de Pen → `polygon` de Jav: polígono regular con el primer vértice arriba, ajustado a la caja
 * (`shapes.ts · polygonPaths`); `cornerRadius` redondea cada esquina igual que en Jav.
 */
export function penPolygon(raw: PenObj, ctx: PenCtx): Pick<NodeInput, "type" | "pointCount" | "radius" | "strokeCap" | "strokeJoin"> | null {
  const out: Pick<NodeInput, "type" | "pointCount" | "radius" | "strokeCap" | "strokeJoin"> = { type: "polygon", ...penStrokeShape(raw) };
  const n = penNum(raw.polygonCount, ctx);
  if (n !== undefined) out.pointCount = clamp(Math.round(n), MIN_POINT_COUNT, MAX_POINT_COUNT);
  const r = penNum(raw.cornerRadius, ctx);
  if (r && r > 0) out.radius = Math.min(9999, r);
  return out;
}

// ── Recorte de imágenes (lo usa `penPaints` para pasar un rectángulo a nodo `image` con `crop`) ──
const r4 = (v: number) => Math.round(v * 10000) / 10000 || 0;

/**
 * `transform` de una imagen de Pen (coordenadas normalizadas de la imagen → las del recorte): `[a, d, tx, ty]` si es
 * escala + traslación distinta de la identidad; `null` si no hay recorte o si gira/sesga (eso, con aviso).
 */
export function penCropTransform(transform: unknown, ctx: PenCtx): [number, number, number, number] | null {
  if (!Array.isArray(transform) || transform.length !== 6) return null;
  const m = transform.map((v) => (typeof v === "number" && Number.isFinite(v) ? v : NaN));
  if (m.some(Number.isNaN)) return null;
  const [a, b, c, d, tx, ty] = m as [number, number, number, number, number, number];
  const z = (v: number) => Math.abs(v) < 1e-6;
  if (z(a - 1) && z(d - 1) && z(b) && z(c) && z(tx) && z(ty)) return null;
  if (!z(b) || !z(c) || a <= 0 || d <= 0) {
    ctx.warn(PEN_GEOMETRY_WARN.imageCrop);
    return null;
  }
  return [a, d, tx, ty];
}

/**
 * Recorte de Pen → `crop` de Jav (parte visible, estirada a la caja). `mode` encaja el recorte en la caja como una
 * imagen entera: stretch = el recorte; cover = su parte central con la proporción de la caja; contain solo es
 * exacto si las proporciones coinciden (si no, se avisa y se usa el de cover). `null` = recorte vacío.
 */
export function penImageCrop(t: readonly [number, number, number, number], mode: string | undefined, img: { width: number; height: number }, box: { w: number; h: number } | null, ctx: PenCtx): ImageCrop | null {
  const [a, d, tx, ty] = t;
  let x0 = clamp(-tx / a, 0, 1), x1 = clamp((1 - tx) / a, 0, 1), y0 = clamp(-ty / d, 0, 1), y1 = clamp((1 - ty) / d, 0, 1);
  if (x1 - x0 < 0.01 || y1 - y0 < 0.01) return null;
  if (mode !== "stretch" && box && img.width > 0 && img.height > 0) {
    const region = ((x1 - x0) * img.width) / ((y1 - y0) * img.height);
    const aspect = box.w / box.h;
    if (Math.abs(region / aspect - 1) > 0.01) {
      if (mode === "contain") ctx.warn(PEN_GEOMETRY_WARN.imageCrop);
      if (region > aspect) {
        const k = ((x1 - x0) * (1 - aspect / region)) / 2;
        x0 += k;
        x1 -= k;
      } else {
        const k = ((y1 - y0) * (1 - region / aspect)) / 2;
        y0 += k;
        y1 -= k;
      }
    }
  }
  const x = r4(x0), y = r4(y0);
  return { x, y, w: r4(Math.min(x1 - x0, 1 - x)), h: r4(Math.min(y1 - y0, 1 - y)) };
}

/** `library` de Pen → familia de Jav (null = no la hay). Feather es el origen de Lucide y comparte sus nombres. */
export function penIconSet(library: string | undefined): IconSetId | null {
  const l = (library ?? "lucide").toLowerCase();
  if (l.includes("lucide") || l.includes("feather")) return "lucide";
  if (l.includes("material")) return "material";
  if (l.includes("phosphor")) return "phosphor";
  return null;
}

/** `icon` de Pen (también el antiguo `icon_font`) → `icon` de Jav. El tamaño lo pone el orquestador (24 por defecto). */
export function penIcon(raw: PenObj, ctx: PenCtx): PenIconProps {
  const library = penStr(raw.library ?? raw.iconFontFamily, ctx);
  const set = penIconSet(library);
  const name = penStr(raw.icon ?? raw.iconFontName, ctx) ?? "";
  if (!set) ctx.warn(PEN_GEOMETRY_WARN.iconFamily);
  const s = set ?? "lucide";
  if (s === "material" && /rounded|sharp/i.test(library ?? "")) ctx.warn(PEN_GEOMETRY_WARN.iconStyle);
  // Jav solo tiene un grosor por familia (Material 400, Phosphor Regular, Lucide trazo 2).
  const weight = penNum(raw.weight ?? raw.fontWeight, ctx);
  if (weight !== undefined && weight !== 400) ctx.warn(PEN_GEOMETRY_WARN.iconWeight);
  // Con el catálogo cargado se comprueba el nombre; si aún no está, se conserva tal cual (el render lo resuelve).
  const catalog = iconCatalogIfLoaded(s);
  // Sin catálogo, el nombre solo pasa si el servidor lo aceptaría: uno hostil (largo, con `.`, `/`, `<`…) haría
  // rechazar el pegado entero en vez de quedar como icono genérico.
  const known = catalog ? catalog.canonical(name) : isSafeIdent(name) ? name : null;
  if (!known) ctx.warn(`El icono «${oneLine(name, 40)}» no existe en ${s}: se usó uno genérico.`);
  const out: PenIconProps = { type: "icon", icon: known || FALLBACK_ICON };
  if (s !== "lucide") out.iconSet = s;
  const c = penSolid(raw.fill, ctx);
  if (c) out.color = c;
  return out;
}

/**
 * Rotación y volteo de Pen → Jav. `box` es la caja sin girar ya resuelta (x/y relativos al padre, w/h numéricos)
 * o `null` si el tamaño depende del layout (fit/fill): entonces no se puede corregir la posición.
 *
 * Pen: θ antihorario alrededor de la esquina superior izquierda (x, y). En pantalla (Y abajo), girar θ en sentido
 * antihorario es la matriz de Jav con `rotation = −θ`, así que la forma girada es la misma; solo cambia el pivote:
 * el centro transformado queda en (x, y) + R·S·(w/2, h/2), donde S refleja desde el borde de origen.
 * Jav coloca la caja sin girar alrededor de ese centro.
 */
export function penTransform(raw: PenObj, box: { x: number; y: number; w: number; h: number } | null, ctx: PenCtx): PenTransformProps & { x?: number; y?: number } {
  const theta = penNum(raw.rotation, ctx) ?? 0;
  const out: PenTransformProps & { x?: number; y?: number } = {};
  const rotation = normalizeRotation(-theta);
  if (rotation !== 0) out.rotation = rotation;
  if (penBool(raw.flipX, ctx) === true) out.flipX = true;
  if (penBool(raw.flipY, ctx) === true) out.flipY = true;
  if (box && (rotation !== 0 || out.flipX || out.flipY)) {
    // Pen refleja sobre los bordes de origen. Un giro de 180° y flipX juntos solo invierten la Y.
    const c = apply(nodeMatrix(out), { x: box.w / 2, y: box.h / 2 });
    out.x = Math.round((box.x + c.x - box.w / 2) * 100) / 100 || 0;
    out.y = Math.round((box.y + c.y - box.h / 2) * 100) / 100 || 0;
  }
  return out;
}
