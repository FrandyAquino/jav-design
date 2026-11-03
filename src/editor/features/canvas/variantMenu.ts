import { MAX_COMPONENT_PROPS, bindingOwnerOf } from "../../../core/model/componentProps.ts";
import { setOfVariant } from "../../../core/model/componentVariants.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../core/model/types.ts";
import { MAX_PROPS_PROBLEM, SWAP_OWN_CHANGES, addVariantProblem, combineProblem, hasOwnChanges } from "../../../core/operations/variantEdit.ts";
import type { MenuItem } from "./contextMenuModel.ts";

/**
 * Entradas de variantes y propiedades del menú contextual (spec 031 · D13):
 * - ≥ 2 componentes seleccionados → «Combinar como variantes» (desactivada si alguno ya está en un conjunto o
 *   no comparten contenedor);
 * - un componente suelto o una variante → «Añadir variante»;
 * - una capa dentro de un componente → «Crear propiedad de visibilidad», «… de texto» (textos) y
 *   «… de intercambio» (instancias anidadas; desactivada si tiene cambios propios).
 * Sin atajos nuevos. Fuera de esos casos no añade nada.
 */
export function componentVariantItems(doc: JavDocument, node: JavNode | null, selection: readonly string[]): MenuItem[] {
  const items: MenuItem[] = [];
  const editable = selection.filter((id) => !id.includes("/"));
  if (editable.length >= 2 && editable.length === selection.length && editable.every((id) => locate(doc, id)?.node.reusable)) {
    items.push({ action: "combineVariants", label: "Combinar como variantes", disabled: combineProblem(doc, editable) ?? undefined });
  }
  if (!node || selection.length !== 1) return items;
  if (node.reusable) {
    const variant = !!setOfVariant(doc, node.id);
    const nested = !variant && insideComponent(doc, node.id);
    if (!nested) items.push({ action: "addVariant", label: "Añadir variante", disabled: addVariantProblem(doc, node.id) ?? undefined });
    return items;
  }
  const owner = bindingOwnerOf(doc, node.id);
  if (!owner) return items;
  const full = (owner.componentProps?.length ?? 0) >= MAX_COMPONENT_PROPS ? MAX_PROPS_PROBLEM : undefined;
  items.push({ action: "propVisible", label: "Crear propiedad de visibilidad", disabled: full });
  if (node.type === "text") items.push({ action: "propText", label: "Crear propiedad de texto", disabled: full });
  if (node.type === "instance") {
    items.push({ action: "propSwap", label: "Crear propiedad de intercambio", disabled: full ?? (hasOwnChanges(node) ? SWAP_OWN_CHANGES : undefined) });
  }
  return items;
}

/** ¿Hay un componente o una instancia por encima de `id`? (ahí no cabe un conjunto). */
function insideComponent(doc: JavDocument, id: string): boolean {
  for (let cur = locate(doc, id)?.parent ?? null; cur; cur = locate(doc, cur.id)?.parent ?? null) {
    if (cur.reusable || cur.type === "instance") return true;
  }
  return false;
}
