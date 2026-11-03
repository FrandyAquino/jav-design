// Spec 033 · D10/D11: modelo puro del selector de iconos y del inspector (familia guardada, contadores, copy).
import { ICON_SET_INFO, ICON_SETS, type IconCatalog, type IconSetId } from "../../../core/render/iconSets.ts";
import type { NodeProps } from "../../../core/model/types.ts";

export const ICON_SET_KEY = "jav.icons.set";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

const browserStorage = (): StorageLike | null => (typeof localStorage === "undefined" ? null : localStorage);

/** Familia recordada del selector; sin almacenamiento, con un valor raro o si lanza, Lucide. */
export function readIconSet(storage: StorageLike | null = browserStorage()): IconSetId {
  try {
    const raw = storage?.getItem(ICON_SET_KEY);
    return ICON_SETS.includes(raw as IconSetId) ? (raw as IconSetId) : "lucide";
  } catch {
    return "lucide";
  }
}

export function saveIconSet(set: IconSetId, storage: StorageLike | null = browserStorage()): void {
  try {
    storage?.setItem(ICON_SET_KEY, set);
  } catch {
    // Sin almacenamiento disponible: la elección vale para esta sesión.
  }
}

const STYLE_LABEL: Record<IconSetId, string> = { lucide: "", material: " Outlined", phosphor: " Regular" };

/** Tooltip de cada opción del segmentado: «Material Symbols Outlined 0.48.0 · Apache-2.0». */
export function iconSetTip(set: IconSetId): string {
  const info = ICON_SET_INFO[set];
  return `${info.name}${STYLE_LABEL[set]} ${info.version} · ${info.license}`;
}

export const ICON_SET_OPTIONS: { value: IconSetId; label: string; title: string }[] = ICON_SETS.map((set) => ({
  value: set,
  label: ICON_SET_INFO[set].short,
  title: iconSetTip(set),
}));

export const cellLabel = (name: string, set: IconSetId) => `Insertar icono ${name} de ${ICON_SET_INFO[set].name}`;
export const hintText = (name: string, set: IconSetId) => `${name} · ${ICON_SET_INFO[set].short}`;

export type IconCounts = Partial<Record<IconSetId, number | null>>;

/** Otras familias con coincidencias, en el orden de siempre (lucide, material, phosphor). */
export function otherMatches(counts: IconCounts, active: IconSetId): { set: IconSetId; count: number }[] {
  return ICON_SETS.filter((s) => s !== active && (counts[s] ?? 0) > 0).map((set) => ({ set, count: counts[set] as number }));
}

/** Total de coincidencias de todas las familias; null si alguna aún no se sabe. */
export function totalMatches(counts: IconCounts): number | null {
  let total = 0;
  for (const set of ICON_SETS) {
    const n = counts[set];
    if (n === null || n === undefined) return null;
    total += n;
  }
  return total;
}

export const noMatchesText = (active: IconSetId) => `Sin coincidencias en ${ICON_SET_INFO[active].short}.`;
export const otherMatchesText = (others: { set: IconSetId; count: number }[]) =>
  others.map((o) => `En ${ICON_SET_INFO[o.set].short}: ${o.count}`).join(" · ");
export const seeInText = (set: IconSetId) => `Ver en ${ICON_SET_INFO[set].short}`;

/** Marcador del campo de nombre del inspector: el ejemplo de la familia. */
export const iconPlaceholder = (set: IconSetId) => ICON_SET_INFO[set].example;

/** Pista del inspector cuando el nombre no está en la familia; null si existe o si el catálogo no se ha cargado. */
export function missingHint(name: string | undefined, set: IconSetId, catalog: IconCatalog | null): string | null {
  if (!catalog || !name?.trim() || catalog.canonical(name)) return null;
  const info = ICON_SET_INFO[set];
  return `No está en ${info.name}: se verá como «${info.fallback}».`;
}

/**
 * Parche de «Cambiar familia de icono»: `iconSet` (null para Lucide, que nunca se escribe) y, si el nombre actual
 * existe en la nueva familia (sin separadores ni mayúsculas), su canónico. Si no existe, el nombre se conserva.
 */
export function familyPatch(name: string | undefined, next: IconSetId, catalog: IconCatalog | null): Partial<Record<keyof NodeProps, unknown>> {
  const patch: Partial<Record<keyof NodeProps, unknown>> = { iconSet: next === "lucide" ? null : next };
  const canonical = name && catalog ? catalog.canonical(name) : null;
  if (canonical) patch.icon = canonical;
  return patch;
}
