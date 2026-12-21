import type { JavNode } from "../../model/types.ts";

// Metadatos para Inicio y el selector. Los nodos del catálogo se cargan al abrir Librerías.
export const ARC_SECTIONS = [
  { id: "arc", marker: "arc-sec-buttons", name: "Componentes", count: 80 },
  { id: "arc-blocks", marker: "arc-sec-blocks-shell", name: "Bloques", count: 25 },
  { id: "arc-ai", marker: "arc-sec-ai-widgets", name: "IA", count: 38 },
  { id: "arc-forms", marker: "arc-sec-forms-inputs", name: "Formularios", count: 57 },
  { id: "arc-ai-plus", marker: "arc-sec-ai-plus-widgets", name: "IA+", count: 42 },
  { id: "arc-charts", marker: "arc-sec-charts", name: "Gráficas", count: 44 },
  { id: "arc-special", marker: "arc-sec-special-glass", name: "Especiales", count: 56 },
  { id: "arc-pages", marker: "arc-sec-pages-app", name: "Páginas", count: 28 },
  { id: "arc-site", marker: "arc-sec-site", name: "Sitio", count: 28 },
] as const;

export const ARC_COMPONENT_COUNT = ARC_SECTIONS.reduce((sum, section) => sum + section.count, 0);

const byRoot = new Map(ARC_SECTIONS.map(section => [section.id + "-kit", section]));

/** La primera categoría también identifica una sección si se eliminó su cabecera. */
export function arcSection(node: JavNode) {
  const section = byRoot.get(node.id);
  return section && node.type === "frame" && node.children?.some(child => child.id === node.id + "-head" || child.id === section.marker) ? section : undefined;
}
