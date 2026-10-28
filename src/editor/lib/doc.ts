import { parentLayoutOf } from "../../core/style.ts";
import { locate } from "../../core/tree.ts";
import type { JavDocument, JavNode } from "../../core/types.ts";

/** ¿Se puede mover libremente (x/y)? Solo en la raíz o dentro de frames sin auto-layout. */
export function isAbsolute(doc: JavDocument, id: string): boolean {
  if (id.includes("/")) return false;
  const found = locate(doc, id);
  if (!found) return false;
  const layout = parentLayoutOf(found.parent);
  return layout === "root" || layout === "none";
}

/** Tipo de nodo en español: lo que se muestra cuando una capa no tiene nombre (nunca el id ni el tipo crudo). */
export const NODE_TYPE_LABEL: Record<JavNode["type"], string> = {
  frame: "Frame",
  rect: "Rectángulo",
  ellipse: "Elipse",
  text: "Texto",
  image: "Imagen",
  icon: "Icono",
  instance: "Instancia",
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
