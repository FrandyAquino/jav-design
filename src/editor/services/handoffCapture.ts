import { resolveResponsiveTree } from "../../core/model/responsive.ts";
import { pageById } from "../../core/model/pages.ts";
import { isDescendant } from "../../core/model/tree.ts";
import type { JavDocument } from "../../core/model/types.ts";

/** Montar solo la raíz que establece el layout y los temas del frame pedido. */
export function handoffRoot(doc: JavDocument, pageId: string, id: string, width?: number) {
  const key = id.split("/")[0]!;
  const root = pageById(doc, pageId)?.children.find((n) => n.id === key || isDescendant(n, key));
  if (!root) throw Error("El frame ya no está en esa página.");
  if (width === undefined) return root;
  if (!Number.isInteger(width) || width < 1 || width > 4000) throw Error("Ancho de referencia inválido.");
  if (root.responsive?.enabled) return resolveResponsiveTree(doc, root, width);
  if (key === root.id && typeof root.width === "number" && root.width !== width) throw Error("El frame es fijo.");
  return root;
}
