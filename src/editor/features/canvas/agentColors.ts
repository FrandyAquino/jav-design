/**
 * Color de cada agente en el canvas (spec 021 · D3). Puro: recibe los hilos del chat y devuelve
 * referencias a tokens (`var(--color-…)`), nunca hex.
 */
import { GROUP_COLORS } from "../../../core/agents/group.ts";
import type { ChatThread } from "../../../core/agents/chat.ts";

/** Un token por hueco de color de grupo (`ThreadGroup.color` 0…5). Literales para que Tailwind los emita. */
export const AGENT_COLOR_VARS: readonly string[] = [
  "var(--color-agent-1)",
  "var(--color-agent-2)",
  "var(--color-agent-3)",
  "var(--color-agent-4)",
  "var(--color-agent-5)",
  "var(--color-agent-6)",
];

/** Token de un hueco de color; fuera de rango se reparte en ciclo (como `pickColorSlots`). */
export function groupColorVar(color: number): string {
  const i = Number.isInteger(color) ? ((color % GROUP_COLORS) + GROUP_COLORS) % GROUP_COLORS : 0;
  return AGENT_COLOR_VARS[i]!;
}

/** Color por rol de siempre: hilos sueltos y agentes externos (naranja `agent`). */
export function roleColor(label: string): string {
  const role = label.split(" · ").at(-1);
  if (role === "Diseñador" || role === "Diseñador UI") return "var(--color-role-ui)";
  if (role === "Diseñador UX") return "var(--color-role-ux)";
  if (role === "Crítico") return "var(--color-role-critic)";
  return "var(--color-agent)";
}

/**
 * Hilo del chat que firma con `label` («Nova · Diseñador» → agentName «Nova»). Si hay varios con el
 * mismo nombre (un hilo viejo y uno nuevo), manda el que trabaja y, si no, el más reciente.
 * Una firma sin « · » no es del chat (externos: «Claude Code»).
 */
export function threadOfAgent(label: string, threads: Record<string, ChatThread>): ChatThread | undefined {
  if (!label.includes(" · ")) return undefined;
  const name = label.split(" · ")[0];
  if (!name) return undefined;
  let best: ChatThread | undefined;
  for (const t of Object.values(threads)) {
    if (t.agentName !== name) continue;
    if (!best) best = t;
    else {
      const run = t.status === "running";
      const bestRun = best.status === "running";
      if (run !== bestRun ? run : t.updatedAt > best.updatedAt) best = t;
    }
  }
  return best;
}

/** D3: un agente de grupo lleva su color en todos sus roles (también su Crítico); el resto, el de su rol. */
export function agentColor(label: string, threads: Record<string, ChatThread>): string {
  const group = threadOfAgent(label, threads)?.group;
  return group ? groupColorVar(group.color) : roleColor(label);
}

export interface GroupZone {
  zoneId: string;
  threadId: string;
  /** Nombre del agente (para el nombre accesible del contorno). */
  agent: string;
  color: string;
}

/** Contenedores reservados de los hilos de grupo que trabajan en el documento abierto (contorno en el canvas). */
export function groupZones(threads: Record<string, ChatThread>, docId: string): GroupZone[] {
  const out: GroupZone[] = [];
  for (const t of Object.values(threads)) {
    const g = t.group;
    if (!g || t.status !== "running" || g.docId !== docId) continue;
    out.push({ zoneId: g.zoneId, threadId: t.id, agent: t.agentName ?? "", color: groupColorVar(g.color) });
  }
  // Orden estable (por color) para que la lista no cambie al reordenarse los hilos.
  return out.sort((a, b) => a.color.localeCompare(b.color) || a.threadId.localeCompare(b.threadId));
}

/** El texto que llega al chat no cambia las zonas: conservar su identidad evita remontar medidas y fijaciones. */
export function createGroupZonesSelector() {
  let previousThreads: Record<string, ChatThread> | undefined;
  let previousDocId: string | undefined;
  let zones: GroupZone[] = [];
  return ({ threads, docId }: { threads: Record<string, ChatThread>; docId: string }): GroupZone[] => {
    if (threads === previousThreads && docId === previousDocId) return zones;
    previousThreads = threads;
    previousDocId = docId;
    const next = groupZones(threads, docId);
    if (next.length !== zones.length || next.some((zone, i) => {
      const old = zones[i]!;
      return zone.zoneId !== old.zoneId || zone.threadId !== old.threadId || zone.agent !== old.agent || zone.color !== old.color;
    })) zones = next;
    return zones;
  };
}
