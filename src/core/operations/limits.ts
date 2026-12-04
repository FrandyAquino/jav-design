/**
 * Límites de un lote de ops. Viven aparte de `ops.ts` para que el editor los use sin arrastrar `applyOps`
 * (y con él el recorte de formas de las booleanas) a su bundle.
 */
export const MAX_OPS_PER_BATCH = 40;
/** Nodos máximos que puede crear un lote (insert, replace, duplicate y repeat, descendientes incluidos). */
export const MAX_CREATED_PER_BATCH = 2000;
/**
 * Spec 066 · D7: tope del carril interno de importación (captura en vivo e «Importar web…» de la persona). Solo lo
 * pide el servidor por `ApplyOptions.maxCreated`; ningún parámetro externo (RPC, WS, MCP) llega a él.
 */
export const MAX_CREATED_IMPORT_LANE = 10_000;
/** Copias máximas por op `repeat`. */
export const MAX_REPEAT = 20;
