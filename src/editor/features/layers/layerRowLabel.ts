import type { JavNode } from "../../../core/model/types.ts";
import { isSetRow } from "./variantLayers.ts";

/** Tipo de capa tal como se anuncia en Capas (el icono de tipo es decorativo). */
const TYPE_LABEL: Record<JavNode["type"], string> = {
  frame: "frame",
  group: "grupo",
  rect: "rectángulo",
  ellipse: "elipse",
  text: "texto",
  image: "imagen",
  icon: "icono",
  instance: "instancia",
  path: "trazado",
  polygon: "polígono",
  star: "estrella",
  table: "tabla",
};

/**
 * Sufijo accesible de una fila de Capas (issue #51): tipo, máscara, oculta, bloqueada y editada por un agente,
 * en ese orden («, frame, máscara, oculta, bloqueada»). Lo que la vista muestra con opacidad, candado, color o
 * punto también lo oye el lector de pantalla; los botones internos quedan fuera del nombre de la fila.
 */
export function layerRowStateSuffix(node: JavNode, flags: { agent: boolean }): string {
  const parts: string[] = [];
  parts.push(node.reusable ? "componente" : isSetRow(node) ? "conjunto de variantes" : TYPE_LABEL[node.type]);
  if (node.mask) parts.push("máscara");
  if (node.visible === false) parts.push("oculta");
  if (node.locked === true) parts.push("bloqueada");
  if (flags.agent) parts.push("editada por un agente");
  return `, ${parts.join(", ")}`;
}
