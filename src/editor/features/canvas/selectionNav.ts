// Navegación de la selección con el teclado (Tab / ⇧Tab entre hermanas, como en Figma). Puro sobre el documento.
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument } from "../../../core/model/types.ts";

/**
 * Hermana siguiente (o anterior con `back`) de la única capa elegida, en el orden de Capas (la de encima primero, que
 * en el documento es la última). Salta las ocultas y las bloqueadas y da la vuelta. null si no hay a dónde ir: varias
 * elegidas, un interno de instancia (`inst/hijo`) o ninguna hermana elegible.
 */
export function siblingSelection(doc: JavDocument, selection: readonly string[], back: boolean): string | null {
  if (selection.length !== 1) return null;
  const id = selection[0]!;
  if (id.includes("/")) return null;
  const found = locate(doc, id);
  if (!found) return null;
  // Capas pinta la lista al revés: «siguiente» en pantalla es el índice anterior del documento.
  const order = [...found.siblings].reverse();
  const at = order.findIndex((n) => n.id === id);
  for (let step = 1; step < order.length; step++) {
    const i = (at + (back ? -step : step) + order.length * step) % order.length;
    const node = order[i]!;
    if (node.visible === false || node.locked === true) continue;
    return node.id;
  }
  return null;
}
