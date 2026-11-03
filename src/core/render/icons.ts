// Validación y nombres de iconos por familia (spec 033). Lucide va siempre cargado; Material y Phosphor solo si su
// catálogo ya se cargó (`ensureIconCatalogs`, `loadIconCatalog`): este módulo está en el grafo inicial del editor
// (vía ops.ts) y no importa sus catálogos estáticamente.
import type { IconSetId } from "../model/types.ts";
import { ICON_SET_INFO, ICON_SETS, iconCatalogIfLoaded, toPascal } from "./iconSets.ts";

export const FALLBACK_ICON = ICON_SET_INFO.lucide.fallback;

/** Nombre canónico en su familia (Lucide por defecto); acepta alias, PascalCase y separadores. null si no existe o sin catálogo. */
export function canonicalIcon(name: string | undefined, set: IconSetId = "lucide"): string | null {
  if (!name) return null;
  return iconCatalogIfLoaded(set)?.canonical(name) ?? null;
}

/**
 * Nombre del componente exportado: Lucide `ArrowRight` (de lucide-react), Phosphor `ArrowRightIcon`
 * (@phosphor-icons/react 2.1) y Material `MaterialArrowForward` (componente en línea). Inexistente → la reserva.
 */
export function iconComponent(name: string | undefined, set: IconSetId = "lucide"): string {
  const canonical = canonicalIcon(name, set) ?? ICON_SET_INFO[set].fallback;
  if (set === "phosphor") return `${toPascal(canonical)}Icon`;
  if (set === "material") return `Material${toPascal(canonical)}`;
  return toPascal(canonical);
}

/** Iconos parecidos de la familia, del más cercano al más lejano. Sin catálogo cargado, ninguno. */
export function suggestIcons(name: string, max = 3, set: IconSetId = "lucide"): string[] {
  return iconCatalogIfLoaded(set)?.suggest(name, max) ?? [];
}

/** Ejemplo de nombre de una familia para el aviso de icono vacío. */
export function emptyIconWarning(set: IconSetId = "lucide"): string {
  const info = ICON_SET_INFO[set];
  return `icono vacío; se verá como ${info.fallback}. Usa un nombre de ${info.name} como ${JSON.stringify(info.example)}.`;
}

/**
 * Aviso para un icono inexistente en su familia (sin el prefijo "op[n] · "); null si existe o si el catálogo de
 * la familia aún no se cargó (no se avisa de lo que no se sabe). Spec 033 · D7.
 */
export function iconWarning(name: string, set: IconSetId = "lucide"): string | null {
  const catalog = iconCatalogIfLoaded(set);
  if (!catalog || catalog.canonical(name)) return null;
  const info = ICON_SET_INFO[set];
  let text = `icono ${JSON.stringify(name)} no existe en ${info.name} ${info.version}; se verá como ${info.fallback}.`;
  const similar = catalog.suggest(name);
  if (similar.length > 0) text += ` Parecidos: ${similar.map((s) => JSON.stringify(s)).join(", ")}.`;
  const elsewhere = ICON_SETS.find((other) => other !== set && iconCatalogIfLoaded(other)?.canonical(name));
  if (elsewhere) text += ` Existe en ${ICON_SET_INFO[elsewhere].name}: añade "iconSet": ${JSON.stringify(elsewhere)}.`;
  else if (set === "lucide" && similar.length === 0) text += " Lucide ya no incluye logotipos de marcas: usa una imagen o un texto.";
  return text;
}
