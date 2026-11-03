import { labelOf, ownRecord, setOfVariant, usedValues, variantSetInfo } from "../../../core/model/componentVariants.ts";
import { effectivePropValues, propDefsOf, propOwnerOf, swapCandidates } from "../../../core/model/componentProps.ts";
import { locate } from "../../../core/model/tree.ts";
import { boundEditOps } from "../../../core/operations/instanceOps.ts";
import type { ComponentPropDef, JavDocument, JavNode, PropValue } from "../../../core/model/types.ts";
import { MISSING_COMPONENT, type ComponentChoice } from "./slotSectionModel.ts";

// Lógica pura de la sección de instancia del Inspector (spec 031 · D12.1): «Variante» (un control por eje) y
// «Propiedades» (un control por propiedad del componente o del conjunto). El componente solo pinta y conecta.

/** `Segmented` solo con pocos valores cortos (cabe a 320 px); si no, `SelectInput`. */
export const SEGMENTED_MAX_VALUES = 3;
export const SEGMENTED_MAX_CHARS = 8;
export const RESET_LABEL = "Restablecer propiedades";
export const NO_CHANGES = "Sin cambios";
export const NO_OTHER_COMPONENTS = "No hay otros componentes en el documento";

/** «Ninguna variante tiene «lg»». */
export const noVariantWith = (value: string) => `Ninguna variante tiene «${value}»`;

export interface AxisOption {
  value: string;
  label: string;
  /** Motivo por el que no se puede elegir (ninguna variante lo tiene), o null. */
  blocker: string | null;
}

/** Fila de un eje del conjunto: su valor actual es el de la variante de `ref`. */
export interface AxisRow {
  axisId: string;
  name: string;
  /** null si la variante actual no tiene un valor válido para el eje (documento sin reparar). */
  value: string | null;
  control: "segmented" | "select";
  options: AxisOption[];
}

interface PropRowBase {
  propId: string;
  name: string;
  /** El valor efectivo es el `default` de la propiedad (texto del control en `text-muted`). */
  isDefault: boolean;
}

export type PropRow =
  | (PropRowBase & { kind: "boolean"; value: boolean; default: boolean })
  | (PropRowBase & {
      kind: "text";
      /** Valor propio de la instancia; "" si usa el default (que va de `placeholder`). */
      value: string;
      placeholder: string;
      default: string;
    })
  | (PropRowBase & {
      kind: "swap";
      /** Id del componente que pinta. */
      value: string;
      default: string;
      /** Nombre del componente que pinta (o «Componente eliminado»). */
      current: string;
      missing: boolean;
      preferred: ComponentChoice[];
      others: ComponentChoice[];
      /** Motivo por el que no hay nada que elegir, o null. */
      blocker: string | null;
    });

export interface InstanceSectionModel {
  /** Id de la instancia (destino de `setInstance`). */
  instId: string;
  variant: { setId: string; setName: string; rows: AxisRow[] } | null;
  props: {
    rows: PropRow[];
    /** «Sin cambios» si la instancia no da ningún valor propio. */
    resetBlocker: string | null;
  } | null;
}

/** `Segmented` si el eje tiene ≤ 3 valores de ≤ 8 caracteres y ninguno bloqueado (`Segmented` no explica bloqueos). */
export function axisControl(options: readonly AxisOption[]): "segmented" | "select" {
  const short = options.length <= SEGMENTED_MAX_VALUES && options.every((o) => [...o.label].length <= SEGMENTED_MAX_CHARS);
  return short && options.every((o) => !o.blocker) ? "segmented" : "select";
}

function choiceOf(doc: JavDocument, node: JavNode): ComponentChoice {
  return { id: node.id, name: labelOf(node), page: locate(doc, node.id)?.page.name ?? "" };
}

/** Valores propios de la instancia que son de una propiedad que existe (los demás se ignoran y no salen). */
function ownValueKeys(inst: JavNode, defs: readonly ComponentPropDef[]): string[] {
  const values = ownRecord(inst.propValues);
  if (!values) return [];
  return Object.keys(values).filter((k) => defs.some((d) => d.id === k));
}

function propRow(doc: JavDocument, ownerId: string, def: ComponentPropDef, value: PropValue | undefined): PropRow {
  const base = { propId: def.id, name: typeof def.name === "string" && def.name ? def.name : def.id };
  if (def.type === "boolean") {
    const v = typeof value === "boolean" ? value : def.default;
    return { ...base, kind: "boolean", value: v, default: def.default, isDefault: v === def.default };
  }
  if (def.type === "text") {
    const v = typeof value === "string" ? value : def.default;
    const isDefault = v === def.default;
    return { ...base, kind: "text", value: isDefault ? "" : v, placeholder: def.default, default: def.default, isDefault };
  }
  const v = typeof value === "string" ? value : def.default;
  const node = locate(doc, v)?.node;
  const { preferred, others } = swapCandidates(doc, ownerId, def.id);
  const all = [...preferred, ...others];
  return {
    ...base,
    kind: "swap",
    value: v,
    default: def.default,
    current: node ? labelOf(node) : MISSING_COMPONENT,
    missing: !node,
    isDefault: v === def.default,
    preferred: preferred.map((c) => choiceOf(doc, c)),
    others: others.map((c) => choiceOf(doc, c)),
    blocker: all.some((c) => c.id !== v) ? null : NO_OTHER_COMPONENTS,
  };
}

/**
 * Modelo de la sección para `id`: solo una instancia de primer nivel (no un interno de otra instancia) cuyo
 * componente existe y es variante de un conjunto o tiene propiedades. null si no aplica.
 */
export function instanceSectionModel(doc: JavDocument, id: string): InstanceSectionModel | null {
  const inst = locate(doc, id)?.node;
  if (!inst || inst.type !== "instance" || typeof inst.ref !== "string") return null;
  const comp = locate(doc, inst.ref)?.node;
  if (!comp || !comp.reusable) return null;

  let variant: InstanceSectionModel["variant"] = null;
  const set = setOfVariant(doc, comp.id);
  const info = set ? variantSetInfo(doc, set.id) : null;
  if (info && info.def.axes.length > 0) {
    const current = info.variants.find((v) => v.id === comp.id)?.values ?? {};
    const rows = info.def.axes.map((axis): AxisRow => {
      const used = usedValues(info, axis.id);
      const value = Object.hasOwn(current, axis.id) ? current[axis.id]! : null;
      const options = axis.values.map((v) => ({ value: v, label: v, blocker: v === value || used.has(v) ? null : noVariantWith(v) }));
      return { axisId: axis.id, name: axis.name || axis.id, value, control: axisControl(options), options };
    });
    variant = { setId: info.id, setName: info.name, rows };
  }

  let props: InstanceSectionModel["props"] = null;
  const defs = propDefsOf(doc, comp.id);
  const owner = propOwnerOf(doc, comp.id);
  if (defs.length > 0 && owner) {
    const values = effectivePropValues(doc, inst);
    const rows = defs.map((def) => propRow(doc, owner.id, def, values.get(def.id)));
    props = { rows, resetBlocker: ownValueKeys(inst, defs).length > 0 ? null : NO_CHANGES };
  }

  if (!variant && !props) return null;
  return { instId: inst.id, variant, props };
}

/**
 * Valor que se envía a `setInstance` al cambiar una propiedad desde el Inspector: el `default` (o un texto
 * vacío) vuelve a `null`, para que la instancia no guarde valores que no cambian nada y «Restablecer» refleje
 * lo que de verdad difiere.
 */
export function propValueFor(row: PropRow, next: PropValue): PropValue | null {
  if (row.kind === "text") return typeof next === "string" && (next === "" || next === row.default) ? null : next;
  return next === row.default ? null : next;
}

/** Nota de la cabecera del Inspector para una capa interna de instancia (`inst/hijo`). */
export const OVERRIDE_NOTE = "Dentro de una instancia: los cambios se guardan como override.";

const quoteList = (names: readonly string[]) => {
  const q = names.map((n) => `«${n}»`);
  return q.length > 1 ? `${q.slice(0, -1).join(", ")} y ${q[q.length - 1]}` : q[0]!;
};

/**
 * Nota de la cabecera para `id` = capa interna de instancia, o null si no lo es. Si la capa tiene campos
 * vinculados que el editor guarda como propiedad (D14: `text`/`visible`, misma regla que `boundEditOps`), lo dice:
 * «Vinculada a «Etiqueta»: se guarda como propiedad de la instancia. El resto, como override.».
 */
export function insideInstanceNote(doc: JavDocument, id: string): string | null {
  if (!id.includes("/")) return null;
  const inst = locate(doc, id.split("/")[0]!)?.node;
  const defs = inst && typeof inst.ref === "string" ? propDefsOf(doc, inst.ref) : [];
  const names: string[] = [];
  for (const probe of [{ text: "" }, { visible: true }]) {
    const op = boundEditOps(doc, id, probe)?.[0];
    if (op?.op !== "setInstance" || !op.props) continue;
    for (const propId of Object.keys(op.props)) {
      const def = defs.find((d) => d.id === propId);
      const name = def && typeof def.name === "string" && def.name ? def.name : propId;
      if (!names.includes(name)) names.push(name);
    }
  }
  if (names.length === 0) return OVERRIDE_NOTE;
  return `Vinculada a ${quoteList(names)}: se guarda como propiedad de la instancia. El resto, como override.`;
}

export { resetPatch } from "../../state/instanceActions.ts";
