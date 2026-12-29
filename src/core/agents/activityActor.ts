/**
 * Tipo de actor de una entrada de actividad (B2). Lo decide el servidor por el ORIGEN del commit (WS del editor,
 * RPC, el propio servidor), nunca por la firma visible: «Persona: Nova» o «Tú» son textos que no conceden ni quitan
 * nada. `unknown` = entrada sin clasificar (servidor antiguo o registrada antes de conocer el origen): no se
 * anuncia como agente ni como persona.
 */
export type ActorKind = "human" | "agent" | "system" | "unknown";

const KINDS: ReadonlySet<string> = new Set<ActorKind>(["human", "agent", "system", "unknown"]);

/** Lee el actor de una entrada recibida; cualquier valor ausente o ajeno a la lista cerrada es `unknown`. */
export function actorKindOf(entry: { actor?: unknown }): ActorKind {
  return typeof entry.actor === "string" && KINDS.has(entry.actor) ? (entry.actor as ActorKind) : "unknown";
}

/** ¿Hay que anunciar la entrada como cambio de un agente (destello, «editada por un agente»)? Solo con actor tipado. */
export function isAgentActivity(entry: { actor?: unknown }): boolean {
  return actorKindOf(entry) === "agent";
}
