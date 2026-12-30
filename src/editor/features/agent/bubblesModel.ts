/**
 * Burbujas de actividad con el chat cerrado: qué agentes enseñar (hasta seis) y en qué estado. Puro, para probarlo sin
 * React: el componente solo recuerda cuándo terminó cada hilo que vio trabajando.
 */
import type { ChatThread } from "../../../core/agents/chat.ts";

export const MAX_BUBBLES = 6;
/** Tiempo que una burbuja sigue a la vista tras terminar, para que se vea el resultado. */
export const RECENT_MS = 60_000;

export type BubbleState = "running" | "done" | "error";

export interface Bubble {
  id: string;
  name: string;
  initial: string;
  state: BubbleState;
  /** Índice de color del grupo (0…5) o null para un agente suelto. */
  color: number | null;
  label: string;
}

const STATE_TEXT: Record<BubbleState, string> = { running: "trabajando", done: "terminó", error: "terminó con un error" };

/** Hilos que acaban de dejar de trabajar: `finished` gana sus ids con la hora en que se vio el cambio. */
export function noteFinished(finished: Readonly<Record<string, number>>, wasRunning: ReadonlySet<string>, threads: Readonly<Record<string, ChatThread>>, now: number): Record<string, number> {
  let next: Record<string, number> | null = null;
  for (const id of wasRunning) {
    const t = threads[id];
    if (t && t.status !== "running" && finished[id] === undefined) (next ??= { ...finished })[id] = now;
  }
  for (const id of Object.keys(finished)) {
    if (!threads[id] || threads[id]!.status === "running" || now - finished[id]! >= RECENT_MS) {
      next ??= { ...finished };
      delete next[id];
    }
  }
  return next ?? (finished as Record<string, number>);
}

/** Trabajando primero (el más reciente arriba) y después los que acaban de terminar; como mucho `MAX_BUBBLES`. */
export function bubbleList(threads: Readonly<Record<string, ChatThread>>, finished: Readonly<Record<string, number>>, now: number): Bubble[] {
  const all = Object.values(threads);
  const running = all.filter((t) => t.status === "running").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const recent = all
    .filter((t) => t.status !== "running" && finished[t.id] !== undefined && now - finished[t.id]! < RECENT_MS)
    .sort((a, b) => finished[b.id]! - finished[a.id]!);
  return [...running, ...recent].slice(0, MAX_BUBBLES).map((t) => {
    const state: BubbleState = t.status === "running" ? "running" : t.status === "error" ? "error" : "done";
    const name = (t.agentName || "Agente").trim() || "Agente";
    const what = t.group ? ` · ${t.title}` : "";
    return {
      id: t.id,
      name,
      initial: [...name][0]!.toLocaleUpperCase("es"),
      state,
      color: t.group ? t.group.color : null,
      label: `${name}${what} · ${STATE_TEXT[state]}. Abrir su conversación`,
    };
  });
}
