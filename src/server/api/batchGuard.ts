/** Guarda interna, imposible de enviar por JSON; se ejecuta bajo el candado del lote. */
export const BATCH_GUARD = Symbol("batchGuard");

/** Validación interna del resultado, todavía dentro del candado y antes de confirmar. */
export const BATCH_RESULT_GUARD = Symbol("batchResultGuard");
