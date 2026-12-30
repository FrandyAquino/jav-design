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

/** ¿Alguna forma de la firma cumple `pred`? Las guardas preguntan así para que una variante Unicode no esquive nada. */
export function anyForm(agent: string, pred: (form: string) => boolean): boolean {
  return signatureForms(agent).some((form) => pred(form));
}

/** Primera respuesta no nula de `f` para alguna forma de la firma (zona, documento de grupo, hilo…). */
export function firstForm<T>(agent: string, f: (form: string) => T | null | undefined): T | null {
  for (const form of signatureForms(agent)) {
    const value = f(form);
    if (value !== null && value !== undefined) return value;
  }
  return null;
}

/**
 * ¿Llama un agente del chat de Jav? `chat: true` (lo pone su MCP desde el entorno, nunca un argumento) o una firma
 * de un hilo del chat en cualquiera de sus formas. Sin `isChatAgent`, solo cuenta `chat: true`.
 */
export function isChatCaller(params: object, isChatAgent?: (agent: string) => boolean): boolean {
  if ((params as { chat?: unknown }).chat === true) return true;
  return !!isChatAgent && anyForm(signatureOf(params), isChatAgent);
}

/** Firma de lo que hace la persona desde el editor (también deshacer un encargo). Es un nombre reservado. */
export const EDITOR_SIGNATURE = "Tú";

const PERSON_PREFIX = "Persona: ";
/** Firma de una persona con presencia en el documento: su nombre sale en la actividad. */
export const personSignature = (name: string): string => `${PERSON_PREFIX}${name}`;
/** ¿Es de una persona y no de un agente? Solo presentación (cursores, destellos, filtros): nunca concede permisos. */
export const isPersonSignature = (agent: string | undefined): boolean => agent === EDITOR_SIGNATURE || !!agent?.startsWith(PERSON_PREFIX);
/** Nombre visible de esa persona. */
export const personName = (agent: string): string => (agent.startsWith(PERSON_PREFIX) ? agent.slice(PERSON_PREFIX.length) : "Persona");

/** Firma de lo que hace Jav por su cuenta (versiones automáticas, reparaciones, la sesión de un IDE). */
export const SYSTEM_SIGNATURE = "Jav Design";
