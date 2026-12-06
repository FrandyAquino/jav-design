import type { JavNode } from "../../../core/model/types.ts";
import type { WorldBox } from "../../lib/canvasMount.ts";
import { modelBox } from "./cullModel.ts";

/**
 * Reparte lo que encuadra «Ajustar a pantalla» (F3): raíces visibles con caja exacta del modelo o medida y vigente
 * (`measured`, la de `measuredRootBox`) no necesitan el DOM; el resto (hug sin medir, ocultas, capas interiores de una
 * selección, ids de otra página) se monta y se mide como antes. Es la misma caja que daría `getBoundingClientRect`.
 */
export function fitBoxes(
  ids: readonly string[],
  pageRoots: readonly JavNode[],
  measured: (root: JavNode) => WorldBox | null,
): { known: WorldBox[]; measure: string[] } {
  const roots = new Map(pageRoots.map((n) => [n.id, n]));
  const known: WorldBox[] = [];
  const measure: string[] = [];
  for (const id of ids) {
    const root = roots.get(id);
    // Oculta: `display: none` da un rectángulo vacío en el DOM; se conserva ese resultado midiéndola como antes.
    const box = root && root.visible !== false ? (modelBox(root) ?? measured(root)) : null;
    if (box) known.push(box);
    else measure.push(id);
  }
  return { known, measure };
}
