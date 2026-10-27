import { parentLayoutOf } from "../../core/style.ts";
import { locate } from "../../core/tree.ts";
import type { JavDocument } from "../../core/types.ts";

/** ¿Se puede mover libremente (x/y)? Solo en la raíz o dentro de frames sin auto-layout. */
export function isAbsolute(doc: JavDocument, id: string): boolean {
  if (id.includes("/")) return false;
  const found = locate(doc, id);
  if (!found) return false;
  const layout = parentLayoutOf(found.parent);
  return layout === "root" || layout === "none";
}
