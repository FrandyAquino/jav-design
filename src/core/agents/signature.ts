/**
 * Firma de quien llama al RPC. La pone el MCP desde su entorno (`JAV_AGENT_NAME`), el editor («Tú») o el lanzador;
 * nunca la decide un argumento de herramienta. Las guardas del servidor (zona, solo lectura, chat) se preguntan
 * por esta firma, así que todas la leen igual.
 */

/** Firma de un agente externo que no se identifica (MCP sin `JAV_AGENT_NAME`). Es un nombre reservado. */
export const EXTERNAL_SIGNATURE = "Jav Agent";

/** Firma de unos parámetros: `agent` si es texto no vacío; si no, la de un agente externo. */
export function signatureOf(params: object): string {
  const agent = (params as { agent?: unknown }).agent;
  return typeof agent === "string" && agent ? agent : EXTERNAL_SIGNATURE;
}

/**
 * Formas de una firma que acaban siendo la misma para el lanzador: tal cual, en NFC y sin caracteres de control
 * o formato (quitados o como espacio, que es como `cleanSignature` del lanzador la guarda en `group.by` y firma
 * los lotes). Así «Lía\u0000 · Diseñador», «Lía» o «No​va» no esquivan `isChatAgent`.
 */
export function signatureForms(agent: string): string[] {
  const nfc = agent.normalize("NFC");
  const removed = nfc.replace(/[\p{Cc}\p{Cf}]+/gu, "");
  const spaced = nfc.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim();
  return [...new Set([agent, nfc, removed, spaced])];
}
