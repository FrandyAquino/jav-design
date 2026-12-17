// El formulario necesita solo los nombres y las medidas. Una prueba los contrasta con el catálogo completo.
export const ARC_OPTIONS = [
  { id: "arc", name: "Arc" },
  { id: "arc-blocks", name: "Arc · Bloques" },
  { id: "arc-ai", name: "Arc · IA" },
  { id: "arc-forms", name: "Arc · Formularios" },
  { id: "arc-ai-plus", name: "Arc · IA+" },
  { id: "arc-charts", name: "Arc · Gráficas" },
  { id: "arc-special", name: "Arc · Especiales" },
  { id: "arc-pages", name: "Arc · Páginas" },
  { id: "arc-site", name: "Arc · Sitio" },
];

export const TEMPLATES = [
  { id: "starter", name: "Jav Kit", detail: "4 componentes + dashboard de ejemplo" },
  { id: "shadcn", name: "shadcn/ui", detail: "Kit neutral de shadcn + login de ejemplo" },
  { id: "arc", name: "Arc", detail: "uiarc.dev: elige cuál de sus kits" },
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

export function templateSize(template: Template, arcKit: string) {
  if (template === "blank") return "Lienzo libre";
  if (template === "arc") return arcKit === "arc" ? "1280 × 860" : "1200 × auto";
  return "1280 × 800";
}
