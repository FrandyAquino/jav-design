/** Identidad del MCP del turno, adjuntada por HTTP fuera de los argumentos de herramienta. */
export const DELIVERY_CALL = Symbol("deliveryCall");
/** El RPC consulta la respuesta previa después de sus comprobaciones normales. */
export const DELIVERY_REPLAY = Symbol("deliveryReplay");
export const DELIVERY_TURN_HEADER = "x-jav-delivery-turn";
export const DELIVERY_TURN_ENV = "JAV_DELIVERY_TURN";

export type DeliveryMethod = "screenshot" | "auditDesign";
export const isDeliveryMethod = (method: string): method is DeliveryMethod => method === "screenshot" || method === "auditDesign";

export type DeliveryCall = { token?: string; signal: AbortSignal };
export type DeliveryReplay = () => unknown;
