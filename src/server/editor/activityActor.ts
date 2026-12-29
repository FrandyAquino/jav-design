import { AsyncLocalStorage } from "node:async_hooks";
import type { ActorKind } from "../../core/agents/activityActor.ts";
import { EDITOR_SIGNATURE, SYSTEM_SIGNATURE } from "../../core/agents/signature.ts";

/**
 * Origen del commit en curso. El manejador del WS del editor ejecuta cada mensaje dentro de este contexto; el
 * contexto sigue a la promesa hasta el `emit("activity")` síncrono de DocStore. Solo cuenta como persona una firma
 * que el propio servidor asigna a ese socket («Tú» o «Persona: <nombre de la conexión>»): el trabajo de agentes que
 * un mensaje lance hereda el contexto, pero firma con su propio nombre y sigue siendo de un agente.
 */
const origin = new AsyncLocalStorage<{ isHumanSignature(agent: string): boolean }>();

/**
 * Ejecuta `work` como mensaje del WS del editor. `peerName` devuelve el nombre con el que la conexión se unió a la
 * presencia de personas (si lo hizo); se lee en el momento del commit.
 */
export function asEditor<T>(peerName: () => string | undefined, work: () => T): T {
  return origin.run({
    isHumanSignature: (agent) => {
      if (agent === EDITOR_SIGNATURE) return true;
      const name = peerName();
      return name !== undefined && agent === `Persona: ${name}`;
    },
  }, work);
}

/**
 * Actor del commit que se está registrando ahora mismo. Fuera del editor, «Tú» es una firma que cualquier cliente
 * del RPC puede escribir: ni persona ni agente comprobados, `unknown`.
 */
export function currentActorKind(agent: string): ActorKind {
  if (origin.getStore()?.isHumanSignature(agent)) return "human";
  if (agent === SYSTEM_SIGNATURE) return "system";
  return agent === EDITOR_SIGNATURE ? "unknown" : "agent";
}

type Entry = { id: number; agent: string };

/**
 * Recuerda el actor de cada entrada del registro de DocStore (que guarda solo la firma) para el historial y la
 * reconexión. Escucha antes que nadie para clasificar dentro del contexto del commit. Lo que no vio (entradas
 * previas a su creación) sale como `unknown`.
 */
export function createActivityActors(store: { on(event: "activity", listener: (entry: Entry) => void): unknown }) {
  const kinds = new Map<number, ActorKind>();
  store.on("activity", (entry) => {
    kinds.set(entry.id, currentActorKind(entry.agent));
    // DocStore guarda 60; con margen, para no crecer sin tope.
    if (kinds.size > 240) for (const id of [...kinds.keys()].slice(0, kinds.size - 120)) kinds.delete(id);
  });
  return {
    attach<T extends Entry>(entry: T): T & { actor: ActorKind } {
      return { ...entry, actor: kinds.get(entry.id) ?? "unknown" };
    },
  };
}
