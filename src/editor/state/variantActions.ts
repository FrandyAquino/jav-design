import type { ComponentPropType, JavDocument, PropBinding, PropValue } from "../../core/model/types.ts";
import {
  addAxisOps,
  addPropOps,
  addValueOps,
  addVariantOps,
  bindOps,
  combineAsVariantsOps,
  createPropFromLayerOps,
  editPropOps,
  removeAxisOps,
  removePropOps,
  removeValueOps,
  renameAxisOps,
  renameValueOps,
  setVariantValuesOps,
  type EditPlan,
} from "../../core/operations/variantEdit.ts";
import { sendOps, showError } from "../services/net.ts";
import { useEditor } from "./store.ts";

// Acciones de conjuntos de variantes y propiedades del componente (spec 031 · D12.2–4, D13). Cada una es un
// lote con su nombre de D15 (un ⌘Z lo deshace); los lotes salen de core/operations/variantEdit.ts.

/** Nombres de lote (D15). */
export const BATCH = {
  combine: "Combinar como variantes",
  addVariant: "Añadir variante",
  axis: "Propiedad de variante",
  values: "Valores de variante",
  createProp: "Crear propiedad",
  editProp: "Editar propiedad",
  removeProp: "Quitar propiedad",
  bind: "Vincular propiedad",
} as const;

/**
 * Envía el lote de `make(doc)` con `intent`; con motivo, lo muestra; lote vacío, nada. Selecciona `select`.
 * Devuelve si envió algo (un campo con borrador vuelve al valor guardado si no).
 */
function run(intent: string, make: (doc: JavDocument) => EditPlan): boolean {
  const doc = useEditor.getState().doc;
  if (!doc) return false;
  let plan: EditPlan;
  try {
    plan = make(doc);
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
    return false;
  }
  if ("problem" in plan) {
    showError(plan.problem);
    return false;
  }
  if (plan.ops.length === 0) return false;
  sendOps(plan.ops, intent);
  if (plan.select) useEditor.getState().setSelection([plan.select]);
  return true;
}

/** Selección editable (sin hijos de instancia). */
const editable = () => useEditor.getState().selection.filter((id) => !id.includes("/"));
const only = (): string | null => {
  const sel = editable();
  return sel.length === 1 ? sel[0]! : null;
};

export function combineAsVariants(ids: string[] = editable()): void {
  run(BATCH.combine, (doc) => combineAsVariantsOps(doc, ids));
}

export function addVariant(id: string | null = only()): void {
  if (id) run(BATCH.addVariant, (doc) => addVariantOps(doc, id));
}

export function addAxis(setId: string): void {
  run(BATCH.axis, (doc) => addAxisOps(doc, setId));
}

export function renameAxis(setId: string, axisId: string, name: string): boolean {
  return run(BATCH.axis, (doc) => renameAxisOps(doc, setId, axisId, name));
}

export function removeAxis(setId: string, axisId: string): void {
  run(BATCH.axis, (doc) => removeAxisOps(doc, setId, axisId));
}

export function addValue(setId: string, axisId: string): void {
  run(BATCH.values, (doc) => addValueOps(doc, setId, axisId));
}

export function renameValue(setId: string, axisId: string, from: string, to: string): boolean {
  return run(BATCH.values, (doc) => renameValueOps(doc, setId, axisId, from, to));
}

export function removeValue(setId: string, axisId: string, value: string): void {
  run(BATCH.values, (doc) => removeValueOps(doc, setId, axisId, value));
}

export function setVariantValues(compId: string, values: Record<string, string>): void {
  run(BATCH.axis, (doc) => setVariantValuesOps(doc, compId, values));
}

export function addProp(ownerId: string, type: ComponentPropType): void {
  run(BATCH.createProp, (doc) => addPropOps(doc, ownerId, type));
}

export function createPropFromLayer(field: keyof PropBinding, layerId: string | null = only()): void {
  if (layerId) run(BATCH.createProp, (doc) => createPropFromLayerOps(doc, layerId, field));
}

export function editProp(ownerId: string, propId: string, patch: { name?: string; default?: PropValue; preferred?: string[] }): void {
  run(BATCH.editProp, (doc) => editPropOps(doc, ownerId, propId, patch));
}

export function removeProp(ownerId: string, propId: string): void {
  run(BATCH.removeProp, (doc) => removePropOps(doc, ownerId, propId));
}

export function bindProp(layerId: string, field: keyof PropBinding, propId: string | null): void {
  run(BATCH.bind, (doc) => bindOps(doc, layerId, field, propId));
}
