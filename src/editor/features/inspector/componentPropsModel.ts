import { MAX_SWAP_PREFERRED, boundLayers, swapCandidates } from "../../../core/model/componentProps.ts";
import { isVariantSet, labelOf, setOfVariant } from "../../../core/model/componentVariants.ts";
import { locate } from "../../../core/model/tree.ts";
import type { ComponentPropDef, ComponentPropType, JavDocument, JavNode } from "../../../core/model/types.ts";
import { MAX_PREFERRED_PROBLEM, addPropBlockers } from "../../../core/operations/variantEdit.ts";
import { MISSING_COMPONENT, NO_MORE_COMPONENTS } from "./slotSectionModel.ts";

// Lógica pura de la sección «Propiedades» de un componente suelto o de un conjunto (spec 031 · D12.3).

export const NO_PROPS_NOTE = "Sin propiedades: añade una o créala desde una capa.";

/** Entradas del menú «Añadir propiedad», en orden. */
export const ADD_PROP_ITEMS: readonly { type: ComponentPropType; label: string }[] = [
  { type: "boolean", label: "Booleana (mostrar u ocultar)" },
  { type: "text", label: "Texto" },
  { type: "swap", label: "Intercambio de instancia" },
];

export interface SwapChoice {
  id: string;
  name: string;
}

export interface PreferredRow extends SwapChoice {
  /** El componente ya no existe. */
  missing: boolean;
}

export interface SwapInfo {
  /** Componente que pinta por defecto. */
  current: PreferredRow;
  /** Candidatos para el default: preferidos y el resto (sin el dueño ni ciclos). */
  preferred: SwapChoice[];
  others: SwapChoice[];
  /** Preferidos guardados, en orden. */
  preferredRows: PreferredRow[];
  /** Componentes que aún se pueden añadir a preferidos. */
  addChoices: SwapChoice[];
  addBlocker: string | null;
}

export interface PropRow {
  id: string;
  type: ComponentPropType;
  name: string;
  def: ComponentPropDef;
  /** «2 capas vinculadas» / «1 capa vinculada» / «Sin capas vinculadas». */
  bound: string;
  swap: SwapInfo | null;
}

export interface ComponentPropsModel {
  title: "Propiedades";
  ownerId: string;
  rows: PropRow[];
  /** Nota del estado vacío, o null si hay propiedades. */
  emptyNote: string | null;
  /** Motivo por tipo en el menú «Añadir propiedad». */
  addBlockers: Record<ComponentPropType, string | null>;
  /** Motivo común (tope de 24) del botón «Añadir propiedad», o null. */
  addBlocker: string | null;
}

/** «2 capas vinculadas» / «1 capa vinculada» / «Sin capas vinculadas». */
export function boundLabel(n: number): string {
  return n === 0 ? "Sin capas vinculadas" : n === 1 ? "1 capa vinculada" : `${n} capas vinculadas`;
}

const choice = (n: JavNode): SwapChoice => ({ id: n.id, name: labelOf(n) });

function preferredRow(doc: JavDocument, id: string): PreferredRow {
  const n = locate(doc, id)?.node;
  return n?.reusable ? { id, name: labelOf(n), missing: false } : { id, name: MISSING_COMPONENT, missing: true };
}

function swapInfo(doc: JavDocument, owner: JavNode, def: Extract<ComponentPropDef, { type: "swap" }>): SwapInfo {
  const { preferred, others } = swapCandidates(doc, owner.id, def.id);
  const saved = Array.isArray(def.preferred) ? def.preferred : [];
  const addChoices = [...preferred, ...others].filter((c) => !saved.includes(c.id)).map(choice);
  return {
    current: preferredRow(doc, def.default),
    preferred: preferred.map(choice),
    others: others.map(choice),
    preferredRows: saved.map((id) => preferredRow(doc, id)),
    addChoices,
    addBlocker: saved.length >= MAX_SWAP_PREFERRED ? MAX_PREFERRED_PROBLEM : addChoices.length === 0 ? NO_MORE_COMPONENTS : null,
  };
}

/** Sección para `id` (componente suelto o conjunto); null en una variante (sus propiedades son del conjunto) y en lo demás. */
export function componentPropsModel(doc: JavDocument, id: string): ComponentPropsModel | null {
  if (id.includes("/")) return null;
  const owner = locate(doc, id)?.node;
  if (!owner) return null;
  if (!isVariantSet(owner) && !(owner.reusable && !setOfVariant(doc, id))) return null;
  const defs = Array.isArray(owner.componentProps) ? owner.componentProps : [];
  const rows: PropRow[] = defs.map((def) => ({
    id: def.id,
    type: def.type,
    name: def.name,
    def,
    bound: boundLabel(boundLayers(doc, owner.id, def.id).length),
    swap: def.type === "swap" ? swapInfo(doc, owner, def) : null,
  }));
  const addBlockers = addPropBlockers(doc, id);
  const common = addBlockers.boolean;
  return { title: "Propiedades", ownerId: owner.id, rows, emptyNote: rows.length ? null : NO_PROPS_NOTE, addBlockers, addBlocker: common };
}

/** Preferidos tras quitar `compId`. */
export function withoutPreferred(current: readonly string[], compId: string): string[] {
  return current.filter((id) => id !== compId);
}

/** Preferidos tras añadir `compId` (sin repetir; respeta el tope de 8). */
export function withPreferred(current: readonly string[], compId: string): string[] {
  if (current.includes(compId) || current.length >= MAX_SWAP_PREFERRED) return [...current];
  return [...current, compId];
}
