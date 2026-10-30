// Lógica pura de la sección «Borde» (spec 012 · D). Lee con strokesOf y devuelve el `stroke` compacto (D9).
import { compactStrokes, MAX_STROKES, strokesOf } from "../../../core/model/paints.ts";
import { withSides } from "../../../core/render/style.ts";
import type { JavDocument, NumValue, Stroke, StrokeAlign, StrokeSide, StrokeStyle } from "../../../core/model/types.ts";

export type StrokeValue = Stroke | Stroke[] | undefined;
export type StrokePatch = Stroke | Stroke[] | null;

export const STROKE_ALIGN_OPTIONS: readonly { value: StrokeAlign; label: string }[] = [
  { value: "inside", label: "Interior" },
  { value: "center", label: "Centro" },
  { value: "outside", label: "Exterior" },
];

export const STROKE_STYLE_OPTIONS: readonly { value: StrokeStyle; label: string }[] = [
  { value: "solid", label: "Continuo" },
  { value: "dashed", label: "Discontinuo" },
  { value: "dotted", label: "Punteado" },
];

export const STROKE_REASONS = {
  full: `Máximo ${MAX_STROKES} bordes`,
  sidesLocked: "Los bordes discontinuos van en los cuatro lados",
  dashedTaken: "Solo un borde discontinuo por capa",
} as const;

const isDashed = (s: Stroke) => (s.style ?? "solid") !== "solid";

/** Motivo por el que no se puede añadir otro borde. */
export const addStrokeBlocker = (stroke: StrokeValue) => (strokesOf(stroke).length >= MAX_STROKES ? STROKE_REASONS.full : null);

/**
 * Añade un borde arriba. El primero: `$jav.line` si existe (si no, #E7E4DC), 1 px; los siguientes, con el color
 * del borde de arriba. Con 4 bordes no cambia nada.
 */
export function addStroke(stroke: StrokeValue, doc: JavDocument): StrokePatch {
  const list = strokesOf(stroke);
  if (list.length >= MAX_STROKES) return compactStrokes(list);
  const color = list[0]?.color ?? (doc.variables["jav.line"]?.type === "color" ? "$jav.line" : "#E7E4DC");
  return compactStrokes([{ color, width: 1 }, ...list]);
}

export function removeStroke(stroke: StrokeValue, index: number): StrokePatch {
  return compactStrokes(strokesOf(stroke).filter((_, i) => i !== index));
}

const patch = (stroke: StrokeValue, index: number, fn: (s: Stroke) => Stroke): StrokePatch => {
  const list = strokesOf(stroke);
  if (list[index]) list[index] = fn(list[index]);
  return compactStrokes(list);
};

/** Ojo: oculta o vuelve a mostrar (visible: false ↔ sin clave). */
export function toggleStroke(stroke: StrokeValue, index: number): StrokePatch {
  return patch(stroke, index, ({ visible, ...rest }) => (visible === false ? rest : { ...rest, visible: false }));
}

export function setStrokeColor(stroke: StrokeValue, index: number, color: string): StrokePatch {
  return patch(stroke, index, (s) => ({ ...s, color }));
}

export function setStrokeWidth(stroke: StrokeValue, index: number, width: NumValue): StrokePatch {
  return patch(stroke, index, (s) => ({ ...s, width }));
}

/** Posición del borde («Interior» quita la clave al compactar). */
export function setStrokeAlign(stroke: StrokeValue, index: number, align: StrokeAlign): StrokePatch {
  return patch(stroke, index, (s) => ({ ...s, align }));
}

/**
 * Estilo del borde. Discontinuo o punteado quitan `sides` en el mismo lote (van en los cuatro lados). Si otro
 * borde ya es discontinuo, no cambia nada (la opción sale deshabilitada; ver `styleBlocker`).
 */
export function setStrokeStyle(stroke: StrokeValue, index: number, style: StrokeStyle): StrokePatch {
  const list = strokesOf(stroke);
  if (style !== "solid" && dashedTaken(list, index)) return compactStrokes(list);
  return patch(stroke, index, (s) => {
    const { sides: _sides, ...rest } = s;
    return style === "solid" ? { ...s, style } : { ...rest, style };
  });
}

/** Lados del borde (todos o ninguno = sin `sides`). Un discontinuo no admite lados. */
export function setStrokeSides(stroke: StrokeValue, index: number, sides: readonly StrokeSide[]): StrokePatch {
  return patch(stroke, index, (s) => (isDashed(s) ? s : withSides(s, sides)));
}

/** ¿Otro borde de la capa (distinto de `index`) ya es discontinuo o punteado? */
export function dashedTaken(strokes: readonly Stroke[], index: number): boolean {
  return strokes.some((s, i) => i !== index && isDashed(s));
}

/** Motivo por el que la opción de estilo está deshabilitada en el borde `index`, o `null`. */
export function styleBlocker(strokes: readonly Stroke[], index: number, style: StrokeStyle): string | null {
  return style !== "solid" && dashedTaken(strokes, index) ? STROKE_REASONS.dashedTaken : null;
}

/** Motivo por el que los lados están deshabilitados (borde discontinuo), o `null`. */
export const sidesBlocker = (s: Stroke): string | null => (isDashed(s) ? STROKE_REASONS.sidesLocked : null);
