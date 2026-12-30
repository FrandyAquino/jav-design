import { AsyncLocalStorage } from "node:async_hooks";
import type { ActorKind } from "../../core/agents/activityActor.ts";
import { EDITOR_SIGNATURE, SYSTEM_SIGNATURE } from "../../core/agents/signature.ts";

/**
 * Actor del trabajo en curso, fijado al empezar cada operación y heredado por sus promesas hasta el
 * `emit("activity")`/`"committed"` síncrono de DocStore. Es un valor inmutable: renombrar o desconectar la conexión
 * mientras el commit espera no lo cambia, y nunca se deduce comparando nombres.
 *  - El WS del editor ejecuta cada mensaje como `human`.
 *  - Los límites donde arranca trabajo de agentes dentro del proceso (proceso del CLI, lote de un trabajador de
 *    equipo) lo vuelven a fijar como `agent`, así no heredan el contexto de la persona que los lanzó.
 */
const origin = new AsyncLocalStorage<ActorKind>();

/** Ejecuta `work` (y lo que encadene) con el actor `kind`. */
export function withActor<T>(kind: "human" | "agent", work: () => T): T {
  return origin.run(kind, work);
}

/**
 * Actor del commit que se está registrando ahora mismo. Lo firmado por Jav es `system` en cualquier contexto. Sin
 * contexto (RPC por HTTP: MCP, scripts, paneles del editor que usan HTTP) no hay origen comprobado: «Tú» es una
 * firma que cualquier cliente puede escribir y queda `unknown`; el resto es de un agente.
 */
export function currentActorKind(agent: string): ActorKind {
  if (agent === SYSTEM_SIGNATURE) return "system";
  const fixed = origin.getStore();
  if (fixed) return fixed;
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
