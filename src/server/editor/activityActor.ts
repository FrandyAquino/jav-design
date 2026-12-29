import { AsyncLocalStorage } from "node:async_hooks";
import type { ActorKind } from "../../core/agents/activityActor.ts";
import { SYSTEM_SIGNATURE } from "../../core/agents/signature.ts";

/**
 * Origen del commit en curso (B2). El manejador del WS del editor envuelve solo los mensajes que confirman ediciones
 * de la persona; el contexto sigue a la promesa hasta el `emit("activity")` síncrono de DocStore. Lo que no pasa por
 * ahí (RPC de MCP, lanzador, equipos) es de un agente; las entradas firmadas por Jav sin contexto humano, del sistema.
 * No se envuelve nada que lance agentes: su trabajo heredaría el contexto humano.
 */
const origin = new AsyncLocalStorage<"human">();

/** Ejecuta `work` como edición confirmada por una persona desde el editor. */
export function asHuman<T>(work: () => T): T {
  return origin.run("human", work);
}

/** Actor del commit que se está registrando ahora mismo. */
export function currentActorKind(agent: string): ActorKind {
  if (origin.getStore() === "human") return "human";
  return agent === SYSTEM_SIGNATURE ? "system" : "agent";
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
