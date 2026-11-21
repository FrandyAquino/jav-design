import { clampSize, freeChildren } from "./layout.ts";
import type { Box } from "./transform.ts";
import { locate } from "./tree.ts";
import type { ConstraintX, ConstraintY, JavDocument, JavNode, NodeProps } from "./types.ts";

/** Tamaño de una caja (spec 015 · D6). */
export interface Size2 {
  w: number;
  h: number;
}

const round2 = (v: number): number => Math.round(v * 100) / 100 || 0;

/** Posición y tamaño de un eje según su constraint. `p0` → `p1` = tamaño del padre en ese eje. */
function constrainAxis(
  pos: number,
  size: number,
  c: "start" | "end" | "center" | "stretch" | "scale",
  p0: number,
  p1: number,
  sized: boolean,
): [pos: number, size: number] {
  const d = p1 - p0;
  switch (c) {
    case "end":
      return [pos + d, size];
    case "center":
      return [pos + d / 2, size];
    case "stretch":
      return [pos, sized ? Math.max(1, size + d) : size];
    case "scale": {
      if (p0 === 0) return [pos, size];
      const f = p1 / p0;
      return [pos * f, sized ? Math.max(1, size * f) : size];
    }
    default:
      return [pos, size];
  }
}

const AXIS_X: Record<ConstraintX, "start" | "end" | "center" | "stretch" | "scale"> = {
  left: "start",
  right: "end",
  center: "center",
  stretch: "stretch",
  scale: "scale",
};
const AXIS_Y: Record<ConstraintY, "start" | "end" | "center" | "stretch" | "scale"> = {
  top: "start",
  bottom: "end",
  center: "center",
  stretch: "stretch",
  scale: "scale",
};

/** Caja sin girar del hijo antes → después, sin redondear. Un eje con tamaño no numérico no cambia de tamaño. */
export function constrainBox(box: Box, cx: ConstraintX, cy: ConstraintY, from: Size2, to: Size2, sized: { w: boolean; h: boolean }): Box {
  const [x, w] = constrainAxis(box.x, box.w, AXIS_X[cx] ?? "start", from.w, to.w, sized.w);
  const [y, h] = constrainAxis(box.y, box.h, AXIS_Y[cy] ?? "start", from.h, to.h, sized.h);
  return { x, y, w, h };
}

/** Opciones de `constraintPatches` (spec 016 · D6). */
export interface ConstraintOptions {
  /** Escala todo el contenido (`scale/scale` en cada hijo, sin mirar sus constraints). Implícito en un `group`. */
  scaleAll?: boolean;
}

function collect(
  frame: JavNode,
  from: Size2,
  to: Size2,
  sizeOf: (id: string) => Size2 | null,
  out: Record<string, Partial<NodeProps>>,
  scaleAll: boolean,
): void {
  if (from.w === to.w && from.h === to.h) return;
  for (const child of freeChildren(frame)) {
    // Un grupo no tiene width/height: se trata como si los tuviera (su caja medida) y escala su contenido.
    const group = child.type === "group";
    const sized = { w: group || typeof child.width === "number", h: group || typeof child.height === "number" };
    // Un eje numérico parte de su width/height: lo medido solo vale en hug/fill (un hijo oculto mide 0 y `stretch`/`scale` lo aplastarían).
    // Numeric dimensions already are authoritative. Asking the editor for even one
    // unused measurement materializes/measures the entire subtree during a resize.
    const measured = group || typeof child.width !== "number" || typeof child.height !== "number"
      ? sizeOf(child.id)
      : null;
    const w0 = typeof child.width === "number" && !group ? child.width : measured?.w;
    const h0 = typeof child.height === "number" && !group ? child.height : measured?.h;
    if (w0 === undefined || h0 === undefined) continue;
    const size: Size2 = { w: w0, h: h0 };
    const x0 = child.x ?? 0;
    const y0 = child.y ?? 0;
    const cx = scaleAll ? "scale" : (child.constraintX ?? "left");
    const cy = scaleAll ? "scale" : (child.constraintY ?? "top");
    const box = constrainBox({ x: x0, y: y0, w: size.w, h: size.h }, cx, cy, from, to, sized);
    // Recorte con los límites del hijo: la posición no cambia, así `stretch` mantiene el borde izquierdo/superior.
    const w = sized.w ? round2(Math.max(1, clampSize(child, "width", box.w))) : size.w;
    const h = sized.h ? round2(Math.max(1, clampSize(child, "height", box.h))) : size.h;
    const x = round2(box.x);
    const y = round2(box.y);
    const patch: Partial<NodeProps> = {};
    if (x !== x0) patch.x = x;
    if (y !== y0) patch.y = y;
    if (!group && sized.w && w !== child.width) patch.width = w;
    if (!group && sized.h && h !== child.height) patch.height = h;
    if (Object.keys(patch).length) out[child.id] = patch;
    // Un hijo frame que cambia de tamaño recoloca a sus propios hijos libres con sus constraints; un grupo escala
    // su contenido (las instancias no: su contenido es del componente).
    if ((child.type === "frame" || group) && (w !== size.w || h !== size.h)) collect(child, size, { w, h }, sizeOf, out, group);
  }
}

/**
 * Patches de los descendientes de `frameId` cuando su caja pasa de `from` a `to` (el propio nodo excluido: con un
 * grupo, su patch lleva solo x/y y lo pone quien redimensiona). Recursivo: un hijo frame que cambia de tamaño propaga
 * a sus hijos libres con sus constraints; un hijo grupo escala todo su contenido. Los ejes con width/height numérico
 * parten de ese valor; los hug/fill (y los grupos), de `sizeOf(id)` (offsetWidth/Height). Sin medida → se salta.
 * `frameId` puede ser un `frame` o un `group` (este con `scaleAll` implícito: spec 016 · D6).
 */
export function constraintPatches(
  doc: JavDocument,
  frameId: string,
  from: Size2,
  to: Size2,
  sizeOf: (id: string) => Size2 | null,
  opts: ConstraintOptions = {},
): Record<string, Partial<NodeProps>> {
  const out: Record<string, Partial<NodeProps>> = {};
  const found = locate(doc, frameId);
  if (!found || (found.node.type !== "frame" && found.node.type !== "group")) return out;
  collect(found.node, from, to, sizeOf, out, found.node.type === "group" || opts.scaleAll === true);
  return out;
}
