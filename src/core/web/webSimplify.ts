/**
 * Aplanado de envoltorios del árbol web (spec 066 · D7, F3-T1). Puro.
 *
 * Una página real envuelve el contenido en muchos `div` que no pintan nada ni colocan nada: cuestan nodos del
 * tope (`maxNodes`) y niveles de profundidad sin cambiar lo que se ve. Aquí se quita un `box` cuando, con
 * seguridad, no aporta nada: sin pintura (fondo, imagen de fondo, degradado, borde, sombra, filtro, opacidad < 1),
 * sin recorte, sin `rot` ni `transformed`, sin flex que se pueda inferir como auto layout y con **un** solo hijo.
 * El hijo ocupa su sitio; como las cajas del árbol ya están en px de página, su geometría absoluta no cambia.
 *
 * Nunca se aplana:
 * - la raíz;
 * - un `box` cuya etiqueta da nombre de capa (`webLayerName` de `webImport.ts`: cabecera, botón, lista…): la persona
 *   lo ve en Capas;
 * - un hijo en flujo de un contenedor flex: el auto layout que se infiere del padre depende de su caja;
 * - nada que no sea `box` (texto, imagen, SVG, marcador o `field` quedan como están).
 *
 * Si el envoltorio iba fuera del flujo (`abs`) de un padre flex, el hijo hereda `abs`; bajo un padre sin flex, `abs`
 * no significa nada y se quita (el árbol solo lo lleva en hijos de un flex). Pila explícita, sin recursión: una
 * página de 10 000 niveles no desborda la pila. No muta la entrada.
 */
import { inferWebLayout } from "./webLayout.ts";
import type { WebNode, WebTree } from "./webTree.ts";

/**
 * Etiquetas con nombre de capa propio: las mismas claves que `webLayerName` (`webImport.ts`). Copia y no import
 * porque esto corre en el worker del decodificador (F3-T5) y `webImport.ts` arrastra el catálogo de fuentes y el
 * importador de SVG; `webSimplify.test.ts` comprueba que las dos listas coinciden.
 */
export const WEB_NAMED_TAGS: ReadonlySet<string> = new Set([
  "header", "nav", "main", "footer", "section", "article", "aside", "form", "button", "a", "ul", "ol", "li",
  "h1", "h2", "h3", "h4", "h5", "h6", "img", "picture", "input", "textarea", "select", "before", "after", "marker",
]);

export interface SimplifyResult {
  tree: WebTree;
  /** `box` quitados. */
  flattened: number;
}

type BoxNode = Extract<WebNode, { k: "box" }>;

/** ¿Pinta algo por sí mismo? (lo mismo que decide si la conversión crea un frame, sin el radio, que solo no se ve). */
function paints(n: BoxNode): boolean {
  const s = n.style;
  return (
    s.bg !== undefined ||
    s.bgImage !== undefined ||
    !!s.backgrounds?.length || !!s.issues?.length || !!s.blendMode ||
    (s.gradientStops?.length ?? 0) > 0 ||
    (s.border?.w.some((w) => w > 0) ?? false) ||
    (s.shadows?.length ?? 0) > 0 ||
    (s.opacity !== undefined && s.opacity < 1) ||
    !!s.blur ||
    !!s.backdropBlur
  );
}

/** ¿Su flex se convertiría en auto layout? Entonces coloca a su hijo y no es un envoltorio. */
function layoutMatters(n: BoxNode): boolean {
  if (!n.flex) return false;
  const flow = n.children.filter((c) => !c.abs);
  return flow.length > 0 && inferWebLayout(n.box, n.flex, flow.map((c) => c.box)) !== null;
}

/** `n` puede desaparecer bajo `parent` (que tiene `flex` o no). */
function flattenable(n: WebNode, parent: BoxNode): boolean {
  if (n.k !== "box") return false;
  if (n.children.length !== 1) return false;
  if (n.rot !== undefined || n.flipX || n.sizeLimits || n.style.transformed || n.style.clipsContent || n.style.insetClip) return false;
  if (paints(n)) return false;
  if (WEB_NAMED_TAGS.has(n.tag) || n.tag === "p") return false;
  if (parent.flex && !n.abs) return false;
  return !layoutMatters(n);
}

/** El único hijo de `wrapper`, colocado en `parent`: hereda `abs` solo si `parent` es flex. */
function lift(wrapper: BoxNode, parent: BoxNode): WebNode {
  const child = wrapper.children[0]!;
  const abs = parent.flex !== undefined && wrapper.abs === true;
  if (abs === (child.abs === true)) return child;
  if (abs) return { ...child, abs: true };
  const { abs: _abs, ...rest } = child;
  return rest as WebNode;
}

/** D7: quita los envoltorios sin efecto. Ver el comentario del módulo. */
export function simplifyWebTree(tree: WebTree): SimplifyResult {
  let flattened = 0;
  const root: WebNode = tree.root.k === "box" ? { ...tree.root, children: tree.root.children } : tree.root;
  // Cada copia de `box` en la pila todavía apunta a los hijos originales: se sustituyen aquí.
  const stack: BoxNode[] = root.k === "box" ? [root] : [];
  while (stack.length > 0) {
    const parent = stack.pop()!;
    const next: WebNode[] = [];
    for (let child of parent.children) {
      while (flattenable(child, parent)) {
        child = lift(child as BoxNode, parent);
        flattened++;
      }
      if (child.k === "box") {
        const copy: BoxNode = { ...child, children: child.children };
        stack.push(copy);
        next.push(copy);
      } else {
        next.push(child);
      }
    }
    parent.children = next;
  }
  return { tree: { ...tree, root }, flattened };
}
