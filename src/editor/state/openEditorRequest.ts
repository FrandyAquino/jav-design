import { isDocumentId } from "../../core/model/documentName.ts";

/**
 * ¿Debe una petición `jav:open-editor` llevar al editor? Una apertura nativa (`desktop/main.ts · openFiles`) dice
 * cuándo la pidió la persona (`requestedAt`, ms de época). Si después (o en el mismo milisegundo) ella volvió a Inicio, gana esa navegación más
 * reciente: el documento ya está importado y sigue en Proyectos, pero no se le cambia la vista. Sin `requestedAt`
 * (el formulario de Nuevo documento, en el mismo instante) siempre vale. Devuelve el id o `null`.
 */
export function acceptOpenEditor(detail: unknown, lastHomeAt: number): string | null {
  const { docId, requestedAt } = (detail ?? {}) as { docId?: unknown; requestedAt?: unknown };
  if (!isDocumentId(docId)) return null;
  if (typeof requestedAt === "number" && Number.isFinite(requestedAt) && requestedAt <= lastHomeAt) return null;
  return docId;
}
