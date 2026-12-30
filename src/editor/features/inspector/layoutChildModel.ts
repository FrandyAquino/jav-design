import { CONSTRAINTS_X, CONSTRAINTS_Y, isFreeChild } from "../../../core/model/layout.ts";
import { layoutParentOf } from "../../../core/model/slots.ts";
import { locate } from "../../../core/model/tree.ts";
import type { ConstraintX, ConstraintY, JavDocument, NodeProps } from "../../../core/model/types.ts";
import { evalNumberExpr } from "../../lib/numberExpr.ts";

// Lógica pura de cómo se coloca una capa dentro de su padre (spec 015 · D5): posición absoluta, restricciones y mín./máx.

const X_LABEL: Record<ConstraintX, string> = {
  left: "Izquierda",
  right: "Derecha",
  stretch: "Izquierda y derecha",
  center: "Centro",
  scale: "Escalar",
};
const Y_LABEL: Record<ConstraintY, string> = {
  top: "Arriba",
  bottom: "Abajo",
  stretch: "Arriba y abajo",
  center: "Centro",
  scale: "Escalar",
};

// Texto corto del disparador (a 320 px el completo se recortaría); el menú y el tooltip llevan el completo.
const X_SHORT: Partial<Record<ConstraintX, string>> = { stretch: "Izq. y der." };
const Y_SHORT: Partial<Record<ConstraintY, string>> = {};

type Option<T> = { value: T; label: string; short?: string };
const option = <T extends string>(value: T, label: string, short: string | undefined): Option<T> =>
  short ? { value, label, short } : { value, label };

export const CONSTRAINT_X_OPTIONS: readonly Option<ConstraintX>[] = CONSTRAINTS_X.map((v) => option(v, X_LABEL[v], X_SHORT[v]));
export const CONSTRAINT_Y_OPTIONS: readonly Option<ConstraintY>[] = CONSTRAINTS_Y.map((v) => option(v, Y_LABEL[v], Y_SHORT[v]));

/** Patch de una restricción: el valor por defecto («Izquierda» / «Arriba») no se guarda. */
export function constraintPatch(axis: "x", value: ConstraintX): { constraintX: ConstraintX | null };
export function constraintPatch(axis: "y", value: ConstraintY): { constraintY: ConstraintY | null };
export function constraintPatch(axis: "x" | "y", value: ConstraintX | ConstraintY): Partial<Record<"constraintX" | "constraintY", string | null>> {
  if (axis === "x") return { constraintX: value === CONSTRAINTS_X[0] ? null : value };
  return { constraintY: value === CONSTRAINTS_Y[0] ? null : value };
}

export type LimitKey = "minWidth" | "maxWidth" | "minHeight" | "maxHeight";
type LimitProps = Pick<NodeProps, LimitKey>;
export type LimitsPatch = Partial<Record<LimitKey, number | null>>;

/** Pareja de cada límite en su eje: el mínimo con su máximo y al revés. */
const PAIR: Record<LimitKey, LimitKey> = { minWidth: "maxWidth", maxWidth: "minWidth", minHeight: "maxHeight", maxHeight: "minHeight" };

/**
 * Patch de un campo de mín./máx. a partir de lo escrito: vacío borra el límite; negativo, no numérico o `$variable`
 * no envía nada (null). Si el mínimo nuevo supera al máximo, el máximo pasa a valer el mínimo en el mismo patch (y al revés).
 */
export function limitsPatch(node: LimitProps, key: LimitKey, raw: string): LimitsPatch | null {
  const t = raw.trim();
  if (t === "") return { [key]: null };
  if (t.startsWith("$")) return null;
  // Aritmética como en el resto de campos numéricos (`*2`, `+=8`, `120*2`) sobre el límite actual.
  const current = node[key];
  const n = evalNumberExpr(t, typeof current === "number" ? current : null);
  if (n === null || n < 0) return null;
  const patch: LimitsPatch = { [key]: n };
  const pair = PAIR[key];
  const other = node[pair];
  if (typeof other === "number") {
    const isMin = key.startsWith("min");
    if (isMin ? other < n : other > n) patch[pair] = n;
  }
  return patch;
}

/** Patch del interruptor «Posición absoluta»: al activarlo fija X/Y donde ya estaba (redondeado); al apagarlo vuelve al flujo. */
export function absolutePatch(on: boolean, offset?: { x: number; y: number }): { absolute: true | null; x: number | null; y: number | null } {
  if (!on) return { absolute: null, x: null, y: null };
  return { absolute: true, x: Math.round(offset?.x ?? 0), y: Math.round(offset?.y ?? 0) };
}

/** El interruptor sale si el padre es un frame con auto layout y la capa no es interna de una instancia. */
export function showAbsoluteSwitch(doc: JavDocument, id: string): boolean {
  if (id.includes("/")) return false;
  // Contenido de un slot: el padre de layout es el frame slot (spec 030 · D4).
  const parent = layoutParentOf(doc, id);
  if (!parent || parent.type !== "frame") return false;
  return (parent.layout ?? "none") !== "none";
}

/** «Restricciones» sale si la capa es libre dentro de un frame (no en la raíz de la página) y no es interna de una instancia. */
export function showConstraints(doc: JavDocument, id: string): boolean {
  if (id.includes("/")) return false;
  const found = locate(doc, id);
  const parent = layoutParentOf(doc, id);
  if (!found || !parent || parent.type !== "frame") return false;
  return isFreeChild(found.node, parent);
}
