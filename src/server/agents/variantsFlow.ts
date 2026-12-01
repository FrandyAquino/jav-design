import type { AgentProvider, ChatThread } from "../../core/agents/chat.ts";
import { MCP_AGENT_MINUTES, type LaunchSpec, type ThreadGroup } from "../../core/agents/group.ts";
import type { AgentSettings } from "../../core/agents/settings.ts";
import { defaultStyles, isPickAction, parseJudgement, planPickDetailed, planVariantContainers, sourceNameOf, variantLabel, variantPlacement, variantSourceProblem, variantTask, type JudgeLink, type JudgeScore, type PickAction, type VariantInfo, type VariantPicked } from "../../core/agents/variants.ts";
import { MIN_JUDGED_VARIANTS } from "../../core/agents/group.ts";
import { STYLE_IDS, styleById } from "../../core/library/styles/index.ts";
import { appliedStyleId } from "../../core/library/styles/variables.ts";
import type { Op } from "../../core/operations/ops.ts";
import { locate } from "../../core/model/tree.ts";
import type { JavDocument } from "../../core/model/types.ts";
import type { DocStore } from "../storage/documents.ts";
import { judgeBrief, type GroupBriefInput } from "./prompts.ts";
import type { AgentRunner } from "./runner.ts";
import { lastAssistant } from "./transcript.ts";

// Variantes (spec 019) en el servidor: el plan de las copias al lanzar, el Crítico de variantes (a mano y
// automático) y «Usar esta variante». Va aparte de launcher.ts para que el lanzador no pase de tamaño; comparte
// con él la cola de lanzamientos, el reloj de 20 min y las esperas de `status` (los recibe en `VariantsFlowDeps`).

export type AgentRunState = "running" | "done" | "error" | "stopped";
type Origin = ThreadGroup["origin"];

const STOP_STATUS = /^(Detenido|Tiempo agotado)/;

/** Estado de un agente para `agentsStatus` (misma regla que `memberState` del editor). */
export function runState(thread: ChatThread): AgentRunState {
  if (thread.status === "running") return "running";
  if (thread.status === "error") return "error";
  for (let i = thread.items.length - 1; i >= 0; i--) {
    const item = thread.items[i]!;
    if (item.kind !== "status") break;
    if (STOP_STATUS.test(item.text)) return "stopped";
  }
  return "done";
}

// ── Textos (los mismos que muestra el editor como motivo de no disponible) ──
export const NOT_VARIANTS = "Ese grupo no es de variantes";
export const WAIT_MEMBERS = "Espera a que terminen o detenlos";
export const JUDGING = "El Crítico ya está puntuando";
export const JUDGING_WAIT = "El Crítico está puntuando; espera o detenlo";
export const FEW_DONE = `Hacen falta al menos ${MIN_JUDGED_VARIANTS} variantes terminadas para puntuar`;
export const NOT_MEMBER = "Esa variante no es de este grupo";
export const PICK_NOT_ACTIVE = "Abre en Jav Design el documento de las variantes para elegir una.";
/** Mensaje visible del turno del juez (el texto del turno es `judgeBrief`). */
export const JUDGE_VISIBLE = "Puntúa las variantes y recomienda una";

// ── Lanzamiento: copias del origen (V3) ───────────────────────────────

export interface VariantLaunchPlan {
  /** Lote de las copias (`duplicate … as v1…vN`). */
  ops: Op[];
  aliases: string[];
  /** Etiqueta de cada contenedor (= `group.direction`). */
  labels: string[];
  /** Estilo de cada agente (solo eje `style`). */
  styles: (string | undefined)[];
  info: VariantInfo;
  /** Encargo efectivo: el de la persona o `variantTask`. */
  task: string;
  intent: string;
}

/** Por qué el origen no sirve para `spec` en `doc` (antes de reservar nombres), o null. */
export function variantLaunchProblem(spec: LaunchSpec, doc: JavDocument): string | null {
  if (!spec.variant) return "Selecciona un frame para pedir variantes";
  return variantSourceProblem(doc, spec.variant.sourceId, spec.agents.length);
}

/**
 * Plan del lanzamiento en Variantes: etiquetas, estilos (los que no traen ni estilo ni dirección en eje `style`
 * toman los de `defaultStyles` que nadie más usa), la info del grupo y el lote de copias. Lanza el error de
 * `variantSourceProblem` si el origen no sirve.
 */
export function planVariantLaunch(spec: LaunchSpec, doc: JavDocument, names: readonly string[]): VariantLaunchPlan {
  const v = spec.variant;
  const problem = variantLaunchProblem(spec, doc);
  if (problem || !v) throw new Error(problem ?? "Selecciona un frame para pedir variantes");
  const found = locate(doc, v.sourceId)!;
  const placement = variantPlacement(doc, v.sourceId)!;
  const n = names.length;
  const explicit = new Set(spec.agents.map((a) => a.style).filter((s): s is string => !!s));
  const pool = v.axis === "style" ? defaultStyles(STYLE_IDS.length, appliedStyleId(doc)).filter((id) => !explicit.has(id)) : [];
  const styles = spec.agents.map((a) => (v.axis !== "style" ? undefined : (a.style ?? (a.direction ? undefined : pool.shift()))));
  const labels = spec.agents.map((a, i) => variantLabel(v.axis, i, a.direction, styles[i]));
  const sourceName = sourceNameOf(found.node);
  const info: VariantInfo = { sourceId: v.sourceId, sourceName, pageId: placement.pageId, axis: v.axis, judge: v.judge };
  const { ops, aliases } = planVariantContainers({
    source: found.node,
    pageId: placement.pageId,
    labels,
    names,
    rightEdge: placement.rightEdge,
    sourceTop: placement.sourceTop,
    ...(v.sourceSize ? { sourceSize: v.sourceSize } : {}),
  });
  return {
    ops,
    aliases,
    labels,
    styles,
    info,
    task: spec.task.trim() ? spec.task : variantTask(sourceName),
    intent: `Preparar ${n} variantes de «${sourceName}»`,
  };
}

/** Lanza el lote de copias (un ⌘Z las quita) y devuelve sus ids, leídos de `bindings` (`v1`…`vN`). */
export async function reserveCopies(plan: VariantLaunchPlan, batch: (ops: Op[], intent: string) => Promise<unknown>): Promise<string[]> {
  const out = (await batch(plan.ops, plan.intent)) as { bindings?: Record<string, unknown> } | undefined;
  const ids = plan.aliases.map((a) => out?.bindings?.[a]);
  if (!ids.every((id): id is string => typeof id === "string")) throw new Error("el lote de copias no devolvió sus ids");
  return ids;
}

/** Campos de `ThreadGroup` de la variante `i`: dirección (= etiqueta), estilo y la info común. */
export function variantGroupFields(plan: VariantLaunchPlan, i: number): Pick<ThreadGroup, "direction" | "style" | "variant"> {
  return { ...variantAgentFields(plan, i), variant: { ...plan.info } };
}

/** Dirección y estilo de la variante `i` (para el resultado del lanzamiento). */
export function variantAgentFields(plan: VariantLaunchPlan, i: number): { direction: string; style?: string } {
  const style = plan.styles[i];
  return { direction: plan.labels[i]!, ...(style ? { style } : {}) };
}

/** Entrada `variant` de `groupBrief` para la variante `i`. */
export function variantBriefOf(plan: VariantLaunchPlan, i: number): NonNullable<GroupBriefInput["variant"]> {
  const s = plan.styles[i] ? styleById(plan.styles[i]!) : undefined;
  const { sourceId, sourceName, axis } = plan.info;
  return { sourceId, sourceName, axis, direction: plan.labels[i]!, ...(s ? { style: { id: s.id, name: s.name } } : {}) };
}

export interface VariantsStatus {
  sourceId: string;
  judge?: { threadId: string; status: AgentRunState; recommended: string | null; scores: JudgeScore[] };
  picked?: VariantPicked;
}

export interface PickResult {
  threadId: string;
  zoneId: string;
  action: PickAction;
  archived: number;
  deleted: number;
}

export interface VariantsFlowDeps {
  runner: Pick<AgentRunner, "threads" | "reserveNames" | "releaseNames" | "sendJudge" | "markPicked" | "on" | "off">;
  store: Pick<DocStore, "active" | "get">;
  batch(params: Record<string, unknown>): Promise<unknown>;
  now(): number;
  /** Miembros del grupo (orden de `index`), solo si existe y es de `origin`; si no, «Ese grupo no existe». */
  ownGroup(groupId: string, origin?: Origin): ChatThread[];
  /** Ajustes de un agente según el origen (`launchSettings` del lanzador). */
  settingsFor(provider: AgentProvider, raw: unknown, origin: Origin): AgentSettings;
  /** Grupo MCP vivo distinto de `groupId` (miembros o juez trabajando), o null. */
  liveMcpGroup(exceptGroupId: string): string | null;
  /** Arma el reloj de 20 min de un hilo MCP (el juez). */
  armDeadline(threadId: string, groupId: string): void;
  /** Cola de lanzamientos del lanzador (sin carreras con los topes). */
  enqueue<T>(fn: () => Promise<T>): Promise<T>;
  /** Firma por defecto de un juez MCP sin `group.by`. */
  externalSignature: string;
  /** Avisa a las esperas de `status` de que algo cambió sin evento del runner. */
  poke(): void;
  /** true si al grupo aún le quedan variaciones por lanzar (una a una, spec 065): el juez espera. */
  pending?(groupId: string): boolean;
}

export interface VariantsFlow {
  /** Arma el juez automático (una vez) de un grupo recién lanzado con `variant.judge`. */
  watch(groupId: string): void;
  /** Vuelve a mirar el juez automático pendiente (una a una terminó o se cortó sin más eventos de hilos). */
  recheck(groupId: string): void;
  judge(groupId: string, origin: Origin): Promise<{ threadId: string }>;
  pick(groupId: string, zoneId: string, action: PickAction, origin: Origin, signer: string): Promise<PickResult>;
  judgeOf(groupId: string): ChatThread | undefined;
  /** true con el juez trabajando o a punto de lanzarse (automático en cola). */
  busy(groupId: string): boolean;
  status(groupId: string): VariantsStatus | undefined;
  dispose(): void;
}

export function createVariantsFlow(deps: VariantsFlowDeps): VariantsFlow {
  const { runner } = deps;
  /** Grupos con juez automático pendiente (se quita al primer intento: «una vez»). */
  const auto = new Set<string>();
  /** Grupos con el juez automático en cola o lanzándose. */
  const inflight = new Set<string>();

  const judgeOf = (groupId: string) => [...runner.threads.values()].find((t) => t.judge?.groupId === groupId && !t.judge.lead);

  const variantGroup = (groupId: string, origin?: Origin) => {
    const members = deps.ownGroup(groupId, origin);
    const first = members[0]!.group!;
    if (first.mode !== "variants" || !first.variant) throw new Error(NOT_VARIANTS);
    return { members, first, info: first.variant };
  };

  async function doJudge(groupId: string, origin: Origin): Promise<{ threadId: string }> {
    const { members, first, info } = variantGroup(groupId, origin);
    if (members.some((t) => t.status === "running")) throw new Error(WAIT_MEMBERS);
    const existing = judgeOf(groupId);
    if (existing?.status === "running") throw new Error(JUDGING);
    const done = members.filter((t) => runState(t) === "done");
    if (done.length < MIN_JUDGED_VARIANTS) throw new Error(FEW_DONE);
    if (origin === "mcp") {
      const live = deps.liveMcpGroup(groupId);
      if (live) throw new Error(`Ya hay un grupo lanzado por un agente externo trabajando (${live}); espera o detenlo con jav_stop_agents.`);
    }
    // El juez usa el proveedor y los ajustes del agente 0 (sin plan); desde el MCP, 1 USD por turno.
    const lead = members[0]!;
    const raw = origin === "mcp" ? { ...(lead.settings ?? {}), budgetUsd: null } : lead.settings;
    const settings = deps.settingsFor(lead.provider, raw, origin);
    const asked = members[0]!.items.find((i) => i.kind === "user")?.text ?? "";
    const task = asked === variantTask(info.sourceName) ? "" : asked;
    const prompt = judgeBrief({
      sourceId: info.sourceId,
      sourceName: info.sourceName,
      variants: done.map((t) => ({ name: t.agentName ?? "", zone: { zoneId: t.group!.zoneId, name: t.group!.zoneName ?? t.agentName ?? "" }, direction: t.group!.direction ?? "" })),
      task,
    });
    const deadline = origin === "mcp" ? new Date(deps.now() + MCP_AGENT_MINUTES * 60_000).toISOString() : undefined;
    const link: JudgeLink = { groupId, origin, ...(origin === "mcp" ? { by: first.by ?? deps.externalSignature, deadline } : {}) };
    const reserved = existing ? [] : runner.reserveNames(1, undefined);
    if (!existing && reserved.length !== 1) {
      runner.releaseNames(reserved);
      throw new Error("no hay nombres libres para el Crítico");
    }
    const name = existing?.agentName ?? reserved[0]!;
    let thread: ChatThread;
    try {
      thread = await runner.sendJudge({ provider: lead.provider, settings, prompt: JUDGE_VISIBLE }, link, name, prompt);
    } catch (err) {
      runner.releaseNames(reserved);
      throw err;
    }
    if (origin === "mcp" && thread.status === "running") deps.armDeadline(thread.id, groupId);
    return { threadId: thread.id };
  }

  /** Nadie del grupo (miembros ni juez) puede estar trabajando al elegir. */
  const assertIdle = (groupId: string, members: readonly ChatThread[]) => {
    if (members.some((t) => t.status === "running")) throw new Error(WAIT_MEMBERS);
    if (judgeOf(groupId)?.status === "running") throw new Error(JUDGING_WAIT);
  };

  async function doPick(groupId: string, zoneId: string, action: PickAction, origin: Origin, signer: string): Promise<PickResult> {
    const { members, info } = variantGroup(groupId, origin);
    if (!isPickAction(action)) throw new Error("Acción desconocida: usa archivar o borrar");
    assertIdle(groupId, members);
    const chosen = members.find((t) => t.group!.zoneId === zoneId);
    if (!chosen) throw new Error(NOT_MEMBER);
    const group = chosen.group!;
    if (group.docId !== deps.store.active) throw new Error(PICK_NOT_ACTIVE);
    const doc = await deps.store.get(group.docId);
    // Durante la espera alguien pudo volver a trabajar (un mensaje nuevo a una variante, el Crítico a mano por WS):
    // se vuelve a mirar justo antes del lote, sobre los hilos de ahora.
    assertIdle(groupId, [...runner.threads.values()].filter((t) => t.group?.id === groupId));
    // Los ids salen de los hilos, nunca del cliente (que solo dice cuál de los miembros eligió).
    const plan = planPickDetailed({ doc, info, chosenId: zoneId, otherIds: members.filter((t) => t !== chosen).map((t) => t.group!.zoneId), action });
    if (plan.ops.length) {
      const label = group.zoneName ?? chosen.agentName ?? zoneId;
      await deps.batch({ docId: group.docId, ops: plan.ops, intent: `Usar la variante «${label}»`, agent: signer });
    }
    runner.markPicked(groupId, { zoneId, action, at: new Date(deps.now()).toISOString() });
    return { threadId: chosen.id, zoneId, action, archived: plan.archived, deleted: plan.deleted };
  }

  // Juez automático: al quedar ningún miembro trabajando, con ≥ 2 terminadas y sin juez todavía. Si no cabe por
  // el tope (u otro motivo), no se reintenta: la barra ofrece «Puntuar».
  const check = (groupId: string) => {
    if (!auto.has(groupId) || deps.pending?.(groupId)) return;
    const members = [...runner.threads.values()].filter((t) => t.group?.id === groupId);
    if (members.some((t) => t.status === "running")) return;
    auto.delete(groupId);
    const origin = members[0]?.group?.origin;
    if (!origin || members.filter((t) => runState(t) === "done").length < MIN_JUDGED_VARIANTS || judgeOf(groupId)) return;
    inflight.add(groupId);
    deps
      .enqueue(() => doJudge(groupId, origin))
      .catch(() => undefined)
      .finally(() => {
        inflight.delete(groupId);
        deps.poke();
      });
  };
  const onThread = (thread: ChatThread) => {
    const groupId = thread.group?.id;
    if (groupId && thread.status !== "running") check(groupId);
  };
  runner.on("thread", onThread);

  return {
    watch(groupId) {
      auto.add(groupId);
      // Se arma tras lanzar a todos (antes, el primero en terminar vería un grupo a medias). Si ya terminaron
      // todos mientras tanto, no queda ningún evento por llegar: se mira ahora.
      check(groupId);
    },
    recheck: (groupId) => check(groupId),
    judge: (groupId, origin) => deps.enqueue(() => doJudge(groupId, origin)),
    pick: (groupId, zoneId, action, origin, signer) => deps.enqueue(() => doPick(groupId, zoneId, action, origin, signer)),
    judgeOf,
    busy: (groupId) => inflight.has(groupId) || judgeOf(groupId)?.status === "running",
    status(groupId) {
      const members = [...runner.threads.values()].filter((t) => t.group?.id === groupId).sort((a, b) => a.group!.index - b.group!.index);
      const info = members[0]?.group?.variant;
      if (!info || members[0]!.group!.mode !== "variants") return undefined;
      const out: VariantsStatus = { sourceId: info.sourceId, ...(info.picked ? { picked: { ...info.picked } } : {}) };
      const j = judgeOf(groupId);
      if (j) {
        const state = runState(j);
        // Trabajando, su texto está a medias: sin notas hasta que termine.
        const judgement = state === "running" ? null : parseJudgement(lastAssistant(j, "critic"), members.map((t) => t.agentName ?? ""));
        out.judge = { threadId: j.id, status: state, recommended: judgement?.recommended ?? null, scores: judgement?.scores ?? [] };
      }
      return out;
    },
    dispose() {
      auto.clear();
      inflight.clear();
      runner.off("thread", onThread);
    },
  };
}
