import type { ConstraintX, ConstraintY, JavNode, NodeProps, ParentLayout } from "./types.ts";

/** Valores de `constraintX` / `constraintY`, en el orden del Inspector. El primero es el valor por defecto. */
export const CONSTRAINTS_X: readonly ConstraintX[] = ["left", "right", "stretch", "center", "scale"];
export const CONSTRAINTS_Y: readonly ConstraintY[] = ["top", "bottom", "stretch", "center", "scale"];

/** ¿Se coloca con x/y? Raíz, hijo de frame sin layout, o `absolute` dentro de un auto layout. */
export function isFreeChild(node: JavNode, parent: JavNode | null): boolean {
  if (!parent) return true;
  const layout = parent.layout ?? "none";
  return layout === "none" || node.absolute === true;
}

/** Contexto de layout efectivo para pintar el nodo: un hijo `absolute` de un auto layout se pinta como en un frame libre ("none"). */
export function effectiveParentLayout(node: JavNode, parentLayout: ParentLayout): ParentLayout {
  if (node.absolute === true && (parentLayout === "horizontal" || parentLayout === "vertical")) return "none";
  return parentLayout;
}

/** Hijos que siguen constraints al cambiar el tamaño de `frame`: todos si no tiene layout; si tiene, solo los `absolute`. */
export function freeChildren(frame: JavNode): JavNode[] {
  const children = frame.children ?? [];
  if ((frame.layout ?? "none") === "none") return [...children];
  return children.filter((c) => c.absolute === true);
}

type LimitProps = Pick<NodeProps, "minWidth" | "maxWidth" | "minHeight" | "maxHeight">;

/** Recorta un tamaño a [min, max] del nodo en ese eje (gana el mínimo si min > max, como CSS). */
export function clampSize(node: LimitProps, axis: "width" | "height", v: number): number {
  const min = axis === "width" ? node.minWidth : node.minHeight;
  const max = axis === "width" ? node.maxWidth : node.maxHeight;
  let out = v;
  if (typeof max === "number") out = Math.min(out, max);
  if (typeof min === "number") out = Math.max(out, min);
  return out;
}

export interface SizeLimits {
  minW?: number;
  maxW?: number;
  minH?: number;
  maxH?: number;
}

/** Límites de tamaño del nodo con claves cortas; solo salen los que existen. */
export function sizeLimits(node: LimitProps): SizeLimits {
  const out: SizeLimits = {};
  if (typeof node.minWidth === "number") out.minW = node.minWidth;
  if (typeof node.maxWidth === "number") out.maxW = node.maxWidth;
  if (typeof node.minHeight === "number") out.minH = node.minHeight;
  if (typeof node.maxHeight === "number") out.maxH = node.maxHeight;
  return out;
}
