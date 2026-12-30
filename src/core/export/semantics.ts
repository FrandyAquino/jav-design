import { semanticBehavior } from "../model/semantics.ts";
import type { JavNode } from "../model/types.ts";

/** Etiqueta y atributos ARIA (sin escapar) que comparten la exportación HTML y la React (U12). */
export interface ExportSemantics { tag: string; attrs: ReadonlyArray<readonly [string, string]> }

/**
 * Las capas compuestas conservan su semántica sin imponer restricciones de anidación del HTML a sus capas.
 * Prioridad: enlace > texto alternativo > etiqueta. Nunca se usa el nombre de la capa.
 */
export function staticSemantics(node: JavNode, link: string | null): ExportSemantics {
  if (link) return { tag: "a", attrs: [] };
  // Sin `link` (no hay o está dentro de otro enlace) se decide sin el href, como siempre.
  const b = semanticBehavior(node, { ignoreLink: true });
  if (b.kind === "image") return { tag: "div", attrs: [["role", "img"], ["aria-label", b.label]] };
  if (b.kind === "hidden") return { tag: "div", attrs: [["aria-hidden", "true"]] };
  if (b.kind !== "tag") return { tag: "div", attrs: [] };
  const semantic = b.tag;
  if (semantic === "ul" || semantic === "ol") return { tag: "div", attrs: [["role", "list"]] };
  if (semantic === "li") return { tag: "div", attrs: [["role", "listitem"]] };
  if (node.type === "frame" && semantic === "p") return { tag: "div", attrs: [["role", "paragraph"]] };
  const heading = /^h([1-6])$/.exec(semantic);
  if (node.type === "frame" && heading) return { tag: "div", attrs: [["role", "heading"], ["aria-level", heading[1]]] };
  return { tag: semantic, attrs: [] };
}

/** ¿Alguna capa del árbol (acotado) tiene `semantic`, `alt` o enlace explícitos? Un adaptador externo no los recibe. */
export function hasExplicitSemantics(root: JavNode): boolean {
  let left = 20_000;
  const visit = (n: JavNode): boolean => {
    if (--left < 0) return true;
    if (n.semantic !== undefined || n.alt !== undefined || n.href !== undefined) return true;
    return (n.children ?? []).some(visit);
  };
  return visit(root);
}
