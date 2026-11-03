import { MAX_AXIS_VALUES, MAX_VARIANT_AXES, isVariantSet, labelOf, setOfVariant, variantSetInfo } from "../../../core/model/componentVariants.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import {
  EMPTY_SET_NOTE,
  MAX_AXES_PROBLEM,
  MAX_VALUES_PROBLEM,
  addVariantProblem,
  isStandaloneComponent,
  removeAxisProblem,
  removeValueProblem,
  variantValuesProblem,
} from "../../../core/operations/variantEdit.ts";

// Lógica pura de la sección «Variantes» / «Variante» del Inspector (spec 031 · D12.2).

export const STANDALONE_NOTE = "Agrupa este componente con sus variantes (Tamaño, Estado…).";
export const PROPS_IN_SET_NOTE = "Las propiedades se definen en el conjunto";

export interface ValueRow {
  value: string;
  /** Por qué no se puede quitar («2 variantes usan «lg»; cámbialas antes»), o null. */
  removeBlocker: string | null;
}

export interface AxisBlock {
  id: string;
  name: string;
  values: ValueRow[];
  removeBlocker: string | null;
  addValueBlocker: string | null;
}

export interface VariantAxisRow {
  axisId: string;
  name: string;
  value: string | null;
  options: { value: string; label: string }[];
  /** Motivo por valor («Ya existe «sm · hover»»); null si se puede. */
  blockers: Record<string, string | null>;
}

export type VariantsSectionModel =
  | { kind: "standalone"; title: "Variantes"; id: string; note: string; addBlocker: string | null }
  | {
      kind: "set";
      title: "Variantes";
      id: string;
      axes: AxisBlock[];
      /** «El conjunto no tiene variantes» si está vacío. */
      emptyNote: string | null;
      addAxisBlocker: string | null;
      addVariantBlocker: string | null;
    }
  | { kind: "variant"; title: "Variante"; id: string; setId: string; rows: VariantAxisRow[]; note: string; propsNote: string };

/** ¿Hay un componente o una instancia por encima? Ahí no cabe un conjunto (D3). */
function nestedInComponent(doc: JavDocument, id: string): boolean {
  for (let cur = locate(doc, id)?.parent ?? null; cur; cur = locate(doc, cur.id)?.parent ?? null) {
    if (cur.reusable || cur.type === "instance") return true;
  }
  return false;
}

/**
 * Qué muestra la sección para `id`, o null si no aplica: componente suelto (fuera de otros componentes) →
 * «Añadir variante»; conjunto → ejes, valores y acciones; variante → un selector por eje.
 */
export function variantsSectionModel(doc: JavDocument, id: string): VariantsSectionModel | null {
  if (id.includes("/")) return null;
  const node = locate(doc, id)?.node;
  if (!node) return null;

  if (isVariantSet(node)) {
    const info = variantSetInfo(doc, id);
    if (!info) return null;
    const comps = (node.children ?? []).filter((c) => c.reusable).length;
    const axes: AxisBlock[] = info.def.axes.map((axis) => ({
      id: axis.id,
      name: axis.name,
      values: axis.values.map((value) => ({ value, removeBlocker: removeValueProblem(info, axis.id, value) })),
      removeBlocker: removeAxisProblem(info, axis.id),
      addValueBlocker: axis.values.length >= MAX_AXIS_VALUES ? MAX_VALUES_PROBLEM : null,
    }));
    return {
      kind: "set",
      title: "Variantes",
      id,
      axes,
      emptyNote: comps === 0 ? EMPTY_SET_NOTE : null,
      addAxisBlocker: info.def.axes.length >= MAX_VARIANT_AXES ? MAX_AXES_PROBLEM : null,
      addVariantBlocker: addVariantProblem(doc, id),
    };
  }

  if (!node.reusable) return null;
  const set = setOfVariant(doc, id);
  if (!set) {
    if (!isStandaloneComponent(doc, node) || nestedInComponent(doc, id)) return null;
    return { kind: "standalone", title: "Variantes", id, note: STANDALONE_NOTE, addBlocker: addVariantProblem(doc, id) };
  }

  const info = variantSetInfo(doc, set.id);
  if (!info) return null;
  const raw = node.variant && typeof node.variant === "object" ? node.variant : {};
  const current: Record<string, string> = {};
  for (const a of info.def.axes) {
    const v = Object.hasOwn(raw, a.id) ? raw[a.id] : undefined;
    if (typeof v === "string") current[a.id] = v;
  }
  const rows: VariantAxisRow[] = info.def.axes.map((axis) => {
    const blockers: Record<string, string | null> = {};
    for (const value of axis.values) blockers[value] = variantValuesProblem(info, id, { ...current, [axis.id]: value });
    return {
      axisId: axis.id,
      name: axis.name,
      value: Object.hasOwn(current, axis.id) && axis.values.includes(current[axis.id]) ? current[axis.id] : null,
      options: axis.values.map((v) => ({ value: v, label: v })),
      blockers,
    };
  });
  return { kind: "variant", title: "Variante", id, setId: set.id, rows, note: `Variante de «${labelOf(set)}»`, propsNote: PROPS_IN_SET_NOTE };
}
