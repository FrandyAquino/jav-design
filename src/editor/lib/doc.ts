import { isFreeChild } from "../../core/model/layout.ts";
import { pageById } from "../../core/model/pages.ts";
import { layoutParentOf } from "../../core/model/slots.ts";
import { locate } from "../../core/model/tree.ts";
import type { JavDocument, JavNode, JavPage } from "../../core/model/types.ts";

const NO_ROOTS: JavNode[] = [];

/** Página activa: la de `pageId` si existe; si no (p. ej. aún no llegó el doc nuevo), la primera. */
export function activePage(state: { doc: JavDocument | null; pageId: string }): JavPage | undefined {
  if (!state.doc) return undefined;
  return pageById(state.doc, state.pageId) ?? state.doc.pages[0];
}

/** Hijos raíz de una página. Devuelve el array del documento (o uno vacío constante): estable para selectores. */
export function pageRoots(doc: JavDocument | null, pageId: string): JavNode[] {
  return (doc && pageById(doc, pageId)?.children) || NO_ROOTS;
}

/**
 * ¿Se puede mover libremente (x/y)? En la raíz, dentro de frames sin auto layout o `absolute` en un auto layout.
 * El contenido de un slot mira el layout de su frame slot, no el de la instancia (spec 030 · D4).
 */
export function isAbsolute(doc: JavDocument, id: string): boolean {
  if (id.includes("/")) return false;
  const found = locate(doc, id);
  if (!found) return false;
  return isFreeChild(found.node, found.parent?.type === "instance" ? layoutParentOf(doc, id) : found.parent);
}

/** Tipo de nodo en español: lo que se muestra cuando una capa no tiene nombre (nunca el id ni el tipo crudo). */
export const NODE_TYPE_LABEL: Record<JavNode["type"], string> = {
  frame: "Frame",
  group: "Grupo",
  rect: "Rectángulo",
  ellipse: "Elipse",
  text: "Texto",
  image: "Imagen",
  icon: "Icono",
  instance: "Instancia",
  path: "Trazado",
  polygon: "Polígono",
  star: "Estrella",
};

/** Nombre visible de una capa: su nombre o, si no tiene, su tipo en español. */
export function layerName(node: JavNode): string {
  return node.name || NODE_TYPE_LABEL[node.type] || "Capa";
}

/** Etiqueta del árbol de capas: como `layerName`, pero los textos e iconos sin nombre muestran su contenido. */
export function layerLabel(node: JavNode): string {
  if (node.name) return node.name;
  if (node.type === "text") return node.text?.slice(0, 32) || NODE_TYPE_LABEL.text;
  if (node.type === "icon") return node.icon ?? NODE_TYPE_LABEL.icon;
  return NODE_TYPE_LABEL[node.type];
}

/** Corta una ruta de ids (de `idPath`) en la primera capa bloqueada: en el canvas, lo bloqueado y su contenido no se eligen. */
export function unlockedPath(doc: JavDocument, path: string[]): string[] {
  const i = path.findIndex((id) => !id.includes("/") && locate(doc, id)?.node.locked === true);
  return i < 0 ? path : path.slice(0, i);
}

/** ¿Está bloqueado el nodo o alguno de sus ancestros? */
export function isLocked(doc: JavDocument, id: string): boolean {
  const visit = (nodes: JavNode[], inherited: boolean): boolean | null => {
    for (const n of nodes) {
      const locked = inherited || n.locked === true;
      if (n.id === id) return locked;
      const hit = n.children ? visit(n.children, locked) : null;
      if (hit !== null) return hit;
    }
    return null;
  };
  // Los hijos de instancia (`inst/hijo`) heredan de la instancia.
  return doc.pages.map((p) => visit(p.children, false)).find((v) => v !== null) ?? (id.includes("/") ? isLocked(doc, id.split("/")[0]!) : false);
}

/** Posición (x/y en unidades del canvas, redondeada) de una caja en pantalla respecto a la de su nuevo contenedor. */
export function positionWithin(
  child: { left: number; top: number },
  container: { left: number; top: number },
  zoom: number,
): { x: number; y: number } {
  const z = zoom > 0 ? zoom : 1;
  return { x: Math.round((child.left - container.left) / z), y: Math.round((child.top - container.top) / z) };
}
