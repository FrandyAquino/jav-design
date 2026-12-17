import type { HomeKit } from "../homeCatalog.ts";
import { searchMatches } from "../homeModel.ts";

// Solo datos de presentación. Las pruebas comprueban tamaños y dependencias con los kits de core.
export const FEATURED = ["jav", "shadcn", "arc"];
export const FILTERS = { all: "Todos", complete: "Completas", arc: "Arc", guides: "Guías" };
export type SystemFilter = keyof typeof FILTERS;
export const SAMPLES: Record<string, { count: number; caption: string; description?: string }> = {
  jav: { count: 4, caption: "Dashboard de ejemplo", description: "Button, Badge, StatCard y Encabezado de sección, con un dashboard de ejemplo." },
  shadcn: { count: 72, caption: "Login de ejemplo", description: "Button (5 variantes), formularios, overlays, navegación, Table y Chart, con un login de ejemplo." },
  arc: { count: 80, caption: "Ajustes de ejemplo", description: "De Button y Split Button a Data Table, Dialog y User Menu, con unos ajustes de ejemplo." },
  folio: { count: 18, caption: "18 componentes · editorial" },
  pulso: { count: 22, caption: "22 componentes · técnico" },
  brote: { count: 20, caption: "20 componentes · móvil" },
  "arc-blocks": { count: 25, caption: "Landing de ejemplo" },
  "arc-ai": { count: 38, caption: "Chat de ejemplo" },
  "arc-forms": { count: 57, caption: "Reserva de ejemplo" },
  "arc-ai-plus": { count: 42, caption: "Requiere Arc · IA" },
  "arc-charts": { count: 44, caption: "Dashboard de ejemplo" },
  "arc-special": { count: 56, caption: "Fotogramas fijos" },
  "arc-pages": { count: 28, caption: "Login de ejemplo" },
  "arc-site": { count: 28, caption: "Tienda de ejemplo" },
  referencias: { count: 0, caption: "8 composiciones · claro y oscuro" },
};

export function category(kit: HomeKit) {
  return kit.id === "referencias" ? "guides" : kit.requires?.includes("arc") ? "arc" : "complete";
}

export function filterCatalog(kits: HomeKit[], query: string, filter: SystemFilter) {
  const matches = kits.filter(kit => searchMatches(`${kit.name} ${kit.description} ${SAMPLES[kit.id]?.caption ?? ""}`, query));
  const featured = FEATURED.flatMap(id => matches.filter(kit => kit.id === id));
  const others = matches.filter(kit => !FEATURED.includes(kit.id));
  const counts = { all: others.length, arc: 0, complete: 0, guides: 0 };
  for (const kit of others) counts[category(kit)]++;
  return { featured, counts, tiles: others.filter(kit => filter === "all" || category(kit) === filter) };
}

export const quantity = (n: number, label = "componente") => n + " " + label + (n === 1 ? "" : "s");

// Agrupaciones de la vista previa de Arc, contrastadas con el inventario publicable.
export const ARC_SECTIONS = [
  ["Botones y acciones",10], ["Formularios",18], ["Datos y tablas",19],
  ["Diálogos y menús",14], ["Avisos y progreso",14], ["Navegación",5],
] as const;
