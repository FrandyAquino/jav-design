import { ARC_COMPONENT_COUNT, ARC_SECTIONS } from "../../../core/library/arc/manifest.ts";

export const TEMPLATES = [
  { id: "starter", name: "Jav Kit", detail: "4 componentes + dashboard de ejemplo" },
  { id: "shadcn", name: "shadcn/ui", detail: "Kit neutral de shadcn + login de ejemplo" },
  { id: "arc", name: "Arc", detail: `${ARC_COMPONENT_COUNT} componentes y ${ARC_SECTIONS.length} ejemplos` },
  { id: "blank", name: "En blanco", detail: "Solo las variables Jav" },
] as const;

export type Template = typeof TEMPLATES[number]["id"];
export interface CreatedProject {
  id: string;
  name: string;
  template: Template;
  kit: string;
  size: string;
  startedAt: number;
  confirmedAt: number;
}

export function templateSize(template: Template) {
  if (template === "blank") return "Lienzo libre";
  if (template === "arc") return "1280 × 860";
  return "1280 × 800";
}
