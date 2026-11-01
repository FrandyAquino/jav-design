import { agentLabel, MAX_QUEUE, type ChatThread, type CheckpointInfo, type QueuedMessage } from "../../core/agents/chat.ts";
import { MAX_RUNNING_GROUP_AGENTS } from "../../core/agents/group.ts";
import { builtinSkill, isSkillName, SKILL_ERRORS } from "../../core/agents/skills.ts";

// Cola de mensajes, interrupción, skills y ganchos del punto de control del chat (spec 020 · D4, D5, D7).
// Lo que no necesita el estado del runner vive aquí para que runner.ts no siga creciendo; la máquina de
// estados (cuándo se desencola, se pausa o se interrumpe) sigue en el runner, que es dueño de los procesos.

/** Id de un mensaje en cola: "q" + base36. */
export const QUEUE_ID = /^q[0-9a-z]{1,24}$/;

export type QueueAction = "remove" | "now" | "resume";
export const QUEUE_ACTIONS: readonly QueueAction[] = ["remove", "now", "resume"];

export type Delivery = "queue" | "interrupt";

// Textos de la interrupción (`INTERRUPT_STATUS`, `INTERRUPT_PREFIX`) y `criticAttachments`: prompts.ts.
export const STOPPING_ERROR = "El agente se está deteniendo; espera un momento";
export const QUEUE_FULL_ERROR = `Ya hay ${MAX_QUEUE} mensajes en cola; espera o quita alguno`;
export const QUEUE_CAP_STATUS = `Cola en pausa: ya hay ${MAX_RUNNING_GROUP_AGENTS} agentes trabajando`;

/** Lo que el runner necesita de las skills (`server/agents/skills.ts · SkillStore`), como interfaz estructural. */
export interface SkillReader {
  read(name: string): Promise<{ body: string } | null>;
}

/**
 * Lo que el runner necesita del punto de control (`server/agents/checkpoints.ts · CheckpointRecorder`).
 * `open` al empezar cada encargo (mensaje de la persona, desencolado, interrupción o plan aprobado) con las firmas
 * de diseño del hilo; `close` al volver a `idle`/`error`; `forget` al borrar el hilo.
 */
export interface CheckpointHooks {
  open(threadId: string, itemId: number, signatures: string[]): void;
  close(threadId: string): void;
  infos(threadId: string): CheckpointInfo[];
  forget(threadId: string): void;
}

/** Nombre de una línea y corto para mensajes de error (el nombre llega del cliente: es dato). */
function shownName(name: unknown): string {
  const flat = String(name ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, "").trim();
  return flat.length > 40 ? `${flat.slice(0, 39)}…` : flat;
}

/**
 * Cuerpo de una skill en el momento de usarla: primero las de Jav, luego las del usuario (`SkillStore`).
 * Un nombre fuera de `SKILL_NAME` (`../x`, `__proto__`…) ni siquiera se busca: «ya no existe», sin tocar disco.
 */
export async function readSkill(skills: SkillReader | undefined, name: unknown): Promise<string> {
  if (!isSkillName(name)) throw new Error(SKILL_ERRORS.gone(shownName(name)));
  const builtin = builtinSkill(name);
  if (builtin) return builtin.body;
  const found = skills ? await skills.read(name) : null;
  if (!found || typeof found.body !== "string") throw new Error(SKILL_ERRORS.gone(name));
  return found.body;
}

/** Ids de adjuntos que cita la cola de un hilo (el gc no debe borrarlos). */
export function queuedAttachmentIds(thread: Pick<ChatThread, "queue">): string[] {
  return (thread.queue ?? []).flatMap((m) => (m.attachments ?? []).map((a) => a.id));
}

/** Copia del hilo para `.agents.json`: cola, pausa y puntos de control no sobreviven a un reinicio. */
export function persistable(thread: ChatThread): ChatThread {
  const { queue: _q, queuePaused: _p, checkpoints: _c, ...rest } = thread;
  return rest;
}

/** Saca de la cola el mensaje `id` (o undefined si no está). */
export function takeQueued(thread: ChatThread, id: string): QueuedMessage | undefined {
  const i = thread.queue?.findIndex((m) => m.id === id) ?? -1;
  if (i < 0) return undefined;
  const [msg] = thread.queue!.splice(i, 1);
  if (!thread.queue!.length) delete thread.queue;
  return msg;
}

/** Pone un mensaje al principio de la cola (uno que no pudo arrancar) y la pausa. */
export function requeueFront(thread: ChatThread, msg: QueuedMessage) {
  // Sin recortar: es un mensaje que la persona ya envió (como mucho, uno por encima de MAX_QUEUE).
  thread.queue = [msg, ...(thread.queue ?? [])];
  thread.queuePaused = true;
}

/** Pausa la cola si tiene algo (tras un error o «Detenido»). */
export function pauseQueue(thread: ChatThread) {
  if (thread.queue?.length) thread.queuePaused = true;
  else delete thread.queuePaused;
}

/** Tope de agentes de grupo trabajando al arrancar un encargo: al desencolar, la cola se pausa en vez de fallar. */
export class GroupCapError extends Error {}

/** Abre el punto de control del encargo con las firmas de diseño del hilo (el Crítico no escribe; el juez tampoco). */
export function openCheckpoint(hooks: CheckpointHooks | undefined, thread: ChatThread, itemId: number) {
  if (!hooks || thread.judge || !thread.agentName) return;
  const signatures = (["designer", "ui", "ux"] as const).map((r) => agentLabel(thread.agentName, r));
  try {
    hooks.open(thread.id, itemId, signatures);
    syncCheckpoints(hooks, thread);
  } catch (err) {
    console.error("[jav] no se pudo abrir el punto de control:", err);
  }
}

/** Cierra el encargo abierto del hilo (vuelve a `idle`/`error`). */
export function closeCheckpoint(hooks: CheckpointHooks | undefined, thread: ChatThread) {
  if (!hooks || thread.judge) return;
  try {
    hooks.close(thread.id);
    syncCheckpoints(hooks, thread);
  } catch (err) {
    console.error("[jav] no se pudo cerrar el punto de control:", err);
  }
}

/** Copia al hilo el resumen de sus puntos (nunca valores). */
export function syncCheckpoints(hooks: CheckpointHooks | undefined, thread: ChatThread) {
  const infos = hooks?.infos(thread.id) ?? [];
  if (infos.length) thread.checkpoints = infos.map((c) => ({ ...c }));
  else delete thread.checkpoints;
}
