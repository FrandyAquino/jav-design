/**
 * Vista de un grupo de agentes en paralelo (spec 021 · D1, «Barra del grupo», «Conversaciones»). No hay
 * «hilo de grupo»: todo se deriva de los hilos con `group`. Puro (sin React ni store) para probarlo con
 * `npm test`; `GroupBar`, `ThreadMenu` y el lanzador solo pintan lo que sale de aquí.
 */
import type { AgentProvider, ChatThread } from "../../../core/agents/chat.ts";
import { containerName, modelShortLabel, type GroupMode, type ThreadGroup } from "../../../core/agents/group.ts";
import { parseJudgement, type Judgement, type VariantAxis, type VariantPicked } from "../../../core/agents/variants.ts";
import { groupColorVar } from "../canvas/agentColors.ts";

/** Nombre del hilo juez en Conversaciones y en su chip. */
export const JUDGE_TITLE = "Crítico de variantes";
/** Nombre del hilo del orquestador (spec 065): planifica, dirige y revisa; no puntúa variantes. */
export const LEAD_TITLE = "Orquestador";

/** ¿Es el hilo del orquestador de un grupo (`judge.lead`)? Comparte `judge.groupId` con el Crítico, pero no puntúa. */
export const isLead = (t: Pick<ChatThread, "judge">): boolean => !!t.judge?.lead;

/** Estado de un agente del grupo tal como se ve en su chip. */
export type MemberState = "running" | "done" | "error" | "stopped";

export const MODE_LABEL: Record<GroupMode, string> = { split: "Repartir", compare: "Lado a lado", variants: "Variantes" };

export const STATE_LABEL: Record<MemberState, string> = {
  running: "trabajando",
  done: "terminado",
  error: "error",
  stopped: "detenido",
};

export interface GroupMember {
  threadId: string;
  name: string;
  /** Parte (Repartir) o etiqueta corta del modelo (Lado a lado). */
  label: string;
  /** 0…5 → `colorVar`. */
  color: number;
  /** `var(--color-agent-N)`: lo único que el componente pone en `style`. */
  colorVar: string;
  index: number;
  state: MemberState;
  /** Frame del agente (su zona; en Variantes, su copia). */
  zoneId: string;
  /** Nombre del contenedor («Nova · Dos columnas»). */
  zoneName: string;
  /** Variantes con juicio: nota del Crítico (0…10, paso 0,5). */
  score?: number;
  /** Variantes: es la recomendada por el Crítico. */
  recommended?: boolean;
  /** Variantes: es la elegida (`variant.picked`). */
  picked?: boolean;
}

/** Crítico de variantes de un grupo (spec 019 · V6): su hilo, su estado y lo que se lee de su última respuesta. */
export interface JudgeState {
  threadId: string;
  /** Mismo cálculo que los chips (`memberState`). */
  state: MemberState;
  /** null mientras trabaja o si aún no respondió; sin notas si no siguió el formato. */
  judgement: Judgement | null;
  /** Texto de la respuesta leída (para el motivo del selector); "" si no hay. */
  text: string;
}

/** Lo propio de un grupo de Variantes, igual en todos sus hilos. */
export interface VariantView {
  sourceId: string;
  sourceName: string;
  pageId: string;
  axis: VariantAxis;
  /** Juez automático al terminar todas. */
  judgeAuto: boolean;
  picked?: VariantPicked;
  judge?: JudgeState;
}

/** Orquestador del grupo (spec 065): su hilo y su estado (mismo cálculo que los chips). */
export interface LeadState {
  threadId: string;
  state: MemberState;
}

/** Fase del grupo con orquestador: planifica (aún sin agentes), trabajan los agentes o revisa al final. */
export type GroupPhase = "planning" | "working" | "reviewing";

export interface GroupView {
  id: string;
  mode: GroupMode;
  origin: ThreadGroup["origin"];
  /** Firma de quien lanzó por MCP. */
  by?: string;
  docId: string;
  /** Agentes que siguen en la lista (si se borró alguna conversación, menos que `group.size`). */
  members: GroupMember[];
  /** Cuántos trabajan ahora (en Variantes, también el Crítico: cuenta en «N trabajando» y lo para «Detener todos»). */
  running: number;
  /** Solo Variantes. */
  variant?: VariantView;
  /** Con orquestador (spec 065). */
  lead?: LeadState;
  /** Agentes previstos (`group.size`): «N de M» y los que aún no tienen hilo. */
  size: number;
  recovery?: ChatThread["orchestraRecovery"];
}

type Threads = Record<string, ChatThread> | readonly ChatThread[];
const list = (threads: Threads): ChatThread[] => (Array.isArray(threads) ? [...threads] : Object.values(threads));

/** Token de color de un agente de grupo (D3): el mismo que usa la presencia del canvas. */
export { groupColorVar };

const providerLabel = (p: AgentProvider) => (p === "claude" ? "Claude" : p === "codex" ? "Codex" : "API");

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
  if (thread.orchestraRecovery) return "stopped";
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
  if (g?.mode === "variants" && g.direction) return g.direction;
  return modelShortLabel(thread.provider, modelOf(thread));
}

/** Última respuesta del Crítico en un hilo (la que se puntúa); "" si no hay. */
function lastCriticText(thread: ChatThread): string {
  for (let i = thread.items.length - 1; i >= 0; i--) {
    const item = thread.items[i]!;
    if (item.kind === "assistant" && (item.role === undefined || item.role === "critic")) return item.text;
  }
  return "";
}

/**
 * Crítico de variantes del grupo `groupId` (el hilo con `judge.groupId`; si hubiera varios, el más reciente).
 * El juicio se **deriva** de su última respuesta con `parseJudgement` contra los nombres de los miembros: nada
 * se guarda aparte. Mientras trabaja no hay juicio (las notas de un turno anterior ya no valen).
 */
export function judgeOf(threads: Threads, groupId: string, names: readonly string[]): JudgeState | null {
  let judge: ChatThread | undefined;
  for (const t of list(threads)) {
    if (t.judge?.groupId !== groupId || isLead(t)) continue;
    if (!judge || t.createdAt > judge.createdAt) judge = t;
  }
  if (!judge) return null;
  const state = memberState(judge);
  const text = state === "running" ? "" : lastCriticText(judge);
  return { threadId: judge.id, state, judgement: text ? parseJudgement(text, names) : null, text };
}

/** Orquestador del grupo `groupId` (el más reciente si hubiera varios); null si el grupo no lo tiene. */
export function leadOf(threads: Threads, groupId: string): LeadState | null {
  let lead: ChatThread | undefined;
  for (const t of list(threads)) {
    if (t.judge?.groupId !== groupId || !isLead(t)) continue;
    if (!lead || t.createdAt > lead.createdAt) lead = t;
  }
  return lead ? { threadId: lead.id, state: memberState(lead) } : null;
}

/** Fase de un grupo con orquestador; null sin él o ya terminado todo. */
export function groupPhase(view: Pick<GroupView, "lead" | "members">): GroupPhase | null {
  if (!view.lead) return null;
  const working = view.members.some((m) => m.state === "running");
  if (!view.members.length) return view.lead.state === "running" ? "planning" : null;
  if (working) return "working";
  return view.lead.state === "running" ? "reviewing" : null;
}

/** «Planificando…», «2 de 3» o «Revisando…»; null fuera de las tres fases. */
export function phaseLabel(view: Pick<GroupView, "lead" | "members" | "size">): string | null {
  const phase = groupPhase(view);
  if (phase === "planning") return "Planificando…";
  if (phase === "reviewing") return "Revisando…";
  if (phase !== "working") return null;
  const done = view.members.filter((m) => m.state === "done").length;
  return `${done} de ${Math.max(view.size, view.members.length)}`;
}

/**
 * Grupo del hilo `threadId` (o null si es un hilo suelto o no existe), con sus agentes en orden de lanzamiento.
 * El hilo del Crítico de variantes también lleva a su grupo (la barra sigue visible en su conversación).
 */
export function groupOf(threads: Threads, threadId: string | null | undefined): GroupView | null {
  const all = list(threads);
  const self = all.find((t) => t.id === threadId);
  const group = self?.group ?? (self?.judge ? all.find((t) => t.group?.id === self.judge!.groupId)?.group : undefined);
  if (!group) {
    // Orquestador planificando: aún no hay agentes, pero el grupo ya se ve (spec 065).
    const link = self?.judge;
    if (!link || !isLead(self!)) return null;
    return {
      id: link.groupId,
      mode: "split",
      origin: link.origin,
      docId: "",
      members: [],
      running: memberState(self!) === "running" ? 1 : 0,
      lead: { threadId: self!.id, state: memberState(self!) },
      ...(self?.orchestraRecovery ? { recovery: self.orchestraRecovery } : {}),
      size: 0,
      ...(link.by ? { by: link.by } : {}),
    };
  }
  const threadsOf = all.filter((t) => t.group?.id === group.id).sort((a, b) => a.group!.index - b.group!.index);
  const members = threadsOf.map((t): GroupMember => {
    const g = t.group!;
    const name = t.agentName ?? `Agente ${g.index + 1}`;
    const label = memberLabel(t);
    return {
      threadId: t.id,
      name,
      label,
      color: g.color,
      colorVar: groupColorVar(g.color),
      index: g.index,
      state: memberState(t),
      zoneId: g.zoneId,
      zoneName: g.zoneName ?? containerName(name, label),
    };
  });
  const view: GroupView = {
    id: group.id,
    mode: group.mode,
    origin: group.origin,
    docId: group.docId,
    members,
    running: members.filter((m) => m.state === "running").length,
    size: Math.max(group.size, members.length),
  };
  const recovery = all.find(t => (t.group?.id === group.id || t.judge?.groupId === group.id) && t.orchestraRecovery)?.orchestraRecovery;
  if (recovery) view.recovery = recovery;
  const lead = leadOf(all, group.id);
  if (lead) {
    view.lead = lead;
    if (lead.state === "running") view.running++;
  }
  if (group.by) view.by = group.by;
  // `variant` es igual en todos los hilos; `picked` lo escribe el servidor en todos a la vez, pero por si acaso
  // se toma el más reciente que haya.
  const info = threadsOf.find((t) => t.group!.variant)?.group!.variant;
  if (group.mode === "variants" && info) {
    let picked: VariantPicked | undefined;
    for (const t of threadsOf) {
      const p = t.group!.variant?.picked;
      if (p && (!picked || p.at > picked.at)) picked = p;
    }
    const variant: VariantView = { sourceId: info.sourceId, sourceName: info.sourceName, pageId: info.pageId, axis: info.axis, judgeAuto: info.judge };
    if (picked) variant.picked = picked;
    const judge = judgeOf(all, group.id, members.map((m) => m.name));
    if (judge) {
      variant.judge = judge;
      if (judge.state === "running") view.running++;
      const scores = judge.judgement?.scores ?? [];
      for (const m of members) {
        const s = scores.find((x) => x.name === m.name);
        if (s) m.score = s.score;
        if (judge.judgement?.recommended === m.name) m.recommended = true;
      }
    }
    for (const m of members) if (picked && m.zoneId === picked.zoneId) m.picked = true;
    view.variant = variant;
  }
  return view;
}

const agentCount = (n: number) => `${n} ${n === 1 ? "agente" : "agentes"}`;

/**
 * «Repartir · 3 agentes»; lanzado por MCP: «Lanzado por Claude Code · Repartir · 3 agentes». Variantes:
 * «Variantes de «Hero» · 3 agentes» y, con una elegida, «Variantes de «Hero» · elegida Nova».
 */
export function groupSummary(view: Pick<GroupView, "mode" | "origin" | "by" | "members" | "variant" | "lead" | "size">): string {
  const n = view.members.length;
  const phase = phaseLabel(view);
  let base = `${MODE_LABEL[view.mode]} · ${agentCount(n)}`;
  if (view.mode === "variants" && view.variant) {
    const picked = view.variant.picked && view.members.find((m) => m.zoneId === view.variant!.picked!.zoneId);
    base = `Variantes de «${view.variant.sourceName}» · ${picked ? `elegida ${picked.name}` : agentCount(n)}`;
  }
  if (!n && phase) base = phase;
  else if (phase) base = `${base} · ${phase}`;
  return view.origin === "mcp" ? `Lanzado por ${view.by || "un agente externo"} · ${base}` : base;
}

/** «2 trabajando»; null si no trabaja nadie (sin indicador vivo ni «Detener todos»). */
export const runningLabel = (running: number): string | null => (running > 0 ? `${running} trabajando` : null);

/** «Detener todos» solo tiene sentido si alguno trabaja. */
export const canStopAll = (view: Pick<GroupView, "running">) => view.running > 0;

/** Nota del Crítico como se escribe en la UI: «8», «6,5». */
export const scoreLabel = (score: number): string => (Number.isInteger(score) ? String(score) : score.toFixed(1).replace(".", ","));

/**
 * Nombre accesible del chip: «Nova · Cabecera · trabajando». En Variantes añade la nota, la recomendada y la
 * elegida: «Nova · Dos columnas · terminado · 8 de 10 · recomendada por el Crítico · elegida».
 */
export function memberAccessibleName(m: Pick<GroupMember, "name" | "label" | "state" | "score" | "recommended" | "picked">): string {
  const parts = [m.name, m.label, STATE_LABEL[m.state]];
  if (m.score !== undefined) parts.push(`${scoreLabel(m.score)} de 10`);
  if (m.recommended) parts.push("recomendada por el Crítico");
  if (m.picked) parts.push("elegida");
  return parts.join(" · ");
}

export const stopMemberLabel = (name: string) => `Detener a ${name}`;

/** Colores ocupados: los de los hilos de grupo que trabajan (para `pickColorSlots`). */
export function runningGroupColors(threads: Threads): number[] {
  return list(threads)
    .filter((t) => t.group && t.status === "running")
    .map((t) => t.group!.color);
}

/** Hilos de grupo trabajando ahora, sumando editor y MCP, con los Críticos de variantes (tope `MAX_RUNNING_GROUP_AGENTS`). */
export function runningGroupCount(threads: Threads): number {
  return list(threads).filter((t) => (t.group || t.judge) && t.status === "running").length;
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
 * - Variantes: «Variantes · Dos columnas · hace 2 min» (la elegida: «… · elegida · hace 2 min»)
 * - Crítico de variantes: «Crítico de variantes · hace 1 min»
 * - Hilo suelto: «Claude · hace 2 min» (como siempre)
 * Con `withTime: false`, sin la hora relativa: para menús que ya la muestran en su propia columna.
 */
export function threadSubtitle(thread: ChatThread, now: number = Date.now(), withTime = true): string {
  const when = withTime ? relativeTime(thread.updatedAt, now) : "";
  const g = thread.group;
  const parts: string[] = [];
  if (g?.mode === "split") parts.push(MODE_LABEL.split, memberLabel(thread), providerLabel(thread.provider));
  else if (g?.mode === "compare") parts.push(MODE_LABEL.compare, memberLabel(thread));
  else if (g?.mode === "variants") {
    parts.push(MODE_LABEL.variants, memberLabel(thread));
    if (g.variant?.picked?.zoneId === g.zoneId) parts.push("elegida");
  } else if (thread.judge) parts.push(isLead(thread) ? LEAD_TITLE : JUDGE_TITLE);
  else parts.push(providerLabel(thread.provider));
  if (when) parts.push(when);
  return parts.join(" · ");
}
