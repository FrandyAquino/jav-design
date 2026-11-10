// Lógica pura de la sección «Polígono / Estrella / Trazado» del Inspector (spec 020 · D13): opciones, copy y lotes.
import { isVectorType } from "../../../core/model/vector.ts";
import { strokesOf } from "../../../core/model/paints.ts";
import {
  DEFAULT_INNER_RADIUS,
  DEFAULT_POLYGON_POINTS,
  DEFAULT_STAR_POINTS,
  MAX_POINT_COUNT,
  MIN_INNER_RADIUS,
  MIN_POINT_COUNT,
} from "../../../core/model/vector.ts";
import type { ArrowHead, FillRule, JavNode, NodeProps, StrokeAlign, StrokeCap, StrokeJoin, SubPath } from "../../../core/model/types.ts";

/** Un cambio del Inspector: nombre del lote (historial) y props a escribir (`null` quita la clave). */
export interface VectorBatch {
  label: string;
  props: Partial<Record<keyof NodeProps, unknown>>;
}

export const VECTOR_TITLE = { path: "Trazado", polygon: "Polígono", star: "Estrella" } as const;
export type ShapeKind = keyof typeof VECTOR_TITLE;

export const FILL_RULE_OPTIONS: readonly { value: FillRule; label: string }[] = [
  { value: "nonzero", label: "Distinto de cero" },
  { value: "evenodd", label: "Par-impar" },
];
export const FILL_RULE_TIP = "Cómo se rellenan las zonas donde el trazado se cruza consigo mismo";

export const ARROW_OPTIONS: readonly { value: ArrowHead; label: string }[] = [
  { value: "none", label: "Ninguno" },
  { value: "line", label: "Línea" },
  { value: "triangle", label: "Triángulo" },
  { value: "circle", label: "Círculo" },
  { value: "diamond", label: "Rombo" },
  { value: "bar", label: "Barra" },
];
export const CAP_OPTIONS: readonly { value: StrokeCap; label: string }[] = [
  { value: "butt", label: "Plana" },
  { value: "round", label: "Redonda" },
  { value: "square", label: "Cuadrada" },
];
export const JOIN_OPTIONS: readonly { value: StrokeJoin; label: string }[] = [
  { value: "miter", label: "Inglete" },
  { value: "round", label: "Redonda" },
  { value: "bevel", label: "Biselada" },
];

export const VECTOR_COPY = {
  sidesTip: `Entre ${MIN_POINT_COUNT} y ${MAX_POINT_COUNT}`,
  innerTip: "Radio interior en % del exterior (1–100)",
  editNote: "Al editar puntos se convierte en trazado.",
  noStroke: "Añade un borde para ver los extremos.",
  empty: "Sin puntos",
  alignLocked: "Los vectores llevan el borde centrado",
  sidesLocked: "Los vectores no tienen lados",
} as const;

export const isShape = (type: string): type is ShapeKind => isVectorType(type);

/** ¿Tiene «Radio» en Apariencia? Solo polígono y estrella (un trazado libre no tiene esquinas). */
export const hasRadius = (type: string) => type === "polygon" || type === "star";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** «2 subtrayectos · 14 puntos»; sin puntos, «Sin puntos». */
export function pathSummary(paths: readonly SubPath[] | undefined): string {
  const subs = (paths ?? []).filter((p) => Array.isArray(p?.points) && p.points.length > 0);
  if (subs.length === 0) return VECTOR_COPY.empty;
  const points = subs.reduce((n, p) => n + p.points.length, 0);
  return `${plural(subs.length, "subtrayecto", "subtrayectos")} · ${plural(points, "punto", "puntos")}`;
}

/** Los remates solo existen en subtrayectos abiertos. */
export const hasOpenSubpath = (paths: readonly SubPath[] | undefined): boolean =>
  (paths ?? []).some((p) => Array.isArray(p?.points) && p.points.length > 0 && p.closed !== true);

/** Lados (polígono) o puntas (estrella) efectivos. */
export const pointCountOf = (node: Pick<JavNode, "type" | "pointCount">): number =>
  node.pointCount ?? (node.type === "star" ? DEFAULT_STAR_POINTS : DEFAULT_POLYGON_POINTS);

/** Radio interior efectivo en % (1 decimal). */
export const innerPercentOf = (innerRadius: number | undefined): number =>
  Math.round((innerRadius ?? DEFAULT_INNER_RADIUS) * 1000) / 10;

/** Valor de un campo numérico → entero 3–60 (se acota, no se rechaza); inválido, `null` (no se envía). */
export function clampPointCount(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  return Math.min(MAX_POINT_COUNT, Math.max(MIN_POINT_COUNT, Math.round(raw)));
}

/** Porcentaje 1–100 → fracción para `innerRadius` (se acota); inválido, `null`. */
export function clampInnerRadius(percent: unknown): number | null {
  if (typeof percent !== "number" || !Number.isFinite(percent)) return null;
  const f = Math.min(1, Math.max(MIN_INNER_RADIUS, percent / 100));
  return Math.round(f * 10000) / 10000;
}

/** Lados o puntas; `null` si no hay nada que enviar (texto inválido o sin cambio). */
export function pointCountBatch(node: Pick<JavNode, "type" | "pointCount">, raw: unknown): VectorBatch | null {
  const n = clampPointCount(raw);
  if (n === null || n === pointCountOf(node)) return null;
  return { label: node.type === "star" ? VECTOR_TITLE.star : VECTOR_TITLE.polygon, props: { pointCount: n } };
}

export function innerRadiusBatch(node: Pick<JavNode, "innerRadius">, percent: unknown): VectorBatch | null {
  const f = clampInnerRadius(percent);
  if (f === null || f === (node.innerRadius ?? DEFAULT_INNER_RADIUS)) return null;
  return { label: VECTOR_TITLE.star, props: { innerRadius: f } };
}

/** «Distinto de cero» es lo de siempre y quita la clave. */
export const fillRuleBatch = (rule: FillRule): VectorBatch => ({ label: VECTOR_TITLE.path, props: { fillRule: rule === "nonzero" ? null : rule } });

/** Remate de inicio o fin («Ninguno» quita la clave). */
export const arrowBatch = (which: "startArrow" | "endArrow", head: ArrowHead): VectorBatch => ({
  label: "Extremos",
  props: { [which]: head === "none" ? null : head },
});
export const capBatch = (cap: StrokeCap): VectorBatch => ({ label: "Extremos", props: { strokeCap: cap === "butt" ? null : cap } });
export const joinBatch = (join: StrokeJoin): VectorBatch => ({ label: "Extremos", props: { strokeJoin: join === "miter" ? null : join } });

/** Con remate pero sin ningún borde visible no se ve nada: se avisa debajo. */
export function arrowsNeedStroke(node: Pick<JavNode, "stroke" | "startArrow" | "endArrow">): boolean {
  const arrow = (node.startArrow ?? "none") !== "none" || (node.endArrow ?? "none") !== "none";
  if (!arrow) return false;
  return !strokesOf(node.stroke).some((s) => s.visible !== false);
}

/** Los vectores siempre llevan el borde centrado: se muestra «Centro» y Interior/Exterior se bloquean con motivo. */
export const vectorAlignBlocker = (v: StrokeAlign): string | null => (v === "center" ? null : VECTOR_COPY.alignLocked);
