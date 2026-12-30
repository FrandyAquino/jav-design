/**
 * Límites de un lote de ops. Viven aparte de `ops.ts` para que el editor los use sin arrastrar `applyOps`
 * (y con él el recorte de formas de las booleanas) a su bundle.
 */
export const MAX_OPS_PER_BATCH = 40;
/**
 * Ops de un lote de la persona: cambiar 200 capas elegidas es un solo paso y un solo ⌘Z. Solo lo concede el servidor a
 * lo que llega por el WebSocket del editor (`EDITOR_ORIGIN`); los agentes y el RPC siguen con `MAX_OPS_PER_BATCH`.
 */
export const MAX_OPS_EDITOR = 1000;
/** Nodos máximos que puede crear un lote (insert, replace, duplicate y repeat, descendientes incluidos). */
export const MAX_CREATED_PER_BATCH = 2000;
/**
 * Tope interno de importación (pegado de Pen y carril optativo de captura web). Solo lo
 * pide el servidor por `ApplyOptions.maxCreated`; ningún parámetro externo (RPC, WS, MCP) llega a él.
 */
export const MAX_CREATED_IMPORT_LANE = 10_000;
/** Copias máximas por op `repeat`. */
export const MAX_REPEAT = 20;
