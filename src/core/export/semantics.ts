import { semanticBehavior } from "../model/semantics.ts";
import type { JavDocument, JavNode } from "../model/types.ts";
import { expandInstanceComplete } from "../render/resolve.ts";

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

/**
 * ¿Algún nodo del árbol efectivo tiene `semantic`, `alt` o enlace explícitos? Un adaptador externo no los recibe.
 * Sigue las instancias anidadas con la expansión completa (props, overrides, variante). Lo que no se puede
 * evaluar entero —expansión incompleta o presupuesto agotado— cuenta como «sí»: se conserva el componente
 * generado antes que perder la semántica. Un intercambio vinculado se pasa al adaptador como componente aparte.
 */
export function hasExplicitSemantics(doc: JavDocument, root: JavNode): boolean {
  let left = 20_000;
  const own = (n: Partial<JavNode>) => n.semantic !== undefined || n.alt !== undefined || n.href !== undefined;
  const visit = (n: JavNode): boolean => {
    if (--left < 0 || own(n)) return true;
    if (n.type === "instance") {
      const bind = n.bind && typeof n.bind === "object" ? n.bind : undefined;
      if (Object.values(n.overrides ?? {}).some(own)) return true;
      // Intercambio vinculado: el adaptador recibe el componente elegido como prop y ese componente se escribe
      // (y se comprueba) por su cuenta; aquí solo cuenta lo que la propia capa fija.
      if (bind && Object.hasOwn(bind, "ref")) return false;
      const expanded = expandInstanceComplete(doc, n);
      return expanded === null || own(expanded) || (expanded.children ?? []).some(visit);
    }
    return (n.children ?? []).some(visit);
  };
  return visit(root);
}
