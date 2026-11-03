import { ownRecord } from "../../core/model/componentVariants.ts";
import { locate } from "../../core/model/tree.ts";
import type { JavNode, PropValue } from "../../core/model/types.ts";
import { sendOps } from "../services/net.ts";
import { useEditor } from "./store.ts";

// Acciones de la sección de instancia del Inspector (spec 031 · D12.1). Cada una es un lote `setInstance` con su
// nombre de D15: un ⌘Z lo deshace. La traducción de overrides y slots al cambiar de variante la hace el servidor.

/** Nombres de lote (D15). */
export const INSTANCE_BATCH = {
  variant: "Cambiar variante",
  prop: "Cambiar propiedad",
  reset: "Restablecer propiedades",
} as const;

/** Registro de una sola clave como propiedad propia (un id nunca se trata como `__proto__` heredado). */
function one<T>(key: string, value: T): Record<string, T> {
  const out: Record<string, T> = {};
  Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
  return out;
}

/** Elige `value` en el eje `axisId` (el servidor escoge la variante con `pickVariant`, D5). */
export function setInstanceVariant(id: string, axisId: string, value: string): void {
  sendOps([{ op: "setInstance", id, variant: one(axisId, value) }], INSTANCE_BATCH.variant);
}

/** Da a la propiedad `propId` el valor `value`; `null` vuelve al `default`. */
export function setInstanceProp(id: string, propId: string, value: PropValue | null): void {
  sendOps([{ op: "setInstance", id, props: one(propId, value) }], INSTANCE_BATCH.prop);
}

/** Parche de `setInstance` que restablece todas las propiedades (también claves que ya no existen); null si no hay nada. */
export function resetPatch(inst: JavNode): Record<string, null> | null {
  const values = ownRecord(inst.propValues);
  const keys = values ? Object.keys(values) : [];
  if (keys.length === 0) return null;
  const out: Record<string, null> = {};
  for (const k of keys) Object.defineProperty(out, k, { value: null, enumerable: true, writable: true, configurable: true });
  return out;
}

/** «Restablecer propiedades»: quita todos los valores propios de la instancia. Sin valores, nada. */
export function resetInstanceProps(id: string): void {
  const doc = useEditor.getState().doc;
  const inst = doc ? locate(doc, id)?.node : undefined;
  const props = inst ? resetPatch(inst) : null;
  if (props) sendOps([{ op: "setInstance", id, props }], INSTANCE_BATCH.reset);
}
