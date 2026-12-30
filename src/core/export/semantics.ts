import { isStaticSemantic } from "../model/semantics.ts";
import type { JavNode } from "../model/types.ts";

/** Etiqueta y atributos ARIA (sin escapar) que comparten la exportación HTML y la React (U12). */
export interface ExportSemantics { tag: string; attrs: ReadonlyArray<readonly [string, string]> }

/**
 * Las capas compuestas conservan su semántica sin imponer restricciones de anidación del HTML a sus capas.
 * Prioridad: enlace > texto alternativo > etiqueta. Nunca se usa el nombre de la capa.
 */
export function staticSemantics(node: JavNode, link: string | null): ExportSemantics {
  if (link) return { tag: "a", attrs: [] };
  if (node.alt !== undefined && (node.type === "image" || node.type === "rect" || node.type === "frame")) {
    return { tag: "div", attrs: node.alt ? [["role", "img"], ["aria-label", node.alt]] : [["aria-hidden", "true"]] };
  }
  const semantic = node.semantic;
  if (!isStaticSemantic(semantic) || node.type !== "text" && node.type !== "frame") return { tag: "div", attrs: [] };
  if (semantic === "ul" || semantic === "ol") return { tag: "div", attrs: [["role", "list"]] };
  if (semantic === "li") return { tag: "div", attrs: [["role", "listitem"]] };
  if (node.type === "frame" && semantic === "p") return { tag: "div", attrs: [["role", "paragraph"]] };
  const heading = /^h([1-6])$/.exec(semantic);
  if (node.type === "frame" && heading) return { tag: "div", attrs: [["role", "heading"], ["aria-level", heading[1]]] };
  return { tag: semantic, attrs: [] };
}
