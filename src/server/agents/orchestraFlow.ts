import type { ChatThread } from "../../core/agents/chat.ts";
import { newGroupId, type LaunchSpec, type ThreadGroup } from "../../core/agents/group.ts";
import { parseDirections, parsePlan, parseReview, PLAN_ATTEMPTS, type Direction, type OrchestraPlan } from "../../core/agents/orchestra.ts";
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
}

interface SequenceState {
  docId: string;
  queue: PreparedMember[];
  /** Nombres aún apartados de los que faltan por lanzar. */
  reserved: string[];
  launching: boolean;
  done: { label: string; threadId: string }[];
}

export interface OrchestraDeps {
  runner: Pick<AgentRunner, "threads" | "reserveNames" | "releaseNames" | "sendJudge" | "submit" | "note" | "on" | "off">;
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
  dropZones(docId: string, zoneIds: readonly string[]): Promise<void>;
  /** Una a una terminó (o se cortó): el juez automático vuelve a mirar. */
  sequenceEnded(groupId: string): void;
}

export interface Orchestra {
  /** true si este lanzamiento lo dirige el orquestador. */
  wants(spec: LaunchSpec): boolean;
  /** Arranca el turno del orquestador y devuelve en el acto (los agentes llegan después). */
  start(spec: LaunchSpec, raw: unknown, origin: Origin, options: LaunchOptions): Promise<LaunchResult>;
  /** Variaciones una a una: lanza `rest` de uno en uno, cada una al terminar la anterior. */
  sequence(groupId: string, rest: PreparedMember[]): void;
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
const LEAD_FINAL = [/^Trabajo terminado/, /^Detenido/, /^Tiempo agotado/, /^No se pudo/, /^Orquestación (detenida|interrumpida)/, /^Direcciones listas/, /^No se pudieron leer las direcciones/];
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function createOrchestra(deps: OrchestraDeps): Orchestra {
  const { runner } = deps;
  const leads = new Map<string, LeadState>();
  const sequences = new Map<string, SequenceState>();

  const members = (groupId: string) => [...runner.threads.values()].filter((t) => t.group?.id === groupId).sort((a, b) => a.group!.index - b.group!.index);
  const note = (st: LeadState, text: string) => runner.note(st.leadId, text);
  /** Sigue vivo (no se canceló ni terminó): se mira justo antes de cada acción que lanza trabajo. */
  const alive = (st: LeadState) => leads.get(st.groupId) === st;
  const finish = (st: LeadState, text?: string) => {
    if (text) note(st, text);
    st.phase = "done";
    leads.delete(st.groupId);
    deps.poke();
  };

  /** Turno nuevo del orquestador (mismo hilo, su sesión): plan, reintento o revisión. */
  async function leadTurn(st: LeadState, prompt: string, visible: string) {
    const lead = runner.threads.get(st.leadId);
    if (!lead) return finish(st);
    st.awaiting = true;
    st.sawRunning = false;
    const link: JudgeLink = { groupId: st.groupId, origin: st.origin, lead: true };
    const thread = await runner.sendJudge({ provider: lead.provider, settings: lead.settings, prompt: visible }, link, lead.agentName ?? "", prompt);
    if (thread.status === "running") st.sawRunning = true;
    else void onLeadIdle(st);
  }

  const leadFailed = (st: LeadState): boolean => {
    const lead = runner.threads.get(st.leadId);
    if (!lead) return true;
    const state = runState(lead);
    return state === "stopped" || state === "error";
  };

  async function onLeadIdle(st: LeadState) {
    if (!st.awaiting) return;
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
      if (alive(st)) finish(st, LEAD_STATUS.launchFailed(errText(err)));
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
    await deps.enqueue(() => {
      if (!alive(st)) throw new Error(CANCELLED);
      return deps.launch(raw, st.origin, st.options, { groupId: st.groupId, extras });
    });
    st.launched = true;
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
    await deps.enqueue(() => {
      if (!alive(st)) throw new Error(CANCELLED);
      return deps.launch(raw, st.origin, st.options, { groupId: st.groupId, ...(extras ? { extras } : {}) });
    });
    // El orquestador de variaciones termina aquí: el Crítico (si lo hay) puntúa al final.
    finish(st);
  }

  /** Todos los agentes de Repartir terminaron: reintento de los fallidos (una vez) o revisión. */
  async function onGroupIdle(st: LeadState) {
    if (!alive(st) || !st.launched || st.sending) return;
    const list = members(st.groupId);
    if (!list.length || list.some((t) => t.status === "running")) return;
    if (st.phase === "fixing") return finish(st, LEAD_STATUS.done);
    if (st.phase !== "work") return;
    const failed = list.filter((t) => runState(t) === "error" && !st.retried.has(t.id));
    // Marcados antes de esperar: un evento de en medio no los reintenta dos veces.
    for (const t of failed) st.retried.add(t.id);
    let started = 0;
    st.sending = true;
    try {
      for (const t of failed) {
        if (!alive(st)) return;
        const why = t.items.findLast((i) => i.kind === "error")?.text ?? "";
        const ok = await submitTo(t, `El orquestador te pide reintentar tu parte: el turno anterior falló («${why.slice(0, 300)}»). Retoma desde lo que ya está en tu contenedor.`).then(() => true, () => false);
        if (ok) started++;
      }
    } finally {
      st.sending = false;
    }
    // Con algún reintento en marcha, se espera a que termine; si no arrancó ninguno, se sigue con la revisión.
    if (started) return;
    if (!alive(st)) return;
    if (list.every((t) => runState(t) === "stopped")) return finish(st, LEAD_STATUS.stopped);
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
    if (!fixes.length) return finish(st, LEAD_STATUS.done);
    st.phase = "fixing";
    let sent = 0;
    const failed: string[] = [];
    st.sending = true;
    try {
      for (const f of fixes) {
        if (!alive(st)) return;
        const t = list.find((m) => m.agentName === f.name);
        if (!t || t.status === "running") continue;
        try {
          // Texto de otro modelo que leyó el documento: va delimitado, como dato.
          await submitTo(t, `Corrección del orquestador: «${f.message}»`);
          sent++;
        } catch (err) {
          // Un agente que ya no puede trabajar (tope, conversación borrada) no bloquea a los demás.
          failed.push(`${f.name}: ${errText(err)}`);
        }
      }
    } finally {
      st.sending = false;
    }
    note(st, LEAD_STATUS.fixes(sent));
    if (failed.length) note(st, LEAD_STATUS.fixFailed(failed.join("; ")));
    if (!sent || !members(st.groupId).some((t) => t.status === "running")) finish(st, LEAD_STATUS.done);
  }

  /** Mensaje del orquestador a un agente en su propia sesión (conserva su zona y reglas de grupo). */
  const submitTo = (t: ChatThread, prompt: string) =>
    runner.submit({ threadId: t.id, provider: t.provider, settings: t.settings, prompt, review: 0, withSelection: false });

  // ── Una a una ─────────────────────────────────────────────────────────
  /** Cierra la secuencia: quita las copias que no llegaron a tener agente y avisa al juez automático. */
  function endSequence(groupId: string, seq: SequenceState) {
    if (sequences.get(groupId) === seq) sequences.delete(groupId);
    const orphans = seq.queue.splice(0).map((m) => m.group.zoneId);
    for (const m of seq.reserved.splice(0)) runner.releaseNames([m]);
    if (orphans.length) void deps.dropZones(seq.docId, orphans).catch(() => undefined);
    deps.poke();
    deps.sequenceEnded(groupId);
  }

  async function launchNext(groupId: string) {
    const seq = sequences.get(groupId);
    if (!seq || seq.launching) return;
    const next = seq.queue.shift();
    if (!next) return endSequence(groupId, seq);
    seq.launching = true;
    let error: string | null = null;
    try {
      const previous = seq.done
        .map((d) => ({ label: d.label, thread: runner.threads.get(d.threadId) }))
        .filter((d) => d.thread)
        .map((d) => ({ label: d.label, summary: lastAssistant(d.thread!, "designer") }));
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
      seq.done.push({ label: next.group.direction ?? next.group.zoneName ?? "", threadId: thread.id });
    } catch (err) {
      // Sin sitio, sin poder lanzar o cancelada: se deja de lanzar (las hechas quedan; el Crítico puntúa lo que haya).
      seq.queue.unshift(next);
      if (errText(err) !== CANCELLED) error = errText(err);
    } finally {
      seq.launching = false;
    }
    if (error) {
      const first = seq.done[0] ? runner.threads.get(seq.done[0].threadId) : undefined;
      if (first) runner.note(first.id, `No se pudo lanzar la siguiente variación: ${error.slice(0, 300)}`, "designer");
      return endSequence(groupId, seq);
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
    if (!groupId || thread.status === "running") return;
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

  // Tras un reinicio del servidor, las fases en memoria se pierden: el orquestador que se quedó a medias lo dice
  // en su conversación (una vez) para que la persona sepa que hay que relanzar. Lo hecho se conserva.
  for (const t of runner.threads.values()) {
    if (!t.judge?.lead) continue;
    const last = t.items.findLast((i) => i.kind === "status")?.text ?? "";
    if (!LEAD_FINAL.some((re) => re.test(last))) runner.note(t.id, LEAD_STATUS.interrupted);
  }

  return {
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
        prompt = directorBrief({ sourceId: variants.sourceId, sourceName: sourceNameOf(found.node), axis: variants.axis, n: spec.agents.length, task: spec.task, sequential: !!variants.sequential });
      } else {
        prompt = planBrief({ task: spec.task, agents: spec.agents.length, target: spec.target ?? { kind: "screens", preset: "desktop" } });
      }
      const all = [...runner.threads.values()];
      const groupId = newGroupId(deps.now(), [...all.map((t) => t.group?.id ?? t.judge?.groupId ?? ""), ...leads.keys()].filter(Boolean));
      const [name] = runner.reserveNames(1, undefined);
      if (!name) throw new Error("no hay nombres libres para el orquestador");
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
      let thread: ChatThread;
      try {
        thread = await runner.sendJudge({ provider: lead0.provider, settings: lead0.settings, prompt: visible }, { groupId, origin, lead: true }, name, prompt);
      } catch (err) {
        leads.delete(groupId);
        runner.releaseNames([name]);
        throw err;
      }
      st.leadId = thread.id;
      if (thread.status === "running") st.sawRunning = true;
      else void onLeadIdle(st);
      return { groupId, origin, docId, agents: [], leadThreadId: thread.id };
    },

    sequence(groupId, rest) {
      if (!rest.length) return;
      const seq: SequenceState = { docId: rest[0]!.group.docId, queue: [...rest], reserved: rest.map((m) => m.name), launching: false, done: [] };
      sequences.set(groupId, seq);
      // El primero ya está lanzado: su etiqueta va en «lo ya hecho» cuando se lance el segundo.
      const first = members(groupId)[0];
      if (first) seq.done.push({ label: first.group!.direction ?? first.group!.zoneName ?? "", threadId: first.id });
      if (first && first.status !== "running") void launchNext(groupId);
    },

    busy: (groupId) => {
      const st = leads.get(groupId);
      return (!!st && st.phase !== "done") || sequences.has(groupId);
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
      deps.poke();
    },

    dispose() {
      leads.clear();
      sequences.clear();
      runner.off("thread", onThread);
    },
  };
}
