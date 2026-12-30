import { WEB_FRAME_AGENT_MESSAGE, webFrameWrites } from "../../core/model/webFrame.ts";
import type { JavDocument } from "../../core/model/types.ts";

/**
 * Marca de un lote que llega del WebSocket del editor (la persona). Es un símbolo: un cliente de `POST /api/rpc` o
 * del MCP manda JSON y nunca puede ponerla, aunque firme con un nombre que parezca de persona. La usan las guardas
 * que solo la persona puede pasar (dirección de un frame web, C12).
 */
export const EDITOR_ORIGIN = Symbol("editor");

/** ¿Lleva `p` la marca del WebSocket del editor? */
export const fromEditor = (p: object): boolean => (p as Record<symbol, unknown>)[EDITOR_ORIGIN] === true;

/** La marca, para reenviarla tal cual a otro RPC (`{ ...editorOriginOf(p) }`): vacío si no viene del editor. */
export const editorOriginOf = (p: object): { [EDITOR_ORIGIN]?: true } => (fromEditor(p) ? { [EDITOR_ORIGIN]: true } : {});

/** Rechaza cualquier escritura de `web` (alta o cambio) entre `before` y `after` si `p` no viene del editor. */
export function assertWebFrameOrigin(p: object, before: Pick<JavDocument, "pages">, after: Pick<JavDocument, "pages">): void {
  if (!fromEditor(p) && webFrameWrites(before, after).length) throw new Error(WEB_FRAME_AGENT_MESSAGE);
}

/** Revisión de un paso de deshacer/rehacer: fuera del editor no repone ni cambia una dirección de frame web. */
export function webHistoryGuard(p: object): ((current: JavDocument, target: JavDocument) => void) | undefined {
  return fromEditor(p) ? undefined : (current, target) => assertWebFrameOrigin(p, current, target);
}
