/**
 * Vista de un grupo de agentes en paralelo (spec 017 · D1, «Barra del grupo», «Conversaciones»). No hay
 * «hilo de grupo»: todo se deriva de los hilos con `group`. Puro (sin React ni store) para probarlo con
 * `npm test`; `GroupBar`, `ThreadMenu` y el lanzador solo pintan lo que sale de aquí.
 */
import type { AgentProvider, ChatThread } from "../../../core/agents/chat.ts";
import { modelShortLabel, type GroupMode, type ThreadGroup } from "../../../core/agents/group.ts";
import { groupColorVar } from "../canvas/agentColors.ts";

/** Estado de un agente del grupo tal como se ve en su chip. */
export type MemberState = "running" | "done" | "error" | "stopped";

export const MODE_LABEL: Record<GroupMode, string> = { split: "Repartir", compare: "Lado a lado" };

export const STATE_LABEL: Record<MemberState, string> = {
  running: "trabajando",
  done: "terminado",
  error: "error",
  stopped: "detenido",
};

export interface GroupMember {
  threadId: string;
  /** Nombre propio del agente («Nova»). */
  name: string;
  /** Parte (Repartir) o etiqueta corta del modelo (Lado a lado). */
  label: string;
  /** 0…5 → `colorVar`. */
  color: number;
  /** `var(--color-agent-N)`: lo único que el componente pone en `style`. */
  colorVar: string;
  index: number;
  state: MemberState;
}

export interface GroupView {
  id: string;
  mode: GroupMode;
  origin: ThreadGroup["origin"];
  /** Firma de quien lanzó por MCP. */
  by?: string;
  docId: string;
  /** Agentes que siguen en la lista (si se borró alguna conversación, menos que `group.size`). */
  members: GroupMember[];
  /** Cuántos trabajan ahora. */
  running: number;
}

type Threads = Record<string, ChatThread> | readonly ChatThread[];
const list = (threads: Threads): ChatThread[] => (Array.isArray(threads) ? [...threads] : Object.values(threads));

/** Token de color de un agente de grupo (D3): el mismo que usa la presencia del canvas. */
export { groupColorVar };

const providerLabel = (p: AgentProvider) => (p === "claude" ? "Claude" : "Codex");

/** Modelo con que trabaja el hilo: el de sus últimos ajustes o, en hilos antiguos, el del hilo. */
const modelOf = (t: ChatThread) => t.settings?.model ?? t.model;

/** Estados que deja el servidor al detener un hilo: Detener (runner) o el límite de reloj del MCP (launcher). */
const STOP_STATUS = /^(Detenido|Tiempo agotado)/;

/**
 * Estado del chip. «Detenido» no es un `status` del hilo (queda `idle`): sale de los mensajes de estado con
 * que termina la conversación («Detenido», «Tiempo agotado (20 min)»). Si después se le volvió a escribir
 * y terminó, el último mensaje ya no es de estado y cuenta como terminado.
 */
export function memberState(thread: ChatThread): MemberState {
  if (thread.status === "running") return "running";
  if (thread.status === "error") return "error";
  for (let i = thread.items.length - 1; i >= 0; i--) {
    const item = thread.items[i]!;
    if (item.kind !== "status") break;
    if (STOP_STATUS.test(item.text)) return "stopped";
  }
  return "done";
}

/** Parte o modelo: lo que distingue a un agente de los demás de su grupo. */
export function memberLabel(thread: ChatThread): string {
  const g = thread.group;
  if (g?.mode === "split" && g.part) return g.part;
  return modelShortLabel(thread.provider, modelOf(thread));
}

/** Grupo del hilo `threadId` (o null si es un hilo suelto o no existe), con sus agentes en orden de lanzamiento. */
export function groupOf(threads: Threads, threadId: string | null | undefined): GroupView | null {
  const all = list(threads);
  const group = all.find((t) => t.id === threadId)?.group;
  if (!group) return null;
  const members = all
    .filter((t) => t.group?.id === group.id)
    .sort((a, b) => a.group!.index - b.group!.index)
    .map((t): GroupMember => {
      const g = t.group!;
      return {
        threadId: t.id,
        name: t.agentName ?? `Agente ${g.index + 1}`,
        label: memberLabel(t),
        color: g.color,
        colorVar: groupColorVar(g.color),
        index: g.index,
        state: memberState(t),
      };
    });
  const view: GroupView = {
    id: group.id,
    mode: group.mode,
    origin: group.origin,
    docId: group.docId,
    members,
    running: members.filter((m) => m.state === "running").length,
  };
  if (group.by) view.by = group.by;
  return view;
}

/** «Repartir · 3 agentes»; lanzado por MCP: «Lanzado por Claude Code · Repartir · 3 agentes». */
export function groupSummary(view: Pick<GroupView, "mode" | "origin" | "by" | "members">): string {
  const n = view.members.length;
  const base = `${MODE_LABEL[view.mode]} · ${n} ${n === 1 ? "agente" : "agentes"}`;
  return view.origin === "mcp" ? `Lanzado por ${view.by || "un agente externo"} · ${base}` : base;
}

/** «2 trabajando»; null si no trabaja nadie (sin indicador vivo ni «Detener todos»). */
export const runningLabel = (running: number): string | null => (running > 0 ? `${running} trabajando` : null);

/** «Detener todos» solo tiene sentido si alguno trabaja. */
export const canStopAll = (view: Pick<GroupView, "running">) => view.running > 0;

/** Nombre accesible del chip: «Nova · Cabecera · trabajando». */
export const memberAccessibleName = (m: Pick<GroupMember, "name" | "label" | "state">) => `${m.name} · ${m.label} · ${STATE_LABEL[m.state]}`;

/** Botón junto al chip de un agente que trabaja. */
export const stopMemberLabel = (name: string) => `Detener a ${name}`;

/** Colores ocupados: los de los hilos de grupo que trabajan (para `pickColorSlots`). */
export function runningGroupColors(threads: Threads): number[] {
  return list(threads)
    .filter((t) => t.group && t.status === "running")
    .map((t) => t.group!.color);
}

/** Hilos de grupo trabajando ahora, sumando editor y MCP (tope `MAX_RUNNING_GROUP_AGENTS`). */
export function runningGroupCount(threads: Threads): number {
  return list(threads).filter((t) => t.group && t.status === "running").length;
}

/** «ahora», «hace 2 min», «hace 3 h» o la fecha corta. */
export function relativeTime(iso: string, now: number = Date.now()): string {
  const mins = Math.round((now - Date.parse(iso)) / 60000);
  if (!Number.isFinite(mins)) return "";
  if (mins < 1) return "ahora";
  if (mins < 60) return `hace ${mins} min`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `hace ${hours} h`;
  return new Date(iso).toLocaleDateString("es", { day: "numeric", month: "short" });
}

/**
 * Segunda línea en Conversaciones:
 * - Repartir: «Repartir · Cabecera · Claude · hace 2 min»
 * - Lado a lado: «Lado a lado · Opus 5.5 · hace 2 min» (el modelo ya dice el proveedor)
 * - Hilo suelto: «Claude · hace 2 min» (como siempre)
 */
export function threadSubtitle(thread: ChatThread, now: number = Date.now()): string {
  const when = relativeTime(thread.updatedAt, now);
  const g = thread.group;
  const parts: string[] = [];
  if (g?.mode === "split") parts.push(MODE_LABEL.split, memberLabel(thread), providerLabel(thread.provider));
  else if (g?.mode === "compare") parts.push(MODE_LABEL.compare, memberLabel(thread));
  else parts.push(providerLabel(thread.provider));
  if (when) parts.push(when);
  return parts.join(" · ");
}
