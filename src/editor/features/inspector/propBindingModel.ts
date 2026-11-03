import { MAX_COMPONENT_PROPS, bindingOwnerOf } from "../../../core/model/componentProps.ts";
import { labelOf } from "../../../core/model/componentVariants.ts";
import { locate } from "../../../core/model/tree.ts";
import type { ComponentPropType, JavDocument, PropBinding } from "../../../core/model/types.ts";
import { MAX_PROPS_PROBLEM, SWAP_OWN_CHANGES, hasOwnChanges } from "../../../core/operations/variantEdit.ts";

// Lógica pura de la sección «Propiedad del componente» de una capa de un componente (spec 031 · D12.4).

/** Valores especiales del selector: nunca chocan con un id de propiedad, que empieza por minúscula. */
export const NONE = "__none";
export const NEW = "__new";

export interface BindRow {
  field: keyof PropBinding;
  label: "Mostrar" | "Texto" | "Componente";
  /** Propiedad vinculada (o NONE). */
  value: string;
  options: { value: string; label: string }[];
  /** Fila entera no disponible (anidada con cambios propios), o null. */
  disabled: string | null;
  /** Motivo de «Nueva propiedad…» (tope de 24), o null. */
  newBlocker: string | null;
}

export interface PropBindingModel {
  title: "Propiedad del componente";
  layerId: string;
  ownerId: string;
  ownerName: string;
  rows: BindRow[];
}

const FIELD_TYPE: Record<keyof PropBinding, ComponentPropType> = { visible: "boolean", text: "text", ref: "swap" };
const FIELD_LABEL: Record<keyof PropBinding, BindRow["label"]> = { visible: "Mostrar", text: "Texto", ref: "Componente" };

/**
 * Filas para la capa `id` dentro de un componente o variante (no su raíz ni dentro de una instancia): «Mostrar»
 * siempre, «Texto» en textos y «Componente» en instancias anidadas. null si no aplica.
 */
export function propBindingModel(doc: JavDocument, id: string): PropBindingModel | null {
  if (id.includes("/")) return null;
  const layer = locate(doc, id)?.node;
  if (!layer || layer.reusable) return null;
  const owner = bindingOwnerOf(doc, id);
  if (!owner) return null;
  const defs = Array.isArray(owner.componentProps) ? owner.componentProps : [];
  const bind = layer.bind && typeof layer.bind === "object" ? layer.bind : {};
  const newBlocker = defs.length >= MAX_COMPONENT_PROPS ? MAX_PROPS_PROBLEM : null;
  const fields: (keyof PropBinding)[] = ["visible"];
  if (layer.type === "text") fields.push("text");
  if (layer.type === "instance") fields.push("ref");
  const rows = fields.map((field): BindRow => {
    const own = Object.hasOwn(bind, field) ? bind[field] : undefined;
    const ofType = defs.filter((d) => d.type === FIELD_TYPE[field]);
    const options = [{ value: NONE, label: "Ninguna" }, ...ofType.map((d) => ({ value: d.id, label: d.name })), { value: NEW, label: "Nueva propiedad…" }];
    // Un vínculo a algo que ya no existe se ve como «Ninguna»: al pintar se ignora.
    const value = typeof own === "string" && ofType.some((d) => d.id === own) ? own : NONE;
    const disabled = field === "ref" && value === NONE && hasOwnChanges(layer) ? SWAP_OWN_CHANGES : null;
    return { field, label: FIELD_LABEL[field], value, options, disabled, newBlocker };
  });
  return { title: "Propiedad del componente", layerId: id, ownerId: owner.id, ownerName: labelOf(owner), rows };
}
