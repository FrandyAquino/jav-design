import { agentLabel, pickAgentName, parseAgentNames, type AgentRole, type ChatThread } from "../../core/agents/chat.ts";
import { containerName, MAX_RUNNING_GROUP_AGENTS, modelShortLabel } from "../../core/agents/group.ts";
import type { AgentSettings } from "../../core/agents/settings.ts";
import { parseVariantPicked, type VariantPicked } from "../../core/agents/variants.ts";
import type { Zone } from "../../core/agents/zones.ts";
import { GroupCapError } from "./queue.ts";

// Consultas sobre los hilos de grupo y los jueces de variantes (specs 021 y 019): zona, documento del grupo,
// firmas del chat, solo lectura, tope de 6 trabajando y reserva de nombres. Funciones puras sobre los hilos del
// runner (que las expone con los mismos nombres); sin estado global.

/** Cuánto aguanta un nombre reservado con `reserveNames` sin que llegue su `sendGrouped` (lote de contenedores fallido…). */
export const NAME_RESERVATION_MS = 60_000;

type Threads = Iterable<ChatThread>;

/** Nombre de una firma `Nombre · Rol` (los nombres no pueden llevar «·»). */
export function nameOf(agent: unknown): string {
  return typeof agent === "string" ? (agent.split(" · ")[0] ?? "").trim() : "";
}

/**
 * Ajustes del Crítico de variantes: solo lectura, sin plan ni exportar ni remotas (ni `assets`, spec 034 · D12). Su rol ya le da `READ_TOOLS`;
 * esto lo mantiene igual aunque un turno siguiente llegue con otros permisos.
 */
export function judgeSettings(settings: AgentSettings): AgentSettings {
  return { ...settings, plan: false, permissions: { level: "read", export: false, remoteImages: false } };
}

/**
 * Contenedor de una firma (`Nova · Diseñador`) en un documento: el del hilo de grupo con ese nombre, aunque
 * no esté trabajando (sus turnos siguientes también van con zona). Sin grupo, u otro documento → null.
 */
export function zoneOf(threads: Threads, agent: string, docId: string): Zone | null {
  const name = nameOf(agent);
  if (!name) return null;
  for (const t of threads) {
    if (t.agentName !== name || !t.group || t.group.docId !== docId) continue;
    // El nombre que se fijó al lanzar: en Lado a lado, cambiar luego de modelo no cambia el contenedor.
    if (t.group.zoneName) return { zoneId: t.group.zoneId, name: t.group.zoneName };
    const label =
      t.group.mode === "split" ? (t.group.part ?? "") : t.group.mode === "variants" ? (t.group.direction ?? "") : modelShortLabel(t.provider, t.model);
    return { zoneId: t.group.zoneId, name: containerName(name, label) };
  }
  return null;
}

/** Documento del grupo de una firma: el de su hilo de grupo, aunque no esté trabajando. Sin grupo → null. */
export function groupDocOf(threads: Threads, agent: string): string | null {
  const name = nameOf(agent);
  if (!name) return null;
  for (const t of threads) if (t.agentName === name && t.group) return t.group.docId;
  return null;
}

/** true si la firma es de un agente del chat (cualquier conversación con ese nombre). */
export function isChatAgent(threads: Threads, agent: string): boolean {
  const name = nameOf(agent);
  if (!name) return false;
  for (const t of threads) if (t.agentName === name) return true;
  return false;
}

/** true si la firma es de un Crítico de variantes (un hilo con `judge` con ese nombre). */
export function readOnlyOf(threads: Threads, agent: string): boolean {
  const name = nameOf(agent);
  if (!name) return false;
  for (const t of threads) if (t.agentName === name && t.judge) return true;
  return false;
}

/** Turno en curso de un hilo (rol y si es de plan); null si no está en un turno. */
export type TurnOf = (threadId: string) => { role: AgentRole; planning: boolean } | null;

/**
 * Spec 034 · D12 (tercera capa, en el RPC): true solo si la firma es exactamente `Nombre · Diseñador` (o `Nombre`) de
 * un hilo del chat que está **ahora** en un turno no de plan, rol diseñador, sin `group` ni `judge`, con
 * `permissions.assets` y nivel distinto de `read`. Cualquier hilo con ese nombre que sea de grupo o juez → false
 * (conservador). Una firma con caracteres de formato no casa con ningún nombre → false aquí; el RPC la compara
 * también en sus formas limpias (`signatureForms`).
 */
export function assetsAllowedOf(threads: Threads, turnOf: TurnOf, agent: string): boolean {
  const name = nameOf(agent);
  if (!name || typeof agent !== "string") return false;
  if (agent !== name && agent !== agentLabel(name, "designer")) return false;
  let allowed = false;
  for (const t of threads) {
    if (t.agentName !== name) continue;
    if (t.group || t.judge) return false;
    if (t.status !== "running") continue;
    const turn = turnOf(t.id);
    const p = t.settings?.permissions;
    if (turn && !turn.planning && turn.role === "designer" && p?.assets === true && p.level !== "read") allowed = true;
  }
  return allowed;
}

/** Hilo del chat de una firma (para los encargos de icono, D7): el único con ese nombre exacto; si hay varios o ninguno → null. */
export function threadIdOf(threads: Threads, agent: string): string | null {
  const name = nameOf(agent);
  if (!name) return null;
  let found: string | null = null;
  for (const t of threads) {
    if (t.agentName !== name) continue;
    if (found !== null) return null;
    found = t.id;
  }
  return found;
}

/** Hilos de grupo y jueces trabajando ahora (editor + MCP), para el tope de `MAX_RUNNING_GROUP_AGENTS`. */
export function runningGrouped(threads: Threads): number {
  let n = 0;
  for (const t of threads) if ((t.group || t.judge) && t.status === "running") n++;
  return n;
}

/** Texto del tope de 6 trabajando; mismo que el lanzador (`launcher.ts`, D9 · 3). */
export const groupCapMessage = (running: number) => `Ya hay ${running} agentes trabajando en paralelo; detén alguno para lanzar más.`;

/** Tope de hilos de grupo y jueces trabajando al arrancar un encargo: `GroupCapError` (la cola se pausa en vez de fallar). */
export function assertGroupRoom(threads: Threads) {
  const running = runningGrouped(threads);
  if (running >= MAX_RUNNING_GROUP_AGENTS) throw new GroupCapError(groupCapMessage(running));
}

/**
 * Escribe `group.variant.picked` (spec 019 · V7) en todos los hilos del grupo de variantes y llama a `touch` con
 * cada uno. Devuelve cuántos cambió (0 si el grupo no existe o no es de variantes). `picked` inválido → error.
 */
export function markPicked(threads: Threads, groupId: string, picked: VariantPicked, touch: (t: ChatThread) => void): number {
  const checked = parseVariantPicked(picked);
  if (!checked) throw new Error("variante elegida no válida");
  let n = 0;
  for (const t of threads) {
    if (t.group?.id !== groupId || t.group.mode !== "variants" || !t.group.variant) continue;
    t.group = { ...t.group, variant: { ...t.group.variant, picked: { ...checked } } };
    touch(t);
    n++;
  }
  return n;
}

/** Nombres apartados hasta su `sendGrouped`/`sendJudge` (nombre → caducidad en ms). */
export interface NameReservations {
  /** `n` nombres libres y distintos (del banco o de `agentNames`), apartados `NAME_RESERVATION_MS`. */
  reserve(n: number, agentNames: unknown, inUse: readonly string[], max: number): string[];
  release(names: readonly string[]): void;
  /** Nombres en uso: `inUse` (los de las conversaciones) y los reservados que no han caducado. */
  taken(inUse: readonly string[]): string[];
}

export function createNameReservations(now: () => number = Date.now, random: () => number = Math.random): NameReservations {
  const reserved = new Map<string, number>();
  const taken = (inUse: readonly string[]) => {
    const t = now();
    for (const [name, until] of reserved) if (until <= t) reserved.delete(name);
    return [...inUse, ...reserved.keys()].filter(Boolean);
  };
  return {
    reserve(n, agentNames, inUse, max) {
      const count = Math.max(0, Math.min(max, Math.floor(n)));
      const pool = parseAgentNames(agentNames);
      const out: string[] = [];
      for (let i = 0; i < count; i++) out.push(pickAgentName([...taken(inUse), ...out], random, pool));
      const until = now() + NAME_RESERVATION_MS;
      for (const name of out) reserved.set(name, until);
      return out;
    },
    release(names) {
      for (const name of names) reserved.delete(name);
    },
    taken,
  };
}
