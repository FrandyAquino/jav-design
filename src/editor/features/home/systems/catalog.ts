import { ARC_COMPONENT_COUNT, ARC_SECTIONS } from "../../../../core/library/arc/manifest.ts";
import type { HomeKit } from "../homeCatalog.ts";
import { searchMatches } from "../homeModel.ts";

// Solo datos de presentación. Las pruebas comprueban tamaños y dependencias con los kits de core.
export const FEATURED = ["jav", "shadcn", "arc"];
export const FILTERS = { all: "Todos", complete: "Completas", guides: "Guías" };
export type SystemFilter = keyof typeof FILTERS;
export const SAMPLES: Record<string, { count: number; caption: string; description?: string }> = {
  jav: { count: 4, caption: "Dashboard de ejemplo", description: "Button, Badge, StatCard y Encabezado de sección, con un dashboard de ejemplo." },
  shadcn: { count: 72, caption: "Login de ejemplo", description: "Button (5 variantes), formularios, overlays, navegación, Table y Chart, con un login de ejemplo." },
  arc: { count: ARC_COMPONENT_COUNT, caption: `${ARC_SECTIONS.length} ejemplos`, description: "Formularios, gráficas, IA, bloques y páginas para aplicaciones y sitios web. Incluye ocho acentos." },
  folio: { count: 18, caption: "18 componentes · editorial" },
  pulso: { count: 22, caption: "22 componentes · técnico" },
  brote: { count: 20, caption: "20 componentes · móvil" },
  referencias: { count: 0, caption: "8 composiciones · claro y oscuro" },
};

export function category(kit: HomeKit) {
  return kit.id === "referencias" ? "guides" : "complete";
}

export function filterCatalog(kits: HomeKit[], query: string, filter: SystemFilter) {
  const matches = kits.filter(kit => searchMatches(`${kit.name} ${kit.description} ${SAMPLES[kit.id]?.caption ?? ""}`, query));
  const featured = FEATURED.flatMap(id => matches.filter(kit => kit.id === id));
  const others = matches.filter(kit => !FEATURED.includes(kit.id));
  const counts = { all: others.length, complete: 0, guides: 0 };
  for (const kit of others) counts[category(kit)]++;
  return { featured, counts, tiles: others.filter(kit => filter === "all" || category(kit) === filter) };
}

export const quantity = (n: number, label = "componente") => n + " " + label + (n === 1 ? "" : "s");
