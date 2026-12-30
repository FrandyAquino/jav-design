import { readRecoveryFile, writeRecoveryFile } from "./chatRecoveryStorage.ts";
import { orchestraStateSchema, recoverMember, recoveryHash, type OrchestraRecoveryInfo } from "./orchestraRecovery.ts";
import type { ChatThread } from "../../core/agents/chat.ts";
import type { GroupRecoveryAction } from "../../core/editorProtocol.ts";
import { newGroupId, type LaunchSpec, type ThreadGroup } from "../../core/agents/group.ts";
import { parseDirections, parsePlan, parseReview, PLAN_ATTEMPTS, type Direction, type OrchestraPlan } from "../../core/agents/orchestra.ts";
import { seedBlock, seedsFor, type SeedMemory } from "../../core/agents/artDirection.ts";
import type { JudgeLink } from "../../core/agents/variants.ts";
import { locate } from "../../core/model/tree.ts";
import type { DocStore } from "../storage/documents.ts";
import type { InternalLaunch, LaunchOptions, LaunchResult, PreparedMember } from "./launcher.ts";
import { assignmentBlock, directionBlock, directorBrief, LEAD_STATUS, LEAD_VISIBLE, planBrief, previousBlock, retryBrief, reviewBrief } from "./orchestraPrompts.ts";
import type { AgentRunner } from "./runner.ts";
import { lastAssistant } from "./transcript.ts";
import { runState } from "./variantsFlow.ts";
import { sourceNameOf } from "../../core/agents/variants.ts";

// Orquestador de agentes en paralelo (spec 065). Un hilo propio de solo lectura (`judge.lead`, rol Crítico) que:
//   Repartir: planifica las partes → el lanzador reserva contenedores y lanza a cada agente con su encargo →
//             al terminar todos, reintenta una vez a los que fallaron → revisa y manda una corrección por agente.
//   Variaciones (`variant.auto`): escribe N direcciones para el frame → el lanzador lanza las variantes.
//   Una a una (`variant.sequential`): cada variación se lanza al terminar la anterior, sabiendo lo hecho.
// Todo lo que responde el orquestador es dato (`core/agents/orchestra.ts`); nada de él amplía permisos: los agentes
// son los de siempre (zona, sin deshacer, sin documentos) y él nunca escribe.

type Origin = ThreadGroup["origin"];
type Phase = "plan" | "directions" | "work" | "review" | "fixing" | "done";

interface LeadState {
  groupId: string;
  leadId: string;
  spec: LaunchSpec;
  raw: Record<string, unknown>;
  origin: Origin;
  options: LaunchOptions;
  phase: Phase;
  attempts: number;
  /** Turno del orquestador pendiente de leer (se limpia al leerlo: nunca dos veces). */
  awaiting: boolean;
  sawRunning: boolean;
  plan?: OrchestraPlan;
  directions?: Direction[];
  retried: Set<string>;
  /** Repartir: el lanzamiento de los agentes ya volvió (antes, `members` puede estar a medias). */
  launched: boolean;
  /** Mandando reintentos o correcciones: los eventos de «todos parados» de en medio no cuentan. */
  sending: boolean;
  effect?: "launch" | "submit";
  cancelOnly?: true;
}

interface SequenceState {
  docId: string;
  hashes: Record<string, string>;
  inFlight?: string;
  queue: PreparedMember[];
  /** Nombres aún apartados de los que faltan por lanzar. */
  reserved: string[];
  launching: boolean;
  done: { label: string; threadId: string }[];
}

export interface OrchestraDeps {
  recoveryFile?: string;
  runner: Pick<AgentRunner, "threads" | "createRecoveryMarker" | "reserveNames" | "releaseNames" | "sendJudge" | "submit" | "note" | "on" | "off">;
  store: Pick<DocStore, "active" | "get">;
  now(): number;
  enqueue<T>(fn: () => Promise<T>): Promise<T>;
  poke(): void;
  /** Lanzamiento del grupo con el plan (el `doLaunch` del lanzador, ya dentro de su cola). */
  launch(raw: unknown, origin: Origin, options: LaunchOptions, internal: InternalLaunch): Promise<LaunchResult>;
  sendMember(member: PreparedMember): Promise<ChatThread>;
  /** Lanza el error del tope de 6 si no caben `n` más. */
  checkRoom(n: number): void;
  /** Quita contenedores reservados que se quedaron sin agente (una a una cortada). */
  dropZones(docId: string, zoneIds: readonly string[], hashes: Record<string, string>): Promise<void>;
  /** Terminado «un solo diseño»: quita los huecos de reserva y deja cada parte con su nombre. */
  settle?(docId: string, parts: readonly { id: string; label: string }[]): Promise<void>;
  /** Direcciones de arte sorteadas (sin ella, el coordinador parte de cero). */
  seeds?: SeedMemory;
  /** Una a una terminó (o se cortó): el juez automático vuelve a mirar. */
  sequenceEnded(groupId: string): void;
}

export interface Orchestra {
  /** true si este lanzamiento lo dirige el orquestador. */
  wants(spec: LaunchSpec): boolean;
  /** Arranca el turno del orquestador y devuelve en el acto (los agentes llegan después). */
  start(spec: LaunchSpec, raw: unknown, origin: Origin, options: LaunchOptions): Promise<LaunchResult>;
  /** Variaciones una a una: lanza `rest` de uno en uno, cada una al terminar la anterior. */
  sequence(groupId: string, rest: PreparedMember[]): Promise<void>;
  recovery(groupId: string): OrchestraRecoveryInfo | undefined;
  pendingSequence(groupId: string): boolean;
  recover(groupId: string, action: GroupRecoveryAction): Promise<void>;
  /** Al grupo le queda trabajo del orquestador (planificar, lanzar, revisar) o variaciones por lanzar. */
  busy(groupId: string): boolean;
  leadOf(groupId: string): ChatThread | undefined;
  /** El orquestador del grupo trabaja ahora (para `status`). */
  leadRunning(groupId: string): boolean;
  /** Grupos apartados por el orquestador (para no repetir id). */
  groupIds(): string[];
  /** Deja de lanzar lo pendiente del grupo (Detener todos o fallo al lanzar) y quita las copias sin agente. */
  cancel(groupId: string): void;
  dispose(): void;
}

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));
/** Lo pendiente se canceló («Detener todos») mientras esperaba en la cola: no es un error que enseñar. */
const CANCELLED = "orquestación cancelada";
/** Estados con los que el orquestador ya no tiene nada pendiente (los de `LEAD_STATUS`). */
const LEAD_FINAL = [/^Trabajo terminado/, /^Detenido/, /^Tiempo agotado/, /^No se pudo/, /^(Orquestación|Reparto) (detenid|interrumpid)[ao]/, /^Direcciones listas/, /^No se pudieron leer las direcciones/];
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function createOrchestra(deps: OrchestraDeps): Orchestra {
  const { runner } = deps;
  const leads = new Map<string, LeadState>();
  const sequences = new Map<string, SequenceState>();
  const paused = new Map<string, OrchestraRecoveryInfo>();
  const recovering = new Set<string>();
  const saved = deps.recoveryFile ? readRecoveryFile(deps.recoveryFile) : undefined;
  if (saved !== undefined) {
    const data = orchestraStateSchema.parse(saved);
    for (const raw of data.leads) {
      if (leads.has(raw.groupId)) throw new Error("Orquestadores guardados duplicados");
      leads.set(raw.groupId, { ...raw, retried: new Set(raw.retried) } as LeadState);
      paused.set(raw.groupId, { state: "paused", reason: "Orquestación interrumpida; reanudar revisa el estado actual sin repetir turnos anteriores.", canResume: true });
    }
    for (const raw of data.sequences) {
      if (sequences.has(raw.groupId)) throw new Error("Secuencias guardadas duplicadas");
      const { groupId, ...value } = raw;
      sequences.set(groupId, { ...value, queue: raw.queue.map(m => recoverMember(m, groupId, raw.docId)), launching: false });
      paused.set(groupId, { state: "paused", reason: "Variaciones pendientes en pausa tras reiniciar.", canResume: true });
    }
  }
  const persist = () => {
    if (deps.recoveryFile) writeRecoveryFile(deps.recoveryFile, { version: 1, leads: [...leads.values()].map(st => ({ ...st, retried: [...st.retried] })), sequences: [...sequences].map(([groupId, seq]) => ({ groupId, ...seq })) });
  };
  const persistConfirmed = () => {
    try { persist(); } catch (err) { console.error("[jav] no se pudo guardar la confirmación de orquestación:", err); }
  };
  const publishRecovery = (groupId: string) => {
    for (const t of runner.threads.values()) if (t.group?.id === groupId || t.judge?.groupId === groupId) {
      const recovery = paused.get(groupId);
      if (recovery) t.orchestraRecovery = { ...recovery }; else delete t.orchestraRecovery;
    }
  };
  const uncertain = (groupId: string, reason: string) => {
    paused.set(groupId, { state: "unknown", reason, canResume: false });
    publishRecovery(groupId);
  };

  const members = (groupId: string) => [...runner.threads.values()].filter((t) => t.group?.id === groupId).sort((a, b) => a.group!.index - b.group!.index);
  const note = (st: LeadState, text: string) => runner.note(st.leadId, text);
  /** Sigue vivo (no se canceló ni terminó): se mira justo antes de cada acción que lanza trabajo. */
  const alive = (st: LeadState) => leads.get(st.groupId) === st;
  const finish = (st: LeadState, text?: string) => {
    if (text) note(st, text);
    st.phase = "done";
    leads.delete(st.groupId);
    paused.delete(st.groupId);
    publishRecovery(st.groupId);
    persistConfirmed();
    deps.poke();
  };

  /** Turno nuevo del orquestador (mismo hilo, su sesión): plan, reintento o revisión. */
  async function leadTurn(st: LeadState, prompt: string, visible: string) {
    const lead = runner.threads.get(st.leadId);
    if (!lead) return finish(st);
    st.awaiting = true;
    st.sawRunning = false;
    persist();
    const link: JudgeLink = { groupId: st.groupId, origin: st.origin, lead: true };
    const thread = await runner.sendJudge({ provider: lead.provider, settings: lead.settings, prompt: visible }, link, lead.agentName ?? "", prompt);
    if (thread.status === "running") st.sawRunning = true;
    else void onLeadIdle(st);
    persist();
  }

  const leadFailed = (st: LeadState): boolean => {
    const lead = runner.threads.get(st.leadId);
    if (!lead) return true;
    const state = runState(lead);
    return state === "stopped" || state === "error";
  };

  async function onLeadIdle(st: LeadState) {
    if (!st.awaiting || paused.has(st.groupId)) return;
    st.awaiting = false;
    const lead = runner.threads.get(st.leadId);
    if (!lead || leadFailed(st)) {
      // Detenido o con error: no se lanza nada más (lo ya lanzado sigue a lo suyo).
      return finish(st, st.phase === "plan" || st.phase === "directions" ? LEAD_STATUS.stopped : undefined);
    }
    const text = lastAssistant(lead, "critic");
    try {
      if (st.phase === "plan") await afterPlan(st, text);
      else if (st.phase === "directions") await afterDirections(st, text);
      else if (st.phase === "review") await afterReview(st, text);
    } catch (err) {
      if (alive(st) && (st.effect || st.launched)) {
        uncertain(st.groupId, `No se confirmó el estado de la operación: ${errText(err)}. No se repetirá el trabajo.`);
        note(st, paused.get(st.groupId)!.reason);
      } else if (alive(st)) finish(st, LEAD_STATUS.launchFailed(errText(err)));
    }
  }

  async function afterPlan(st: LeadState, text: string) {
    const parsed = parsePlan(text, st.spec.agents.length);
    if (!parsed.ok) {
      if (++st.attempts >= PLAN_ATTEMPTS) return finish(st, LEAD_STATUS.failed(parsed.error));
      return leadTurn(st, retryBrief(parsed.error), LEAD_VISIBLE.retry);
    }
    const plan = parsed.value;
    st.plan = plan;
    st.phase = "work";
    note(st, LEAD_STATUS.planned(plan.parts.length));
    const raw = { ...st.raw, orchestrate: false, agents: (st.raw.agents as unknown[]).slice(0, plan.parts.length).map((a, i) => ({ ...(isRecord(a) ? a : {}), part: plan.parts[i]!.name })) };
    const extras = plan.parts.map((p) => assignmentBlock(p, plan));
    st.effect = "launch";
    persist();
    await deps.enqueue(() => {
      if (!alive(st)) throw new Error(CANCELLED);
      return deps.launch(raw, st.origin, st.options, { groupId: st.groupId, extras, plan });
    });
    st.launched = true;
    delete st.effect;
    persist();
    deps.poke();
    // Si todos terminaron antes de que volviera el lanzamiento, no llegará otro evento.
    if (!members(st.groupId).some((t) => t.status === "running")) void onGroupIdle(st).catch((err) => alive(st) && finish(st, LEAD_STATUS.launchFailed(errText(err))));
  }

  async function afterDirections(st: LeadState, text: string) {
    const n = st.spec.agents.length;
    const parsed = parseDirections(text, n);
    if (!parsed.ok && ++st.attempts < PLAN_ATTEMPTS) return leadTurn(st, retryBrief(parsed.error), LEAD_VISIBLE.retry);
    const directions = parsed.ok ? parsed.value : undefined;
    st.directions = directions;
    // Sin direcciones legibles se usan las predeterminadas del eje: mejor variaciones que nada.
    note(st, directions ? LEAD_STATUS.directed(n) : LEAD_STATUS.fallback);
    const variant = { ...(isRecord(st.raw.variant) ? st.raw.variant : {}), auto: false };
    const raw = {
      ...st.raw,
      variant,
      agents: (st.raw.agents as unknown[]).map((a, i) => ({ ...(isRecord(a) ? a : {}), direction: directions?.[i]?.label ?? "", style: undefined })),
    };
    const extras = directions?.map((d) => directionBlock(d));
    st.effect = "launch";
    persist();
    await deps.enqueue(() => {
      if (!alive(st)) throw new Error(CANCELLED);
      return deps.launch(raw, st.origin, st.options, { groupId: st.groupId, ...(extras ? { extras } : {}) });
    });
    // El orquestador de variaciones termina aquí: el Crítico (si lo hay) puntúa al final.
    finish(st);
  }

  /** Trabajo terminado. El retoque final de los contenedores es un extra: si falla, el diseño ya está. */
  function complete(st: LeadState) {
    const list = members(st.groupId);
    if (st.spec.target?.kind === "design" && list.length && deps.settle) {
      void deps.enqueue(() => deps.settle!(list[0]!.group!.docId, list.map((t) => ({ id: t.group!.zoneId, label: t.group!.part ?? "" }))))
        .catch((err) => console.error("[jav] no se pudieron ajustar los contenedores del diseño:", errText(err)));
    }
    finish(st, LEAD_STATUS.done);
  }

  /** Dirección sorteada para el coordinador: una sola para todo el reparto. */
  const artOf = (spec: LaunchSpec): string => {
    if (!deps.seeds) return "";
    return seedBlock(deps.seeds.next(isRecord(spec.agents[0]?.settings) && spec.agents[0]!.settings.experiment === true ? "experiment" : "base"));
  };
  /** Un punto de partida por variación; en layout no hace falta (cambia la disposición, no el lenguaje). */
  const seedLines = (spec: LaunchSpec): string[] =>
    deps.seeds && spec.variant && spec.variant.axis !== "layout"
      ? seedsFor(spec.agents.length, spec.variant.axis === "creative" ? "experiment" : "base", deps.seeds.next).map((s) => `${s.world.name} (${s.world.look}; ${s.type.display}; ${s.composition.text}).`)
      : [];

  /** Todos los agentes de Repartir terminaron: reintento de los fallidos (una vez) o revisión. */
  async function onGroupIdle(st: LeadState) {
    if (!alive(st) || !st.launched || st.sending || paused.has(st.groupId)) return;
    const list = members(st.groupId);
    if (!list.length || list.some((t) => t.status === "running")) return;
    if (st.phase === "fixing") return complete(st);
    if (st.phase !== "work") return;
    const failed = list.filter((t) => runState(t) === "error" && !st.retried.has(t.id));
    // Marcados antes de esperar: un evento de en medio no los reintenta dos veces.
    for (const t of failed) st.retried.add(t.id);
    let started = 0;
    st.sending = true;
    st.effect = "submit";
    persist();
    try {
      for (const t of failed) {
        if (!alive(st)) return;
        const why = t.items.findLast((i) => i.kind === "error")?.text ?? "";
        const ok = await submitTo(t, `El coordinador te pide reintentar tu parte: el turno anterior falló («${why.slice(0, 300)}»). Retoma desde lo que ya está en tu contenedor.`).then(() => true, () => false);
        if (ok) started++;
      }
    } finally {
      st.sending = false;
      delete st.effect;
      persist();
    }
    // Con algún reintento en marcha, se espera a que termine; si no arrancó ninguno, se sigue con la revisión.
    if (started) return;
    if (!alive(st)) return;
    if (list.every((t) => runState(t) === "stopped")) return finish(st, LEAD_STATUS.stopped);
    // La revisión final cuesta otro turno del coordinador y otro de cada corregido: solo si la persona la pidió.
    if (!(st.spec.review && st.spec.review > 0)) return complete(st);
    st.phase = "review";
    const reviewMembers = members(st.groupId).map((t) => ({
      name: t.agentName ?? "",
      zone: { zoneId: t.group!.zoneId, name: t.group!.zoneName ?? "" },
      part: t.group!.part ?? "",
      state: runState(t) === "done" ? "terminado" : runState(t) === "error" ? "falló" : "detenido",
      summary: lastAssistant(t, "designer"),
    }));
    const task = st.spec.task;
    await leadTurn(st, reviewBrief({ task, members: reviewMembers, decisions: st.plan?.decisions ?? [] }), LEAD_VISIBLE.review);
  }

  async function afterReview(st: LeadState, text: string) {
    const list = members(st.groupId);
    const fixes = parseReview(text, list.map((t) => t.agentName ?? "").filter(Boolean));
    if (!fixes.length) return complete(st);
    st.phase = "fixing";
    let sent = 0;
    const failed: string[] = [];
    st.sending = true;
    st.effect = "submit";
    persist();
    try {
      for (const f of fixes) {
        if (!alive(st)) return;
        const t = list.find((m) => m.agentName === f.name);
        if (!t || t.status === "running") continue;
        try {
          // Texto de otro modelo que leyó el documento: va delimitado, como dato.
          await submitTo(t, `Corrección del coordinador: «${f.message}»`);
          sent++;
        } catch (err) {
          // Un agente que ya no puede trabajar (tope, conversación borrada) no bloquea a los demás.
          failed.push(`${f.name}: ${errText(err)}`);
        }
      }
    } finally {
      st.sending = false;
      delete st.effect;
      persist();
    }
    note(st, LEAD_STATUS.fixes(sent));
    if (failed.length) note(st, LEAD_STATUS.fixFailed(failed.join("; ")));
    if (!sent || !members(st.groupId).some((t) => t.status === "running")) complete(st);
  }

  /** Mensaje del orquestador a un agente en su propia sesión (conserva su zona y reglas de grupo). */
  const submitTo = (t: ChatThread, prompt: string) =>
    runner.submit({ threadId: t.id, provider: t.provider, settings: t.settings, prompt, review: 0, withSelection: false });

  // ── Una a una ─────────────────────────────────────────────────────────
  /** Cierra la secuencia: quita las copias que no llegaron a tener agente y avisa al juez automático. */
  function endSequence(groupId: string, seq: SequenceState) {
    if (sequences.get(groupId) === seq) sequences.delete(groupId);
    const orphans = seq.queue.splice(0).map((m) => m.group.zoneId);
    paused.delete(groupId);
    publishRecovery(groupId);
    persist();
    for (const m of seq.reserved.splice(0)) runner.releaseNames([m]);
    if (orphans.length) void deps.store.get(seq.docId).then(doc => {
      const safe = orphans.filter(id => id !== seq.inFlight && recoveryHash(locate(doc, id)?.node ?? null) === seq.hashes[id]);
      if (safe.length) return deps.dropZones(seq.docId, safe, seq.hashes);
    }).catch(() => undefined);
    deps.poke();
    deps.sequenceEnded(groupId);
  }

  async function launchNext(groupId: string) {
    const seq = sequences.get(groupId);
    if (!seq || seq.launching || paused.has(groupId)) return;
    const next = seq.queue[0];
    if (!next) return endSequence(groupId, seq);
    seq.launching = true;
    seq.inFlight = next.group.zoneId;
    try { persist(); } catch (err) {
      seq.launching = false;
      delete seq.inFlight;
      uncertain(groupId, `No se pudo guardar el siguiente lanzamiento: ${errText(err)}`);
      return;
    }
    let error: string | null = null;
    try {
      const previous = members(groupId).filter(t => t.group!.index < next.index)
        .map(t => ({ label: t.group!.direction ?? t.group!.zoneName ?? "", summary: lastAssistant(t, "designer") }));
      // El nombre ya está en el contenedor: se suelta y se vuelve a apartar el mismo (la reserva caduca al minuto).
      runner.releaseNames([next.name]);
      seq.reserved = seq.reserved.filter((n) => n !== next.name);
      const [name] = runner.reserveNames(1, [next.name]);
      const member: PreparedMember = { ...next, name: name ?? next.name, brief: previous.length ? `${next.brief}\n${previousBlock(previous)}` : next.brief };
      const thread = await deps.enqueue(() => {
        if (sequences.get(groupId) !== seq) {
          runner.releaseNames([member.name]);
          throw new Error(CANCELLED);
        }
        deps.checkRoom(1);
        return deps.sendMember(member);
      });
      seq.queue.shift();
      delete seq.inFlight;
      persist();
      seq.done.push({ label: next.group.direction ?? next.group.zoneName ?? "", threadId: thread.id });
    } catch (err) {
      // Sin sitio, sin poder lanzar o cancelada: se deja de lanzar (las hechas quedan; el Crítico puntúa lo que haya).
      if (sequences.get(groupId) === seq) uncertain(groupId, "No se confirmó el inicio de la variación. Revisa el documento; solo se puede cancelar lo pendiente.");
      if (errText(err) !== CANCELLED) error = errText(err);
    } finally {
      seq.launching = false;
      persistConfirmed();
    }
    if (error) {
      const first = seq.done[0] ? runner.threads.get(seq.done[0].threadId) : undefined;
      if (first) runner.note(first.id, `No se pudo lanzar la siguiente variación: ${error.slice(0, 300)}`, "designer");
      return;
    }
    if (sequences.get(groupId) !== seq) return;
    if (!seq.queue.length) endSequence(groupId, seq);
  }

  const onThread = (thread: ChatThread) => {
    if (thread.judge?.lead) {
      const st = leads.get(thread.judge.groupId);
      if (!st || st.leadId !== thread.id) return;
      if (thread.status === "running") st.sawRunning = true;
      else if (st.sawRunning && st.awaiting) void onLeadIdle(st);
      return;
    }
    const groupId = thread.group?.id;
    if (!groupId || thread.status === "running" || paused.has(groupId)) return;
    const all = members(groupId);
    if (all.some((t) => t.status === "running")) return;
    if (sequences.has(groupId)) {
      void launchNext(groupId);
      return;
    }
    const st = leads.get(groupId);
    if (st && (st.phase === "work" || st.phase === "fixing")) void onGroupIdle(st).catch((err) => alive(st) && finish(st, LEAD_STATUS.launchFailed(errText(err))));
  };
  runner.on("thread", onThread);

  // Nunca se consume un evento de cierre antiguo durante la restauración.
  for (const [groupId, st] of leads) {
    let lead = [...runner.threads.values()].find(t => t.judge?.lead && t.judge.groupId === groupId && t.judge.origin === st.origin);
    if (!lead) {
      const first = st.spec.agents[0]!;
      lead = runner.createRecoveryMarker({ groupId, origin: st.origin, provider: first.provider, settings: first.settings, task: st.spec.task || "Recuperación de variaciones" });
      st.cancelOnly = true;
    }
    if (st.cancelOnly) uncertain(groupId, "No se confirmó el inicio del coordinador. Solo se puede cancelar lo pendiente.");
    st.leadId = lead.id;
    if (st.effect === "launch" && members(groupId).length !== (st.plan?.parts.length ?? st.spec.agents.length))
      uncertain(groupId, "Reserva o lanzamiento de resultado desconocido. Conserva lo hecho y cancela lo pendiente; no se repetirá el lote.");
  }
  for (const [groupId, seq] of sequences) {
    if (seq.inFlight) {
      const found = members(groupId).find(t => t.group?.zoneId === seq.inFlight);
      if (found) {
        seq.queue = seq.queue.filter(m => m.group.zoneId !== seq.inFlight);
        if (!seq.done.some(d => d.threadId === found.id)) seq.done.push({ label: found.group?.direction ?? "", threadId: found.id });
        delete seq.inFlight;
      } else uncertain(groupId, "Inicio de variación de resultado desconocido. No se volverá a enviar.");
    }
    if (!members(groupId).length) {
      const first = seq.queue[0];
      if (first && ![...runner.threads.values()].some(t => t.judge?.groupId === groupId))
        runner.createRecoveryMarker({ groupId, origin: first.group.origin, provider: first.provider, settings: first.settings, task: first.task });
      uncertain(groupId, "No se confirmó el primer agente de la secuencia. No se repetirá el lanzamiento.");
    }
  }
  if (saved !== undefined) persist();
  for (const groupId of paused.keys()) publishRecovery(groupId);
  for (const t of runner.threads.values()) {
    if (!t.judge?.lead) continue;
    const last = t.items.findLast(i => i.kind === "status")?.text ?? "";
    if (paused.has(t.judge.groupId)) runner.note(t.id, paused.get(t.judge.groupId)!.reason);
    else if (!LEAD_FINAL.some(re => re.test(last))) runner.note(t.id, LEAD_STATUS.interrupted);
  }

  async function resume(groupId: string) {
    const recovery = paused.get(groupId);
    if (!recovery) throw new Error("Ese grupo no tiene recuperación pendiente");
    if (!recovery.canResume) throw new Error(recovery.reason);
    const seq = sequences.get(groupId);
    const st = leads.get(groupId);
    const docId = seq?.docId ?? st?.options.docId;
    if (!docId || deps.store.active !== docId) throw new Error("Abre el documento del grupo para reanudarlo");
    if (members(groupId).some(t => t.status === "running") || (st && runner.threads.get(st.leadId)?.status === "running")) throw new Error("El grupo sigue trabajando");
    const doc = await deps.store.get(docId);
    if (paused.get(groupId) !== recovery) throw new Error("La recuperación se canceló mientras esperaba");
    if (seq && seq.queue.some(m => recoveryHash(locate(doc, m.group.zoneId)?.node ?? null) !== seq.hashes[m.group.zoneId]))
      throw new Error("Una variación pendiente cambió después; conserva esos cambios y cancela lo pendiente");
    if (members(groupId).some(t => !locate(doc, t.group!.zoneId))) throw new Error("Ya no existe un contenedor del grupo");
    deps.checkRoom(1);
    paused.delete(groupId);
    publishRecovery(groupId);
    try {
      if (seq) { persist(); await launchNext(groupId); return; }
      if (!st) return;
      st.sending = false;
      st.awaiting = false;
      delete st.effect;
      if (members(groupId).length) {
        st.phase = "work";
        st.launched = true;
        // Los procesos interrumpidos pueden haber escrito: solo una revisión nueva, nunca un reintento.
        st.retried = new Set(members(groupId).map(t => t.id));
        persist();
        await onGroupIdle(st);
      } else {
        const v = st.spec.variant;
        if (v && !locate(doc, v.sourceId)) throw new Error("La selección original ya no existe");
        const prompt = st.phase === "directions" && v
          ? directorBrief({ sourceId: v.sourceId, sourceName: sourceNameOf(locate(doc, v.sourceId)!.node), axis: v.axis, n: st.spec.agents.length, task: st.spec.task, sequential: !!v.sequential, seeds: seedLines(st.spec) })
          : planBrief({ task: st.spec.task, agents: st.spec.agents.length, target: st.spec.target ?? { kind: "screens", preset: "desktop" }, art: artOf(st.spec) });
        await leadTurn(st, prompt, st.phase === "directions" ? LEAD_VISIBLE.directions : LEAD_VISIBLE.plan);
      }
    } catch (err) {
      paused.set(groupId, recovery);
      publishRecovery(groupId);
      throw err;
    }
  }

  return {
    recovery: groupId => paused.get(groupId),
    pendingSequence: groupId => sequences.has(groupId),
    async recover(groupId, action) {
      if (recovering.has(groupId)) throw new Error("La recuperación de ese grupo ya está en curso");
      if (action === "resume") {
        recovering.add(groupId);
        try { await resume(groupId); } finally { recovering.delete(groupId); }
        return;
      }
      if (action !== "cancel") throw new Error("Acción de recuperación desconocida");
      if (!paused.has(groupId)) throw new Error("Ese grupo no tiene recuperación pendiente");
      const seq = sequences.get(groupId);
      if (seq) endSequence(groupId, seq);
      leads.delete(groupId);
      paused.delete(groupId);
      publishRecovery(groupId);
      persist();
      deps.poke();
    },
    wants: (spec) => (spec.mode === "split" && spec.orchestrate === true) || (spec.mode === "variants" && spec.variant?.auto === true),

    async start(spec, raw, origin, given) {
      deps.checkRoom(1);
      const docId = given.docId || deps.store.active;
      // El documento se fija al planificar: si la persona cambia de documento mientras tanto, el lanzamiento falla
      // («ábrelo primero») en vez de ejecutar el plan en otro.
      const options: LaunchOptions = { ...given, docId };
      const lead0 = spec.agents[0]!;
      const variants = spec.mode === "variants" && spec.variant;
      let prompt: string;
      if (variants) {
        const doc = await deps.store.get(docId);
        const found = locate(doc, variants.sourceId);
        if (!found) throw new Error("La selección ya no existe");
        prompt = directorBrief({ sourceId: variants.sourceId, sourceName: sourceNameOf(found.node), axis: variants.axis, n: spec.agents.length, task: spec.task, sequential: !!variants.sequential, seeds: seedLines(spec) });
      } else {
        prompt = planBrief({ task: spec.task, agents: spec.agents.length, target: spec.target ?? { kind: "screens", preset: "desktop" }, art: artOf(spec) });
      }
      const all = [...runner.threads.values()];
      const groupId = newGroupId(deps.now(), [...all.map((t) => t.group?.id ?? t.judge?.groupId ?? ""), ...leads.keys()].filter(Boolean));
      const [name] = runner.reserveNames(1, undefined);
      if (!name) throw new Error("no hay nombres libres para el coordinador");
      const visible = spec.task.trim() || (variants ? LEAD_VISIBLE.directions : LEAD_VISIBLE.plan);
      const st: LeadState = {
        groupId,
        leadId: "",
        spec,
        raw: isRecord(raw) ? raw : {},
        origin,
        options,
        phase: variants ? "directions" : "plan",
        attempts: 0,
        awaiting: true,
        sawRunning: false,
        retried: new Set(),
        launched: false,
        sending: false,
      };
      leads.set(groupId, st);
      try { persist(); } catch (err) { leads.delete(groupId); runner.releaseNames([name]); throw err; }
      let thread: ChatThread;
      try {
        thread = await runner.sendJudge({ provider: lead0.provider, settings: lead0.settings, prompt: visible, ...(spec.withSelection !== undefined ? { withSelection: spec.withSelection } : {}) }, { groupId, origin, lead: true }, name, prompt);
      } catch (err) {
        leads.delete(groupId);
        persistConfirmed();
        runner.releaseNames([name]);
        throw err;
      }
      st.leadId = thread.id;
      try { persist(); } catch (err) {
        uncertain(groupId, `No se pudo guardar el inicio confirmado del orquestador: ${errText(err)}`);
        note(st, paused.get(groupId)!.reason);
      }
      if (thread.status === "running") st.sawRunning = true;
      else void onLeadIdle(st);
      return { groupId, origin, docId, agents: [], leadThreadId: thread.id };
    },

    async sequence(groupId, rest) {
      if (!rest.length) return;
      const doc = await deps.store.get(rest[0]!.group.docId);
      const hashes = Object.fromEntries(rest.map(m => [m.group.zoneId, recoveryHash(locate(doc, m.group.zoneId)?.node ?? null)]));
      const seq: SequenceState = { hashes, docId: rest[0]!.group.docId, queue: [...rest], reserved: rest.map((m) => m.name), launching: false, done: [] };
      sequences.set(groupId, seq);
      persist();
      // El primero ya está lanzado: su etiqueta va en «lo ya hecho» cuando se lance el segundo.
      const first = members(groupId)[0];
      if (first) seq.done.push({ label: first.group!.direction ?? first.group!.zoneName ?? "", threadId: first.id });
      persist();
      if (first && first.status !== "running") void launchNext(groupId);
    },

    busy: (groupId) => {
      const st = leads.get(groupId);
      return !paused.has(groupId) && ((!!st && st.phase !== "done") || sequences.has(groupId));
    },

    leadOf: (groupId) => [...runner.threads.values()].find((t) => t.judge?.lead && t.judge.groupId === groupId),

    leadRunning: (groupId) => [...runner.threads.values()].some((t) => t.judge?.lead && t.judge.groupId === groupId && t.status === "running"),

    groupIds: () => [...leads.keys(), ...sequences.keys()],

    cancel(groupId) {
      const seq = sequences.get(groupId);
      if (seq) endSequence(groupId, seq);
      const st = leads.get(groupId);
      if (st) {
        st.awaiting = false;
        leads.delete(groupId);
      }
      paused.delete(groupId);
      publishRecovery(groupId);
      persist();
      deps.poke();
    },

    dispose() {
      leads.clear();
      sequences.clear();
      runner.off("thread", onThread);
    },
  };
}
