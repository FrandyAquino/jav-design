import { isDescendant, locate } from "../../core/model/tree.ts";
import type { JavDocument } from "../../core/model/types.ts";

/**
 * Capas de la selección que se exportan como código (spec 028): un hijo de instancia (`inst/hijo`, también
 * anidado) sube a la instancia raíz (`widened`), sin repetir ni ids que ya no existen, y sin descendientes de
 * otra capa seleccionada (saldrían dos veces). Lo comparten el panel Código y «Copiar como HTML».
 */
export function codeSelection(doc: JavDocument, selection: readonly string[]): { ids: string[]; widened: boolean } {
  let widened = false;
  const ids: string[] = [];
  for (const raw of selection) {
    const slash = raw.indexOf("/");
    const id = slash >= 0 ? raw.slice(0, slash) : raw;
    if (slash >= 0) widened = true;
    if (!id || ids.includes(id) || !locate(doc, id)) continue;
    ids.push(id);
  }
  const nodes = ids.map((id) => locate(doc, id)!.node);
  return { ids: ids.filter((id) => !nodes.some((n) => n.id !== id && isDescendant(n, id))), widened };
}
