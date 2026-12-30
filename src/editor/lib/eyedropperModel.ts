import { compactFill, paintsOf, strokesOf, compactStrokes } from "../../core/model/paints.ts";
import { responsiveProps, responsiveRoot, type ResponsiveProfile } from "../../core/model/responsive.ts";
import { locate } from "../../core/model/tree.ts";
import type { JavDocument, JavNode, Paint } from "../../core/model/types.ts";
import { MAX_OPS_EDITOR } from "../../core/operations/limits.ts";
import type { Op } from "../../core/operations/ops.ts";
import { isLocked } from "./doc.ts";

/** Cuentagotas (lógica pura): qué propiedad de cada capa recibe el color elegido y cómo se escribe. */

const FILL_TYPES = new Set<JavNode["type"]>(["frame", "rect", "ellipse", "path", "polygon", "star"]);
const COLOR_TYPES = new Set<JavNode["type"]>(["text", "icon"]);

/** Copia sin `visible: false`: elegir un color en una capa oculta la deja a la vista. */
function shown<T extends { visible?: boolean }>(item: T): T {
  const { visible: _visible, ...rest } = item;
  return rest as T;
}

/**
 * Cambios a `update` para pintar `hex` en la capa, o `null` si no tiene dónde ponerlo (grupo, imagen, instancia…).
 * - Texto e icono: su `color`.
 * - Relleno: la capa de más arriba pasa a sólida de ese color (conserva opacidad y fusión); sin relleno, uno nuevo.
 *   Un trazado sin relleno y con borde (línea, flecha) cambia el color de su primer borde.
 */
export function eyedropperPatch(node: JavNode, hex: string): Record<string, unknown> | null {
  if (COLOR_TYPES.has(node.type)) return { color: hex };
  if (!FILL_TYPES.has(node.type)) return null;
  const paints = paintsOf(node.fill);
  if (paints.length === 0 && node.type === "path") {
    const strokes = strokesOf(node.stroke);
    if (strokes.length > 0) {
      const at = Math.max(0, strokes.findIndex((s) => s.visible !== false));
      return { stroke: compactStrokes(strokes.map((s, i) => (i === at ? { ...shown(s), color: hex } : s))) };
    }
  }
  const at = Math.max(0, paints.findIndex((p) => p.visible !== false));
  const top = paints[at];
  const solid: Paint = {
    type: "solid",
    color: hex,
    ...(top?.opacity !== undefined && { opacity: top.opacity }),
    ...(top?.blendMode !== undefined && { blendMode: top.blendMode }),
  };
  return { fill: compactFill(top ? paints.map((p, i) => (i === at ? solid : p)) : [solid]) };
}

/** Perfil de la vista previa responsive con el que se pidió el color (la guarda de lotes escribe en él). */
export interface PickResponsive {
  rootId: string;
  profile: ResponsiveProfile;
}

/** Dónde se pidió el color: si cualquiera de estos cambia mientras se elige, el color ya no es para esa selección. */
export interface PickScope {
  docId: string;
  pageId: string;
  selection: readonly string[];
  /** Perfil responsive activo al pedirlo: cambiarlo mientras se elige invalida el gesto. */
  responsive?: PickResponsive | null;
}

/** Mismo documento, página, perfil responsive y selección exacta (mismo orden). */
export const sameScope = (a: PickScope, b: PickScope): boolean =>
  a.docId === b.docId && a.pageId === b.pageId && a.selection.length === b.selection.length && a.selection.every((id, i) => id === b.selection[i])
  && (a.responsive?.rootId ?? null) === (b.responsive?.rootId ?? null) && (a.responsive?.profile ?? null) === (b.responsive?.profile ?? null);

export const BATCH_LIMIT_MESSAGE = `El cuentagotas pinta como mucho ${MAX_OPS_EDITOR} capas a la vez: elige menos capas y vuelve a pulsar C.`;

/** Motivo para no abrir el selector con esta selección (más capas que un lote), o `null`. */
export const eyedropperBlocker = (ids: readonly string[]): string | null => (ids.length > MAX_OPS_EDITOR ? BATCH_LIMIT_MESSAGE : null);

/**
 * Un `update` por capa elegida que sigue existiendo, desbloqueada y con dónde poner el color, leído del documento ACTUAL.
 * Con una vista previa responsive, las capas de esa raíz parten de su nodo efectivo en el perfil: la guarda de lotes
 * escribe el resultado en el override del perfil, y construirlo desde la base perdería las capas y la opacidad propias.
 */
export function eyedropperOps(doc: JavDocument, ids: readonly string[], hex: string, responsive?: PickResponsive | null): Op[] {
  return ids.flatMap((id) => {
    const found = isLocked(doc, id) ? null : locate(doc, id)?.node;
    const node = found && responsive && responsiveRoot(doc, id)?.id === responsive.rootId ? responsiveProps(found, responsive.profile) : found;
    const props = node && eyedropperPatch(node, hex);
    return props ? [{ op: "update" as const, id, props }] : [];
  });
}
