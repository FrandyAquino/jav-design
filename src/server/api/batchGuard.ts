/** Guarda interna, imposible de enviar por JSON; se ejecuta bajo el candado del lote. */
export const BATCH_GUARD = Symbol("batchGuard");
