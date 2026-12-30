import { EDITOR_CONTEXT, type EditorContextScope } from "../collaboration/context.ts";
import { withActor } from "./activityActor.ts";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { criticProviderFor, crossCriticSettings, groupSettings, parseSettings, toolsFor, type AgentSettings } from "../../core/agents/settings.ts";
import { parseJudgeLink, type ThreadGroup } from "../../core/agents/group.ts";
import type { JudgeLink, VariantPicked } from "../../core/agents/variants.ts";
import type { Zone } from "../../core/agents/zones.ts";
import {
  MAX_QUEUE,
  MAX_REVIEW_ROUNDS,
  API_PROVIDER,
  PROVIDERS,
  PICKABLE_ROLES,
  agentLabel,
  parseAgentNames,
  pickAgentName,
  type AgentProvider,
  type AgentRole,
  type ChatThread,
  type ProviderInfo,
  type QueuedMessage,
  THREAD_TITLE_MAX,
  threadTitle,
} from "../../core/agents/chat.ts";
import { oneLine } from "../../core/model/text.ts";
import { seedBlock, type SeedMemory } from "../../core/agents/artDirection.ts";
import { ASSET_SECRET_ENV } from "../assets/providers.ts";
import { ATTACHMENT_MIME } from "../storage/attachments.ts";
import { destinationLabel, profileUsable } from "../../core/agents/apiProfiles.ts";
import { applyApiEvent, newApiApplyState } from "./api/apply.ts";
import { apiTargetOf, API_TEXT, ApiTurnError, type ApiRuntime, type ApiTurnInput } from "./api/runtime.ts";
import { buildApiTurn, buildClaudeArgs, buildCodexArgs, findBinary, type McpLaunch, type TurnArgsInput } from "./cli.ts";
import { PROCESS_STOP_TIMEOUT_MS, processGroupOptions, resolveLaunch, superviseProcess, systemLaunchEnv, type Launch } from "./process.ts";
import * as groups from "./groupThreads.ts";
import { assertGroupRoom, createNameReservations, judgeSettings } from "./groupThreads.ts";
import { createGroupTurns, type GroupTurns } from "./groupTurns.ts";
import { blankThread, restoreThread, readHistory, writeHistory, writeHistorySync } from "./history.ts";
import { criticAttachments, criticSkillNote, INTERRUPT_STATUS, turnMessage, type AgentContext } from "./prompts.ts";
import {
  closeCheckpoint,
  GroupCapError,
  openCheckpoint,
  pauseQueue,
  QUEUE_ACTIONS,
  QUEUE_CAP_STATUS,
  QUEUE_FULL_ERROR,
  QUEUE_ID,
  readSkill,
  requeueFront,
  STOPPING_ERROR,
  syncCheckpoints,
  takeQueued,
  type CheckpointHooks,
  type QueueAction,
  type SkillReader,
} from "./queue.ts";
import { approvedPlanPrompt, criticTurnPrompt, fixTurnPrompt, markPlanReady, reviewPlan, reviewStep, type ReviewPlan } from "./reviewChain.ts";
import { closeOpenItems, push, streamApplier, type Json } from "./transcript.ts";
import type { DraftOrigin, DraftPublisher } from "./drafts.ts";
import { DeliveryRecorder, type DeliveryMutation, type DeliveryRead } from "./deliveryVerification.ts";
import { DeliveryResults } from "./deliveryResults.ts";
import { DELIVERY_TURN_ENV, type DeliveryMethod } from "../api/deliveryCall.ts";
import { TurnDiagnostics, restoreDeliveryMetadata } from "./turnDiagnostics.ts";
import { SendObservation, type SendObservationTarget } from "./sendObservation.ts";
import { documentsAllowedOf as documentsAllowedFor } from "./documentAccess.ts";
import {
  assertInstalled,
  assertPromptSize,
  createTurnAttachments,
  installedProvider,
  MAX_PROMPT,
  type AttachmentAccess,
  type AttachmentInput,
  type SendInput,
  type SubmitResult,
  type TurnAttachments,
  type TurnImage,
} from "./turnInput.ts";

// Orquestación del chat del editor: conversaciones, turnos (proceso del CLI por rol), crítica automática,
// flujo de plan, cola e interrupción, y persistencia en `documents/.agents.json`. Viven aparte: textos (prompts.ts),
// argumentos de cada CLI (cli.ts), streams (transcript.ts), piezas de la cola, skills y punto de control (queue.ts),
// adjuntos y límites del turno (turnInput.ts), textos de la crítica (reviewChain.ts), historial (history.ts) y los
// grupos y el juez de variantes (groupThreads.ts, groupTurns.ts).

export type { AttachmentAccess, AttachmentInput, SendInput, SubmitResult } from "./turnInput.ts";

const MAX_THREADS = 30;
const MAX_ITEMS = 400;
/** Retardo del gc de adjuntos tras borrar o podar conversaciones. */
const GC_DELAY_MS = 5_000;

type Thread = ChatThread;

class ShuttingDown extends Error {
  constructor() { super("El servidor se está apagando"); }
}

class StartCancelled extends Error {
  constructor() { super("Envío detenido antes de iniciar el agente"); }
}

/** Durante una interrupción puede no quedar un proceso al que enviar TERM.
 * Dejar de esperar las lecturas sin permitir que una respuesta tardía lance el turno. */
async function preparing<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let cancel!: () => void;
  const stopped = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    if (signal.aborted) cancel();
    else signal.addEventListener("abort", cancel, { once: true });
  });
  try { return await Promise.race([work, stopped]); }
  finally { signal.removeEventListener("abort", cancel); }
}

/** Mensaje listo para arrancar un encargo (envío directo, desencolado o interrupción). */
interface RunOptions {
  /** Cuerpo de la skill ya leído (undefined si el mensaje no lleva skill). */
  body?: string;
  images: readonly TurnImage[];
  interrupted?: boolean;
}

/**
 * Entorno de los procesos de Claude/Codex: el del servidor sin lo que solo necesita el MCP (`ELECTRON_RUN_AS_NODE`,
 * `JAV_INSTANCE_ID`) ni las claves de assets (spec 034 · D6, S3). Defensa en profundidad: `main.ts` ya las borra de
 * `process.env` al arrancar, pero la shell de Codex puede leer su entorno y no deben llegar nunca.
 */
export function agentProcessEnv(source: NodeJS.ProcessEnv, deliveryToken?: string, diagnosticToken?: string): NodeJS.ProcessEnv {
  const { ELECTRON_RUN_AS_NODE: _runAsNode, JAV_INSTANCE_ID: _instance, ...env } = source;
  for (const k of ASSET_SECRET_ENV) delete env[k];
  for (const k of FOREIGN_SECRET_ENV) delete env[k];
  if (deliveryToken) env[DELIVERY_TURN_ENV] = deliveryToken;
  else delete env[DELIVERY_TURN_ENV];
  if (diagnosticToken) env.JAV_DIAGNOSTIC_TURN = diagnosticToken;
  else delete env.JAV_DIAGNOSTIC_TURN;
  return env;
}

/**
 * Claves de proveedores que ni Claude Code ni Codex usan para autenticarse (Sprint 7 · R3): fuera del entorno de sus
 * procesos, porque la shell de solo lectura de Codex puede leerlo. `ANTHROPIC_API_KEY` y `OPENAI_API_KEY` se
 * conservan a propósito: son la forma de iniciar sesión de esos CLI con clave. Las claves de los perfiles por API
 * nunca están en el entorno (viven en el archivo privado).
 */
export const FOREIGN_SECRET_ENV = ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "OPENROUTER_API_KEY"] as const;

/** Borra las claves de assets del entorno (en el sitio). `main.ts` lo llama justo después de `readAssetConfig`. */
export function scrubSecretEnv(env: NodeJS.ProcessEnv): void {
  for (const k of ASSET_SECRET_ENV) delete env[k];
}

export interface AgentRunnerOptions {
  /** Silencio máximo del CLI en stdout/stderr. Cero o ausente conserva los turnos silenciosos. */
  cliInactivityMs?: number;
  /** Direcciones de arte sorteadas para los encargos que crean algo nuevo. */
  seeds?: SeedMemory;
  /** Vista previa en vivo de los lotes que un agente está escribiendo. */
  drafts?: Pick<DraftPublisher, "update" | "end">;
  traceCommits?: boolean;
  diagnosticStage?: SendObservationTarget["stage"];
  /** true solo si main conecta commits confirmados y lecturas reales del RPC. */
  deliveryTracking?: boolean;
  port: number;
  mcp: McpLaunch;
  /** Con `withSelection: false` la selección no aparece en ningún sitio, tampoco en el estado del documento. */
  context: (scope?: EditorContextScope, withSelection?: boolean) => Promise<AgentContext>;
  /**
   * Adjuntos del chat. main.ts pasa el mismo `AttachmentStore` que usa el RPC:
   * `new AgentRunner(store.dir, { …, attachments })`. Sin store, enviar adjuntos da error.
   */
  attachments?: AttachmentAccess;
  /** Rutas de los binarios (por defecto se buscan en el PATH). Solo para pruebas. */
  bins?: Partial<Record<AgentProvider, string | null>>;
  /** Directorio de trabajo para lanzamientos aislados. */
  workdir?: string;
  /** Skills del usuario (`SkillStore`, spec 022 · D4); las de Jav no lo necesitan. Sin él, solo las de Jav. */
  skills?: SkillReader;
  /** Punto de control por encargo (`CheckpointRecorder`, D7). Sin él, los hilos no llevan `checkpoints`. */
  checkpoints?: CheckpointHooks;
  /** Proveedores por API (Sprint 7 · R3, `createApiRuntime`). Sin él, el proveedor `api` no está disponible. */
  api?: ApiRuntime;
}

/** Agrupa los trozos de texto de un turno por API antes de difundir el hilo. */
const API_TEXT_THROTTLE_MS = 120;

export class AgentRunner extends EventEmitter {
  private delivery = new DeliveryRecorder();
  private deliveryResults = new DeliveryResults();
  private diagnostics: TurnDiagnostics;
  readonly sendObservation: SendObservation;
  private batchTurns = new WeakMap<Thread, string>();
  /** Identidad efímera del envío: sigue al objeto en cola y nunca se recupera por texto. */
  private sendTimings = new WeakMap<QueuedMessage, { sendRef: string; preparationMs: number; waitingSince: number; queueWaitMs: number; windowId?: string }>();
  private editorContexts = new WeakMap<object, EditorContextScope>();
  threads = new Map<string, Thread>();
  /** Turnos de plan en curso (solo lectura): al terminar quedan esperando aprobación. */
  private planning = new Set<string>();
  /** Rol del turno en curso por hilo (spec 034 · D12: `assetsAllowedOf` mira el turno, no el hilo). */
  private turnRoles = new Map<string, AgentRole>();
  private procs = new Map<string, ReturnType<typeof superviseProcess>>();
  private shuttingDown = false;
  /** Turnos por API en curso (Sprint 7 · R3): cancelar = abortar (corta la red y cierra el MCP del turno). */
  private apiTurns = new Map<string, AbortController>();
  private plans = new Map<string, ReviewPlan>();
  /** Parada pedida para el turno en curso; la consume el cierre del proceso o, entre turnos de la cadena, `turn`. */
  private stopped = new Set<string>();
  /** Mensaje que espera a que termine de cortarse el turno (interrumpir con cambio de rumbo, D5). */
  private interrupting = new Map<string, QueuedMessage>();
  /** Hilos arrancando un encargo (leyendo contexto, skill o imágenes): un envío en ese hueco va a la cola. */
  private starting = new Map<string, AbortController>();
  /** Skill de un plan pendiente, para que la crítica tras aprobarlo sepa su nombre. */
  private planSkills = new Map<string, string>();
  private queueSeq = 0;
  /** Nombres apartados por `reserveNames` hasta su `sendGrouped`/`sendJudge`. */
  private names = createNameReservations();
  private teamNames = new Map<string,string[]>();
  holdTeamNames(teamId:string,names:string[]){if(names.length)this.teamNames.set(teamId,[...names]);else this.teamNames.delete(teamId);}
  private inputs: TurnAttachments;
  private groupTurns: GroupTurns;
  private saveTimer?: NodeJS.Timeout;
  private gcTimer?: NodeJS.Timeout;
  private saving: Promise<void> = Promise.resolve();
  private bins: Record<AgentProvider, string | null>;
  private readonly file: string;
  private readonly workdir: string;

  constructor(dataDir: string, private opts: AgentRunnerOptions) {
    super();
    this.diagnostics = new TurnDiagnostics(undefined, { trace: !!opts.diagnosticStage || !!opts.traceCommits, stage: opts.diagnosticStage });
    this.sendObservation = new SendObservation(this.diagnostics);
    const inactivity = opts.cliInactivityMs ?? 0;
    if (!Number.isInteger(inactivity) || inactivity < 0 || inactivity > 2_147_483_647) throw new Error("Plazo de inactividad del CLI inválido");
    this.file = join(dataDir, ".agents.json");
    this.workdir = opts.workdir ?? join(homedir(), ".jav-design", "agent");
    this.bins = {
      claude: opts.bins?.claude !== undefined ? opts.bins.claude : findBinary("claude"),
      codex: opts.bins?.codex !== undefined ? opts.bins.codex : findBinary("codex"),
      // No es un binario: marca que hay runtime de API (los perfiles se resuelven en cada envío).
      api: opts.api ? "api" : null,
    };
    this.inputs = createTurnAttachments(opts.attachments);
    this.groupTurns = createGroupTurns({
      threads: this.threads,
      bins: this.bins,
      context: (withSelection) => this.opts.context(undefined, withSelection),
      attachments: this.inputs,
      names: this.names,
      newThreadId: () => this.newThreadId(),
      setPlan: (id, plan) => this.setPlan(id, plan),
      hasProcess: (id) => this.alive(id),
      startNewThread: (thread, name, role, message, images) => this.startNewThread(thread, name, role, message, images),
      turn: (thread, role, message) => this.turn(thread, role, message),
    });
  }

  async init() {
    await mkdir(this.workdir, { recursive: true });
    await this.load();
    await this.gcAttachments().catch((err) => console.error("[jav] no se pudo limpiar adjuntos:", err));
  }

  private async load() {
    try {
      const saved = await readHistory(this.file);
      for (const t of saved) {
        restoreDeliveryMetadata(t);
        this.threads.set(t.id, restoreThread(t));
        syncCheckpoints(this.opts.checkpoints, t);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  }

  /** Marcador visible de recuperación, sin proceso ni sesión y siempre de solo lectura. */
  createRecoveryMarker(input: { groupId: string; origin: ThreadGroup["origin"]; provider: AgentProvider; settings?: unknown; task: string }): ChatThread {
    const judge = parseJudgeLink({ groupId: input.groupId, origin: input.origin, lead: true });
    if (!judge) throw new Error("Identidad de recuperación inválida");
    const settings = judgeSettings(parseSettings(input.provider, input.settings));
    const thread = blankThread(this.newThreadId(), input.provider, settings.model, input.task, this.freeName(undefined), { judge, settings });
    push(thread, { kind: "user", role: "critic", text: input.task, });
    this.threads.set(thread.id, thread);
    writeHistorySync(this.file, this.list());
    return thread;
  }

  providers(): ProviderInfo[] {
    const cli = PROVIDERS.map((p) => ({ ...p, available: !!this.bins[p.id] }));
    if (!this.opts.api) return cli;
    // Los modelos del proveedor por API son los perfiles (nombre y destino; nunca la clave).
    const profiles = this.opts.api.profiles();
    const models = profiles.map((p) => ({ id: p.id, apiTarget: apiTargetOf(p), label: p.label, hint: `${p.model} · ${destinationLabel(p.destination)}`, ...(profileUsable(p) ? {} : { needsKey: true as const }) }));
    return [...cli, { ...API_PROVIDER, models, available: profiles.some(profileUsable) }];
  }

  list(): ChatThread[] {
    return [...this.threads.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async send(input: SendInput): Promise<ChatThread> {
    return (await this.submit(input)).thread;
  }

  /**
   * Envío de la persona (spec 022 · D5). Con el hilo trabajando (o arrancando), el mensaje pasa la misma validación
   * que un envío normal y queda en cola (`queueId`) o, con `delivery: "interrupt"`, corta el turno en curso y se
   * envía en la misma sesión al cerrarse. Sin hilo trabajando, `delivery` se ignora.
   */
  async submit(input: SendInput, sendRef?: string, windowId?: string): Promise<SubmitResult> {
    if (this.shuttingDown) throw new ShuttingDown();
    const preparingAt = performance.now();
    const prompt = String(input.prompt ?? "").trim();
    const requested = input.attachments ?? [];
    if (!Array.isArray(requested)) throw new Error("adjuntos inválidos");
    const skillName = input.skill === undefined || input.skill === null || input.skill === "" ? undefined : input.skill;
    if (!prompt && !requested.length && skillName === undefined) throw new Error("escribe un mensaje");
    assertPromptSize(prompt);
    const provider = installedProvider(this.bins, input.provider);
    const parsed = this.resolveApiModel(provider.id, parseSettings(provider.id, input.settings, input.model));
    // Los roles antiguos (UI/UX) los envía un editor sin actualizar: hoy los cubre el Diseñador.
    let thread = input.threadId ? this.threads.get(input.threadId) : undefined;
    if (thread?.team) throw new Error("Corrige el objetivo desde el equipo; sus conversaciones son de inspección.");
    if (input.threadId && !thread) throw new Error("la conversación ya no existe");
    // Seguir hablando con el Crítico de variantes: sigue siendo Crítico (solo lectura), sin rondas ni plan.
    const role: AgentRole = thread?.judge ? "critic" : PICKABLE_ROLES.some((r) => r.id === input.role) ? input.role! : "designer";
    const rounds = role === "critic" ? 0 : Math.max(0, Math.min(MAX_REVIEW_ROUNDS, Math.floor(input.review ?? 0)));
    if (thread && thread.provider !== provider.id) throw new Error("esta conversación es de otro agente; abre una nueva");
    const interrupt = input.delivery === "interrupt";
    if (thread && this.busy(thread)) {
      if (this.interrupting.has(thread.id) || (interrupt && (this.starting.has(thread.id) || this.stopped.has(thread.id)))) throw new Error(STOPPING_ERROR);
      if (!interrupt && (thread.queue?.length ?? 0) >= MAX_QUEUE) throw new Error(QUEUE_FULL_ERROR);
    } else if (thread?.group || thread?.judge) {
      // Seguir con un agente de grupo parado vuelve a ponerlo a trabajar: cuenta para el tope, como el lanzador.
      assertGroupRoom(this.threads.values());
    }
    // Seguir hablando con un agente en paralelo conserva su grupo y sus reglas (D1/D5): sin plan, sin documentos.
    // `group` y `agentName` nunca salen de `input`: solo los pone `sendGrouped`.
    const settings = thread?.judge ? judgeSettings(parsed) : thread?.group ? groupSettings(parsed) : parsed;
    // Antes de tocar nada: un adjunto inválido o una skill que no existe no dejan rastro en la conversación.
    // Una lectura por adjunto; el base64 solo se construye si el turno arranca ya (la cola revalida al arrancar).
    const prepared = await this.inputs.prepare(provider.id, requested);
    const attachments = prepared.attachments;
    const body = skillName === undefined ? undefined : await readSkill(this.opts.skills, skillName);
    if (this.shuttingDown) throw new ShuttingDown();
    const msg: QueuedMessage = {
      id: this.newQueueId(),
      text: prompt,
      ...(body !== undefined ? { skill: skillName as string } : {}),
      role,
      review: rounds,
      settings,
      withSelection: input.withSelection !== false,
      ...(attachments.length ? { attachments } : {}),
      at: new Date().toISOString(),
    };

    const scope = input[EDITOR_CONTEXT];
    if (scope) this.editorContexts.set(msg, { ...scope, selection: [...scope.selection] });
    // El protocolo antiguo admite refs libres; el diagnóstico solo retiene UUIDs opacos del compositor actual.
    if (sendRef && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(sendRef)) this.sendTimings.set(msg, { sendRef, preparationMs: performance.now() - preparingAt, waitingSince: 0, queueWaitMs: 0, windowId });

    if (thread) {
      if (this.threads.get(thread.id) !== thread) throw new Error("la conversación ya no existe");
      // Se vuelve a mirar: durante las lecturas pudo terminar el turno o empezar a cortarse.
      if (this.busy(thread)) {
        if (this.interrupting.has(thread.id)) throw new Error(STOPPING_ERROR);
        if (interrupt) {
          if (this.starting.has(thread.id) || this.stopped.has(thread.id)) throw new Error(STOPPING_ERROR);
          if ((thread.queue?.length ?? 0) > MAX_QUEUE) throw new Error(QUEUE_FULL_ERROR);
          thread.queueInFlight = msg;
          try { writeHistorySync(this.file, this.list()); } catch (err) { delete thread.queueInFlight; throw err; }
          this.interrupting.set(thread.id, msg);
          const timing = this.sendTimings.get(msg);
          if (timing) { timing.preparationMs = performance.now() - preparingAt; timing.waitingSince = performance.now(); }
          this.halt(thread.id);
          this.touch(thread);
          return { thread };
        }
        if ((thread.queue?.length ?? 0) >= MAX_QUEUE) throw new Error(QUEUE_FULL_ERROR);
        if (!msg.context) {
          const ctx = await this.opts.context(scope);
          if (this.shuttingDown) throw new ShuttingDown();
          if (ctx.page) msg.context = { docId: ctx.docId, pageId: ctx.page.id, selection: ctx.selection.map(n => n.id).slice(0, 12) };
        }
        if (this.threads.get(thread.id) !== thread) throw new Error("la conversación ya no existe");
        if ((thread.queue?.length ?? 0) >= MAX_QUEUE) throw new Error(QUEUE_FULL_ERROR);
        (thread.queue ??= []).push(msg);
        const timing = this.sendTimings.get(msg);
        if (timing) { timing.preparationMs = performance.now() - preparingAt; timing.waitingSince = performance.now(); }
        try { writeHistorySync(this.file, this.list()); } catch (err) { takeQueued(thread, msg.id); throw err; }
        this.touch(thread);
        if (!this.busy(thread)) void this.drain(thread);
        return { thread, queueId: msg.id };
      }
    }
    if (!thread) {
      thread = blankThread(this.newThreadId(), provider.id, settings.model, prompt || `/${String(skillName ?? "")}`, this.freeName(input.agentNames));
      this.threads.set(thread.id, thread);
      this.prune();
    }
    thread.agentName ??= this.freeName(input.agentNames);
    const timing = this.sendTimings.get(msg);
    if (timing) timing.preparationMs = performance.now() - preparingAt;
    await this.run(thread, msg, { body, images: prepared.images() });
    return { thread };
  }

  /**
   * Arranca un encargo con un mensaje ya validado: mensaje del usuario en el hilo, punto de control y turno (o plan).
   * Con el hilo de grupo y el tope de trabajando lleno lanza `GroupCapError` sin tocar nada.
   */
  private async run(thread: Thread, msg: QueuedMessage, o: RunOptions) {
    const runAt = performance.now();
    const timing = this.sendTimings.get(msg);
    if (thread.group || thread.judge) assertGroupRoom(this.threads.values());
    const existing = this.starting.get(thread.id);
    const start = existing ?? new AbortController();
    if (!existing) this.starting.set(thread.id, start);
    try {
      const { role, settings, text: prompt } = msg;
      const rounds = msg.review;
      const attachments = msg.attachments ?? [];
      const origin = this.editorContexts.get(msg) ?? msg.context;
      const scope = origin && !msg.withSelection ? { ...origin, selection: [] } : origin;
      const ctx = await preparing(this.opts.context(scope), start.signal);
      start.signal.throwIfAborted();
      if (this.shuttingDown) throw new ShuttingDown();
      if (this.threads.get(thread.id) !== thread) throw new Error("la conversación ya no existe");
      if (scope) this.editorContexts.set(thread, scope); else this.editorContexts.delete(thread);
      thread.model = settings.model;
      thread.settings = settings;
      delete thread.pendingPlan;
      const item = push(thread, {
        kind: "user",
        text: prompt,
        role,
        ...(msg.skill ? { skill: msg.skill } : {}),
        ...(attachments.length ? { attachments } : {}),
        ...(ctx.docId ? { docId: ctx.docId } : {}),
      });

      if (!msg.withSelection) ctx.selection = [];
      // El Crítico no recibe el cuerpo de la skill (solo su nombre) ni la captura automática de la selección.
      const critic = role === "critic";
      const turnAttachments = critic ? criticAttachments(attachments) : attachments;
      const images = o.images.filter((i) => turnAttachments.some((a) => a.id === i.attachment.id));
      const skill = !critic && msg.skill && o.body !== undefined ? { name: msg.skill, body: o.body } : null;
      const text = critic && msg.skill ? [criticSkillNote(msg.skill), prompt].filter(Boolean).join("\n\n") : prompt;
      const art = this.artFor(thread, msg, ctx);
      const message = turnMessage(ctx, turnAttachments, text, skill, { interrupt: !!o.interrupted, ...(art ? { art } : {}) });

      // Con planificación (y permisos para hacer algo), primero un plan de solo lectura que el usuario aprueba.
      if (settings.plan && !critic && settings.permissions.level !== "read") {
        this.plans.delete(thread.id);
        thread.reviewLeft = undefined;
        thread.pendingPlan = { role, task: prompt, rounds, ready: false };
        if (msg.skill) this.planSkills.set(thread.id, msg.skill);
        else this.planSkills.delete(thread.id);
        push(thread, { kind: "status", text: "Planificando · sin cambios hasta que apruebes", role });
        await this.turn(thread, role, message, true, images, false, thread.provider, timing ? { sendRef: timing.sendRef, preparationMs: timing.preparationMs + performance.now() - runAt, queueWaitMs: timing.queueWaitMs, windowId: timing.windowId } : undefined);
        return;
      }
      this.planSkills.delete(thread.id);
      this.setPlan(thread.id, reviewPlan(role, prompt, rounds, criticAttachments(attachments), msg.skill));
      thread.reviewLeft = rounds || undefined;
      openCheckpoint(this.opts.checkpoints, thread, item.id);
      await this.turn(thread, role, message, false, images, false, thread.provider, timing ? { sendRef: timing.sendRef, preparationMs: timing.preparationMs + performance.now() - runAt, queueWaitMs: timing.queueWaitMs, windowId: timing.windowId } : undefined);
    } finally {
      if (!existing) this.finishStart(thread.id);
    }
  }

  /**
   * Dirección de arte del turno: siempre en modo Experimento; si no, solo al empezar a crear algo (primer mensaje del
   * Diseñador, sin selección, adjuntos ni skill, en un documento sin componentes).
   */
  private artFor(thread: Thread, msg: QueuedMessage, ctx: AgentContext): string {
    const seeds = this.opts.seeds;
    if (!seeds || msg.role === "critic" || msg.settings.permissions.level === "read" || thread.judge || thread.team) return "";
    if (msg.settings.experiment) return seedBlock(seeds.next("experiment"));
    const fresh = !thread.sessions[msg.role] && ctx.open === true && !ctx.selection.length && !msg.attachments?.length && !msg.skill;
    return fresh ? seedBlock(seeds.next("base")) : "";
  }

  /** Documento y página del encargo: el borrador se pinta donde va a confirmarse, no donde mire ahora la persona. */
  private draftOrigin(thread: ChatThread): DraftOrigin | undefined {
    const scope = this.editorContexts.get(thread);
    return scope ? { docId: scope.docId, page: scope.pageId } : thread.group ? { docId: thread.group.docId } : undefined;
  }

  private finishStart(id: string) {
    this.starting.delete(id);
    if (this.shuttingDown) this.emit("prepared");
  }

  /** Proveedor por API: "" = el primer perfil utilizable; un perfil que ya no existe es un error claro. */
  private resolveApiModel(provider: AgentProvider, settings: AgentSettings): AgentSettings {
    if (provider !== "api") return settings;
    const id = this.opts.api?.resolveProfileId(settings.model);
    if (!id) throw new Error(settings.model ? API_TEXT.missingProfile : API_TEXT.noProfiles);
    const profile = this.opts.api?.profiles().find(p => p.id === id);
    if (!profile) throw new Error(API_TEXT.missingProfile);
    const apiTarget = apiTargetOf(profile);
    if (settings.apiTarget && settings.apiTarget !== apiTarget) throw new Error(API_TEXT.changedTarget);
    return { ...settings, model: id, apiTarget };
  }

  /** Borra las conversaciones por API de un hilo que se quita (a mano o podado). */
  private forgetApi(thread: ChatThread) {
    if (thread.provider === "api") this.opts.api?.forget(Object.values(thread.sessions).filter((s): s is string => typeof s === "string"));
  }

  /** Hay un proceso de CLI o un turno por API en curso. */
  private alive(threadId: string): boolean {
    return this.procs.has(threadId) || this.apiTurns.has(threadId);
  }

  /** Primer turno de un agente en paralelo (spec 021 · D6): ver `groupTurns.ts`. */
  async sendGrouped(input: SendInput, group: ThreadGroup, agentName: string, brief: string): Promise<ChatThread> {
    return this.groupTurns.sendGrouped(input, group, agentName, brief);
  }

  /**
   * Registra un hilo nuevo y arranca su primer turno. Si el turno no llega a lanzar el proceso (argumentos
   * inválidos, error al lanzar), el hilo se quita sin rastro y el nombre queda libre; luego se relanza el error.
   */
  private async startNewThread(thread: Thread, name: string, role: AgentRole, message: string, images: readonly TurnImage[]) {
    this.names.release([name]);
    this.threads.set(thread.id, thread);
    // Encargo de un agente de grupo: punto de control desde su primer mensaje (el juez no escribe: no abre).
    const first = thread.items.findLast((i) => i.kind === "user");
    if (first && !thread.team) openCheckpoint(this.opts.checkpoints, thread, first.id);
    try {
      await this.turn(thread, role, message, false, images);
    } catch (err) {
      if (!this.alive(thread.id) && this.threads.get(thread.id) === thread) {
        this.threads.delete(thread.id);
        this.plans.delete(thread.id);
        this.planning.delete(thread.id);
        this.opts.checkpoints?.forget(thread.id);
      }
      throw err;
    }
    this.prune();
  }

  /** Turno gestionado exclusivamente por el coordinador. Sin sesión anterior ni escritura directa. */
  async sendTeam(input: {teamId:string; participantId:string; name:string; target:{docId:string;pageId:string;frameId:string}; provider:AgentProvider; model?:string; effort?:string; prompt:string; budgetUsd?:number}): Promise<ChatThread> {
    assertPromptSize(input.prompt);
    assertInstalled(this.bins, input.provider);
    const settings = this.resolveApiModel(input.provider, parseSettings(input.provider, {model:input.model, effort:input.effort, budgetUsd:input.budgetUsd, plan:false, permissions:{level:"read",export:false,remoteImages:false}}));
    const thread=blankThread(this.newThreadId(),input.provider,settings.model,input.prompt,input.name,{settings});
    thread.team={id:input.teamId,participantId:input.participantId,target:input.target};
    this.editorContexts.set(thread,{docId:input.target.docId,pageId:input.target.pageId,selection:[input.target.frameId]});
    push(thread,{kind:"user",text:input.prompt,role:"designer"});
    await this.startNewThread(thread,input.name,"designer",input.prompt,[]);
    return thread;
  }

  // Correlación local del MCP con un turno concreto. No se persiste ni concede permisos de herramienta.
  private readonly teamReadRefs = new WeakMap<Thread, string>();
  matchesTeamRead(agent: string, ref: string | undefined) {
    if (!ref) return false;
    const thread = this.teamThread(agent);
    return !!thread?.team && thread.team.participantId === groups.nameOf(agent) &&
      thread.status === "running" && this.teamReadRefs.get(thread) === ref;
  }

  /** Referencia privada distinta de la del envío. Nunca atribuir por nombre o por proximidad temporal. */
  traceBatch(agent: string, ref: string) {
    if (!this.opts.traceCommits || !ref) return;
    const id = this.threadIdOf(agent);
    const thread = id && this.threads.get(id);
    if (!thread || this.batchTurns.get(thread) !== ref || thread.status !== "running") return;
    const turnId = thread.turnDiagnostics?.at(-1)?.id;
    if (!turnId) return;
    // Identifica esta invocación de batch en el transporte, no un id inferido del stream del proveedor.
    const callId = crypto.randomUUID();
    this.diagnostics.batch(thread, turnId, callId);
    return (revision: import("../../core/agents/diagnosticEvents.ts").DiagnosticRevision) =>
      this.diagnostics.commit(thread, turnId, callId, revision);
  }

  private teamThread(agent:string): ChatThread | undefined {
    return [...this.threads.values()].findLast(t=>t.team && (groups.nameOf(agent)===t.team.participantId || groups.nameOf(agent)===t.agentName));
  }

  /** Turno del Crítico de variantes (spec 019 · V6): ver `groupTurns.ts`. Cuenta para el tope de 6 trabajando. */
  async sendJudge(input: SendInput, link: JudgeLink, name: string, prompt: string): Promise<ChatThread> {
    return this.groupTurns.sendJudge(input, link, name, prompt);
  }

  /** Marca la variante elegida en los hilos del grupo (spec 019 · V7); devuelve cuántos cambió. */
  markPicked(groupId: string, picked: VariantPicked): number {
    return groups.markPicked(this.threads.values(), groupId, picked, (t) => this.touch(t));
  }

  /** Deja un estado en una conversación (orquestador, spec 065) y lo difunde; false si el hilo ya no existe. */
  note(threadId: string, text: string, role: AgentRole = "critic"): boolean {
    const thread = this.threads.get(threadId);
    if (!thread) return false;
    push(thread, { kind: "status", text: String(text).slice(0, 500), role });
    this.touch(thread);
    return true;
  }

  /** `n` nombres libres y distintos para un lanzamiento en grupo, apartados hasta su `sendGrouped`. */
  reserveNames(n: number, agentNames: unknown): string[] {
    return this.names.reserve(n, agentNames, this.threadNames(), MAX_THREADS);
  }

  /** Devuelve nombres reservados que no se usaron (el lanzamiento falló). */
  releaseNames(names: readonly string[]) {
    this.names.release(names);
  }

  /** Contenedor de una firma en un documento (zona del RPC, spec 021 · D4). */
  zoneOf(agent: string, docId: string): Zone | null {
    return groups.zoneOf(this.threads.values(), agent, docId);
  }

  /** Documento del grupo de una firma: el RPC rechaza sus escrituras en otro documento (D4). */
  groupDocOf(agent: string): string | null {
    return this.teamThread(agent)?.team?.target.docId ?? groups.groupDocOf(this.threads.values(), agent);
  }

  /** true si la firma es de un agente del chat: no puede lanzar agentes. */
  isChatAgent(agent: string): boolean {
    return !!this.teamThread(agent) || groups.isChatAgent(this.threads.values(), agent);
  }

  /** Conversación a la que pertenece una firma, o null si no es una sola (nombre repetido o desconocido). */
  chatOwnerOf(agent: string): string | null {
    const name = groups.nameOf(agent);
    const own = name ? [...this.threads.values()].filter((t) => t.agentName === name || t.team?.participantId === name) : [];
    return own.length === 1 ? own[0]!.id : null;
  }

  editorContextOf(agent: string): EditorContextScope | undefined {
    const target=this.teamThread(agent)?.team?.target;
    if(target)return {docId:target.docId,pageId:target.pageId,selection:[target.frameId]};
    const id = this.threadIdOf(agent), thread = id ? this.threads.get(id) : undefined;
    return thread && !thread.group && !thread.judge ? this.editorContexts.get(thread) : undefined;
  }
  clearEditorContext(agent: string) {
    const id = this.threadIdOf(agent), thread = id ? this.threads.get(id) : undefined;
    if (thread) {
      this.editorContexts.delete(thread);
      this.deliveryResults.clear(thread.id);
    }
  }

  exportsAllowedOf(agent: string): boolean {
    if (this.teamThread(agent)) return false;
    const id = this.threadIdOf(agent);
    const thread = id ? this.threads.get(id) : undefined;
    const turn = id ? this.turnOf(id) : null;
    return !!thread && thread.status === "running" && !!turn && !turn.planning && turn.role !== "critic" &&
      thread.settings?.permissions.export === true && thread.settings.permissions.level !== "read";
  }

  documentsAllowedOf(agent: string): boolean {
    if (this.teamThread(agent)) return false;
    return documentsAllowedFor(this.threads.values(), (id) => this.turnOf(id), agent);
  }

  /** true si la firma es de un Crítico de variantes: el RPC le rechaza toda mutación (spec 019 · V6). */
  readOnlyOf(agent: string): boolean {
    return !!this.teamThread(agent) || groups.readOnlyOf(this.threads.values(), agent);
  }

  /**
   * Spec 034 · D12: true si la firma es de un hilo del chat ahora en un turno de Diseñador (no de plan), sin grupo ni
   * juez, con «Imágenes con IA y fotos» y nivel distinto de Solo lectura. El RPC de assets lo exige al chat.
   */
  assetsAllowedOf(agent: string): boolean {
    if (this.teamThread(agent)) return false;
    return groups.assetsAllowedOf(this.threads.values(), (id) => this.turnOf(id), agent);
  }

  /** Hilo del chat de una firma (encargos de icono, spec 034 · D7); null si no hay uno único. */
  threadIdOf(agent: string): string | null {
    return this.teamThread(agent)?.id ?? groups.threadIdOf(this.threads.values(), agent);
  }

  /** Observación del store, también para cambios humanos y de otros agentes. Nunca causa escrituras. */
  observeDeliveryMutation(event: DeliveryMutation) {
    this.invalidateDeliveryResults(event.after.docId);
    const id = this.threadIdOf(event.agent);
    const actor = id && this.turnRoles.has(id) ? this.threads.get(id) : undefined;
    for (const thread of this.delivery.mutation(this.threads.values(), actor, event)) this.touch(thread);
  }

  invalidateDeliveryResults(docId: string) {
    this.deliveryResults.invalidate(docId);
  }

  /** El nombre visible se comprueba junto con la capacidad efímera y el permiso de la herramienta del turno. */
  deliveryAccess(agent: string, token: string, method: DeliveryMethod) {
    const id = this.threadIdOf(agent);
    const access = id ? this.deliveryResults.authorize(id, agent, token, method) : undefined;
    if (!access) return;
    return { ...access, observe: (event: DeliveryRead) => {
      if (access.current()) this.observeDeliveryRead(event);
    } };
  }

  /** Solo resultados del RPC real; el stream y las afirmaciones del modelo no certifican entregas. */
  observeDeliveryRead(event: DeliveryRead) {
    const id = this.threadIdOf(event.agent);
    const thread = id && this.turnRoles.has(id) ? this.threads.get(id) : undefined;
    if (!thread) return;
    this.delivery.read(thread, event);
    this.touch(thread);
  }

  private turnOf(threadId: string): { role: AgentRole; planning: boolean } | null {
    const role = this.turnRoles.get(threadId);
    return role ? { role, planning: this.planning.has(threadId) } : null;
  }

  /** Hilos de grupo y jueces trabajando ahora (editor + MCP), para el tope de `MAX_RUNNING_GROUP_AGENTS`. */
  runningGrouped(): number {
    return groups.runningGrouped(this.threads.values());
  }

  /**
   * true si el hilo trabaja o está arrancando un encargo (leyendo contexto, skill o imágenes, antes de pasar a
   * `running`). `CheckpointRecorder` lo usa para no deshacer el trabajo de un agente que arranca.
   */
  isBusy(threadId: string): boolean {
    const thread = this.threads.get(threadId);
    return !!thread && this.busy(thread);
  }

  /** Id de conversación nuevo; varios en el mismo milisegundo (lanzamiento en grupo) no chocan. */
  private newThreadId(): string {
    const base = `t${Date.now().toString(36)}`;
    if (!this.threads.has(base) && !this.alive(base) && !this.starting.has(base)) return base;
    for (let i = 1; ; i++) {
      const id = `${base}${i.toString(36)}`;
      if (!this.threads.has(id) && !this.alive(id) && !this.starting.has(id)) return id;
    }
  }

  /** Nombres de las conversaciones (los reservados los añade `names.taken`). */
  private threadNames(): string[] {
    return [...this.threads.values()].map((t) => t.agentName ?? "").concat([...this.teamNames.values()].flat());
  }

  /** Comprueba que los adjuntos de un turno existen y caben, sin tocar nada (el lanzador, antes del lote de contenedores). */
  async checkAttachments(provider: AgentProvider, requested: readonly AttachmentInput[] | undefined): Promise<void> {
    return this.inputs.check(provider, requested);
  }

  /** Borra del disco los adjuntos que ya no cita ninguna conversación, cola ni interrupción (y tienen más de 24 h). */
  async gcAttachments(olderThanMs?: number): Promise<string[]> {
    return this.inputs.gc(this.threads.values(), this.interrupting.values(), olderThanMs);
  }

  private scheduleGc() {
    if (!this.opts.attachments) return;
    clearTimeout(this.gcTimer);
    this.gcTimer = setTimeout(() => void this.gcAttachments().catch((err) => console.error("[jav] no se pudo limpiar adjuntos:", err)), GC_DELAY_MS);
    this.gcTimer.unref();
  }

  /** Aprueba (y ejecuta) o descarta el plan pendiente de una conversación. */
  async decidePlan(threadId: string, approve: boolean, note = ""): Promise<void> {
    const thread = this.threads.get(threadId);
    if (!thread) throw new Error("la conversación ya no existe");
    const pending = thread.pendingPlan;
    if (!pending?.ready) throw new Error("no hay un plan esperando aprobación");
    if (this.busy(thread)) throw new Error("el agente sigue trabajando; espera o detenlo");
    if (approve && thread.provider === "api") {
      if (!thread.settings?.apiTarget || !thread.sessions[pending.role]) throw new Error(API_TEXT.missingPlan);
      this.resolveApiModel(thread.provider, thread.settings);
    }
    delete thread.pendingPlan;
    const skill = this.planSkills.get(thread.id);
    this.planSkills.delete(thread.id);
    const extra = String(note).trim().slice(0, MAX_PROMPT);
    if (!approve) {
      push(thread, { kind: "status", text: "Plan descartado", role: pending.role });
      this.touch(thread);
      await this.drain(thread);
      return;
    }
    const approved = push(thread, { kind: "user", text: extra ? `Plan aprobado. ${extra}` : "Plan aprobado", role: pending.role });
    if (pending.rounds > 0) {
      // Los adjuntos del encargo (si los hubo) siguen yendo al primer turno del Crítico.
      const asked = thread.items.findLast((i) => i.kind === "user" && i.text === pending.task && i.role === pending.role);
      this.setPlan(thread.id, reviewPlan(pending.role, pending.task, pending.rounds, criticAttachments(asked?.attachments), skill));
    }
    thread.reviewLeft = pending.rounds || undefined;
    // Aprobar el plan abre el encargo que escribe (el turno de plan fue de solo lectura).
    openCheckpoint(this.opts.checkpoints, thread, approved.id);
    await this.turn(thread, pending.role, approvedPlanPrompt(extra), false, [], false, thread.provider, undefined, true);
  }

  /**
   * Detener (la persona, el lanzador o el reloj de un agente MCP): corta el turno y la cadena de crítica; al cerrar
   * se empuja «Detenido» y la cola se pausa. Un mensaje que esperaba para interrumpir vuelve al principio de la cola.
   */
  stop(threadId: string) {
    if (!this.alive(threadId)) this.starting.get(threadId)?.abort(new StartCancelled());
    const pending = this.interrupting.get(threadId);
    const thread = this.threads.get(threadId);
    if (pending && thread) {
      this.interrupting.delete(threadId);
      delete thread.queueInFlight;
      requeueFront(thread, pending);
      try { writeHistorySync(this.file, this.list()); }
      finally { this.halt(threadId); }
      return;
    }
    this.halt(threadId);
  }

  /** Pide parar el turno en curso (sin tocar `interrupting`): lo consume el cierre del proceso o `turn` en la cadena. */
  private halt(threadId: string) {
    this.deliveryResults.end(threadId);
    this.plans.delete(threadId);
    const thread = this.threads.get(threadId);
    if (thread?.status !== "running") return;
    this.diagnostics.stopObservation(thread);
    this.stopped.add(threadId);
    this.kill(threadId);
  }

  /** Mata el grupo de procesos del turno; false si no hay proceso (protegido para las pruebas). */
  protected kill(threadId: string): boolean {
    const api = this.apiTurns.get(threadId);
    if (api) {
      api.abort();
      return true;
    }
    const proc = this.procs.get(threadId);
    if (!proc) return false;
    proc.stop();
    return true;
  }

  /** Interrumpir con cambio de rumbo (D5): `send` con `delivery: "interrupt"` en ese hilo. */
  async interrupt(threadId: string, input: Omit<SendInput, "threadId" | "delivery">): Promise<ChatThread> {
    return (await this.submit({ ...input, threadId, delivery: "interrupt" })).thread;
  }

  /**
   * Acciones sobre la cola (D5): `remove` quita un mensaje, `now` interrumpe con él (o lo envía si el hilo está
   * parado) y `resume` quita la pausa y, si el hilo está parado, envía el primero.
   */
  async queueAction(threadId: string, action: unknown, queueId?: unknown): Promise<ChatThread> {
    if (this.shuttingDown) throw new ShuttingDown();
    if (this.threads.get(threadId)?.team) throw new Error("Gestiona el encargo desde el equipo.");
    const thread = this.threads.get(threadId);
    if (!thread) throw new Error("la conversación ya no existe");
    if (typeof action !== "string" || !(QUEUE_ACTIONS as readonly string[]).includes(action)) throw new Error("acción de cola desconocida");
    const act = action as QueueAction;
    if (act === "resume") {
      if (thread.queue?.length) this.checkQueuedTarget(thread, thread.queue[0]!);
      delete thread.queuePaused;
      this.touch(thread);
      await this.drain(thread);
      return thread;
    }
    const id = typeof queueId === "string" && QUEUE_ID.test(queueId) ? queueId : "";
    if (!id || !thread.queue?.some((m) => m.id === id)) throw new Error("ese mensaje ya no está en la cola");
    if (act === "remove") {
      takeQueued(thread, id);
      if (!thread.queue) delete thread.queuePaused;
      this.touch(thread);
      await this.save();
      return thread;
    }
    if (this.interrupting.has(threadId) || this.starting.has(threadId) || this.stopped.has(threadId)) throw new Error(STOPPING_ERROR);
    this.checkQueuedTarget(thread, thread.queue!.find(m => m.id === id)!);
    const msg = takeQueued(thread, id)!;
    thread.queueInFlight = msg;
    try { writeHistorySync(this.file, this.list()); } catch (err) { delete thread.queueInFlight; requeueFront(thread, msg); throw err; }
    if (thread.status === "running") {
      this.interrupting.set(threadId, msg);
      this.halt(threadId);
      this.touch(thread);
      return thread;
    }
    this.touch(thread);
    await this.runQueued(thread, msg, false);
    return thread;
  }

  /** Vuelve a copiar al hilo el resumen de sus puntos de control y lo emite (tras `revert`, que cambia su estado). */
  refreshCheckpoints(threadId: string): ChatThread | undefined {
    const thread = this.threads.get(threadId);
    if (!thread) return undefined;
    syncCheckpoints(this.opts.checkpoints, thread);
    this.touch(thread);
    return thread;
  }

  /** Nombre que la persona da a una conversación; vacío vuelve al título del primer mensaje. */
  rename(threadId: string, title: string, was?: string) {
    const thread = this.threads.get(threadId);
    if (!thread) throw new Error("La conversación ya no existe.");
    if (thread.team) throw new Error("Las conversaciones del equipo conservan su identidad e historial.");
    if (was !== undefined && was !== thread.title) throw new Error(`Otra ventana ya cambió el nombre a «${thread.title}».`);
    const name = oneLine(title, THREAD_TITLE_MAX);
    const first = thread.items.find((i) => i.kind === "user");
    const next = name || (first ? threadTitle(first.text) : thread.title);
    if (next === thread.title && !!name === !!thread.renamed) return;
    thread.title = next;
    if (name) thread.renamed = true;
    else delete thread.renamed;
    this.emit("thread", thread);
    this.scheduleSave();
  }

  remove(threadId: string) {
    if (this.threads.get(threadId)?.team) throw new Error("Las conversaciones del equipo conservan su identidad e historial.");
    this.stop(threadId);
    this.interrupting.delete(threadId);
    this.planSkills.delete(threadId);
    this.opts.checkpoints?.forget(threadId);
    const removed = this.threads.get(threadId);
    if (removed) this.forgetApi(removed);
    this.threads.delete(threadId);
    this.turnRoles.delete(threadId);
    this.emit("removed", threadId);
    this.scheduleSave();
    this.scheduleGc();
  }

  /** Nombre (de los de la persona o del banco) que no lleva ninguna conversación guardada. */
  private freeName(names: unknown): string {
    return pickAgentName(this.names.taken(this.threadNames()), Math.random, parseAgentNames(names));
  }

  stopAll() {
    const failures: unknown[] = [];
    for (const id of new Set([...this.procs.keys(), ...this.apiTurns.keys(), ...this.starting.keys()])) {
      try { this.stop(id); } catch (error) { failures.push(error); }
    }
    if (failures.length) throw new AggregateError(failures, "No se pudieron guardar todas las interrupciones.");
  }

  /** Impide lanzamientos durante el apagado y espera el cierre real, incluido el fin del runtime API. */
  async shutdown(): Promise<boolean> {
    this.shuttingDown = true;
    let clean = true;
    try { this.stopAll(); } catch { clean = false; }
    const finished = () => !this.procs.size && !this.apiTurns.size && !this.starting.size;
    if (finished()) return clean;
    return new Promise(resolve => {
      const finish = () => {
        this.off("settled", check);
        this.off("prepared", check);
        clearTimeout(timer);
        resolve(clean && finished());
      };
      const check = () => { if (finished()) finish(); };
      const timer = setTimeout(finish, PROCESS_STOP_TIMEOUT_MS);
      this.on("settled", check);
      this.on("prepared", check);
    });
  }

  /**
   * Lanza un turno de un rol dentro de la conversación (planning = solo lectura, termina en plan). `chain` = turno
   * siguiente de la cadena de crítica: si entre medias se pidió parar o interrumpir, no se lanza y el encargo acaba.
   */
  private async turn(thread: Thread, role: AgentRole, prompt: string, planning = false, images: readonly TurnImage[] = [], chain = false, provider: AgentProvider = thread.provider, timing?: { sendRef: string; preparationMs: number; queueWaitMs: number; windowId?: string }, approvedPlan = false) {
    const turnAt = performance.now();
    if (this.shuttingDown) return this.haltBetweenTurns(thread, role);
    if ((thread.team || [...this.threads.values()].some(t=>t.team && t.status === "running")) && [...this.threads.values()].filter(t=>t.status === "running" && t.id !== thread.id).length >= 6) throw new GroupCapError(groups.groupCapMessage(6));
    if (chain && this.stopped.delete(thread.id)) return this.haltBetweenTurns(thread, role);
    // Un encargo nuevo arranca con el hilo parado: una parada que no llegó a consumirse no es para él.
    if (!chain) this.stopped.delete(thread.id);
    const cross = provider !== thread.provider;
    const settings = this.settingsOf(thread);
    // La ruta se decidió antes de cargar adjuntos y contexto. Verificar el límite antes de tocar la sesión.
    if (cross && settings.criticProvider === "same") {
      throw new Error("Se canceló la revisión porque el encargo exige el mismo proveedor.");
    }
    // La sesión del Crítico es de quien la abrió (`criticProvider`): con otro proveedor no se reanuda.
    const owner = role === "critic" ? (thread.criticProvider ?? thread.provider) : thread.provider;
    if (role === "critic" && owner !== provider) delete thread.sessions.critic;
    if (role === "critic") {
      if (cross) thread.criticProvider = provider;
      else delete thread.criticProvider;
    }
    const readRef = thread.team ? crypto.randomUUID() : undefined;
    if (readRef) this.teamReadRefs.set(thread, readRef);
    const traceRef = this.opts.traceCommits && timing && !thread.team ? crypto.randomUUID() : undefined;
    if (traceRef) this.batchTurns.set(thread, traceRef);
    else this.batchTurns.delete(thread);
    const diagnosticWindow = !thread.group && !thread.judge && !thread.team ? timing?.windowId : undefined;
    const input: TurnArgsInput = {
      settings: cross ? crossCriticSettings(provider, settings) : settings,
      role,
      agentName: thread.team?.participantId ?? thread.agentName,
      prompt,
      planning,
      grouped: !!thread.group,
      team: !!thread.team,
      session: thread.sessions[role],
      mcp: readRef || traceRef ? { ...this.opts.mcp, env: { ...this.opts.mcp.env,
        ...(readRef && { JAV_TEAM_READ_REF: readRef }), ...(traceRef && { JAV_BATCH_TRACE: traceRef }),
      } } : this.opts.mcp,
      port: this.opts.port,
    };
    this.delivery.begin(thread, { enabled: !!this.opts.deliveryTracking, exempt: planning || role === "critic" || input.settings.permissions.level === "read", chain, critic: role === "critic" });
    const deliveryToken = this.opts.deliveryTracking ? this.beginDeliveryRpc(thread, input, chain) : undefined;
    if (thread.provider === "api") {
      const api = buildApiTurn(input);
      const turn: Omit<ApiTurnInput, "signal"> = {
        threadId: thread.id,
        role,
        profileId: input.settings.model,
        apiTarget: input.settings.apiTarget,
        ...(approvedPlan && { requirePlanSession: true }),
        ...(api.session ? { session: api.session } : {}),
        system: api.system,
        prompt,
        images: images.map((i) => ({ mediaType: ATTACHMENT_MIME[i.attachment.type], data: i.data ?? "" })),
        tools: api.tools,
        mcpEnv: deliveryToken ? { ...api.mcpEnv, [DELIVERY_TURN_ENV]: deliveryToken } : api.mcpEnv,
      };
      this.diagnostics.begin(thread, role, provider, input.settings, [api.system, prompt, ...images.map(i => i.data ?? "")], timing ? { ...timing, preparationMs: timing.preparationMs + performance.now() - turnAt } : undefined);
      if (planning) this.planning.add(thread.id);
      else this.planning.delete(thread.id);
      this.turnRoles.set(thread.id, role);
      thread.status = "running";
      if (thread.group || thread.judge) writeHistorySync(this.file, this.list());
      const token = this.diagnostics.openObservation(thread, diagnosticWindow);
      if (token) turn.mcpEnv.JAV_DIAGNOSTIC_TURN = token;
      this.diagnostics.processStarted(thread, "runtime-started", token);
      this.launchApi(thread, role, turn);
      this.touch(thread);
      return;
    }
    const bin = this.bins[provider]!;
    const token = diagnosticWindow && this.opts.diagnosticStage ? randomUUID() : undefined;
    input.diagnosticTurnEnv = !!token;
    input.deliveryTurnEnv = !!deliveryToken;
    const { args, stdin } =
      provider === "claude"
        ? buildClaudeArgs({ ...input, images: images.map((i) => ({ mediaType: ATTACHMENT_MIME[i.attachment.type], data: i.data ?? "" })) })
        : buildCodexArgs({ ...input, images: images.map((i) => i.path) });
    const systemIndex = args.indexOf("--system-prompt");
    this.diagnostics.begin(thread, role, provider, input.settings, [systemIndex >= 0 ? args[systemIndex + 1]! : "", stdin], timing ? { ...timing, preparationMs: timing.preparationMs + performance.now() - turnAt } : undefined);
    if (planning) this.planning.add(thread.id);
    else this.planning.delete(thread.id);
    this.turnRoles.set(thread.id, role);
    thread.status = "running";
    if (thread.group || thread.judge) writeHistorySync(this.file, this.list());
    if (token) this.diagnostics.openObservation(thread, diagnosticWindow, token);
    this.launch(thread, role, bin, args, stdin, provider, deliveryToken, token);
    this.touch(thread);
  }

  private beginDeliveryRpc(thread: Thread, input: TurnArgsInput, chain: boolean): string {
    const { role, settings, planning, grouped, team, agentName } = input;
    const allowed = toolsFor(settings.permissions, role, !!planning, grouped, team);
    const methods = new Set<DeliveryMethod>();
    if (allowed.includes("jav_screenshot")) methods.add("screenshot");
    if (allowed.includes("jav_audit_design")) methods.add("auditDesign");
    const plan = this.plans.get(thread.id);
    const mode = !planning && !grouped && !team && !thread.judge && this.editorContexts.get(thread)?.windowId && plan
      ? role === "critic" && chain ? "consumer"
        : role === plan.designer && plan.round < plan.rounds && settings.permissions.level !== "read" ? "producer" : undefined
      : undefined;
    return this.deliveryResults.begin(thread.id, agentLabel(agentName, role), methods, mode);
  }

  /** Tras un turno exitoso, decide si sigue la crítica o la corrección. Devuelve true si lanzó otro turno. */
  private async advance(thread: Thread, role: AgentRole): Promise<boolean> {
    if (this.planning.delete(thread.id) && thread.pendingPlan) {
      markPlanReady(thread, role);
      return false;
    }
    const plan = this.plans.get(thread.id);
    if (!plan) return false;
    const step = reviewStep(thread, plan, role);
    if (step.kind === "end") this.plans.delete(thread.id);
    if (step.kind === "critic") {
      const provider = this.chainCriticProvider(thread);
      const images = await this.inputs.load(provider, step.attachments);
      await this.turn(thread, "critic", criticTurnPrompt(await this.opts.context(this.editorContexts.get(thread)), plan, step.summary, step.attachments), false, images, true, provider);
      return true;
    }
    if (step.kind === "fix") {
      await this.turn(thread, plan.designer, fixTurnPrompt(step.critique), false, [], true);
      return true;
    }
    return false;
  }

  /**
   * Proveedor del Crítico de la cadena: la otra familia (instalada) salvo que la persona eligiera `same`. Grupos,
   * jueces, equipos y proveedores por API siguen con el suyo (zonas, firmas y sesiones van atadas al hilo).
   */
  private chainCriticProvider(thread: Thread): AgentProvider {
    if (thread.group || thread.judge || thread.team || thread.provider === "api") return thread.provider;
    return criticProviderFor(thread.provider, this.settingsOf(thread), (p) => !!this.bins[p]);
  }

  private settingsOf(thread: Thread): AgentSettings {
    const settings = thread.settings ?? parseSettings(thread.provider, undefined, thread.model);
    return thread.judge ? judgeSettings(settings) : thread.group ? groupSettings(settings) : settings;
  }

  /** Lanza el proceso (protegido para que las pruebas lo sustituyan sin lanzar nada). */
  protected launch(thread: ChatThread, role: AgentRole, bin: string, args: string[], stdin: string, provider: AgentProvider = thread.provider, deliveryToken?: string, diagnosticToken?: string) {
    // Un estado por proceso (ids de mensaje ya contados para el uso); el formato es el del proveedor del turno.
    const drafts = role === "critic" || this.planning.has(thread.id) ? undefined : this.opts.drafts;
    const apply = streamApplier(provider, drafts && ((live) => {
      if (live.tool === "jav_batch_design") drafts.update(thread.id, agentLabel(thread.agentName, role), live.ref, live.json, this.draftOrigin(thread));
    }));
    let pendingTouch: NodeJS.Timeout | undefined;
    const flushTouch = () => {
      clearTimeout(pendingTouch);
      pendingTouch = undefined;
      this.touch(thread);
    };
    // Windows: un `.cmd` de npm se lanza como `node script` (nunca por cmd.exe); si no se puede, error del turno.
    let command: Launch;
    try {
      command = resolveLaunch(bin, args, systemLaunchEnv());
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Asíncrono, como el `error` de un spawn fallido: quien llama termina de preparar el turno antes.
      setImmediate(() => {
        push(thread, { kind: "error", text: `no se pudo iniciar ${bin}: ${message}`, role });
        this.plans.delete(thread.id);
        this.endTask(thread, true, false);
      });
      return;
    }
    // Sin ELECTRON_RUN_AS_NODE (lo hereda el servidor dentro de la app de escritorio) ni claves de assets (D6).
    // El proceso y sus callbacks son trabajo del agente aunque lo lance un mensaje de la persona.
    const proc = withActor("agent", () => spawn(command.command, command.args, {
      cwd: this.workdir,
      env: agentProcessEnv(process.env, deliveryToken, diagnosticToken),
      ...processGroupOptions(process.platform),
      stdio: ["pipe", "pipe", "pipe"],
    }));
    const current = (): boolean => this.procs.get(thread.id) === control;
    const control = superviseProcess(proc, {
      current,
      inactivityMs: this.opts.cliInactivityMs,
      onIdle: () => {
        push(thread, { kind: "status", role, text: "Se solicitó detener el agente por inactividad" });
        this.stop(thread.id);
        this.touch(thread);
      },
      onUnconfirmed: () => {
        if (this.threads.get(thread.id) !== thread) return;
        push(thread, { kind: "status", role, text: "No se pudo confirmar la parada del agente. Se sigue esperando el cierre." });
        this.touch(thread);
      },
    });
    this.procs.set(thread.id, control);
    control.activity();
    proc.once("spawn", () => this.diagnostics.processStarted(thread, "process-spawned", diagnosticToken));
    let stderr = "";
    const onStderr = (chunk: Buffer) => {
      control.activity();
      stderr = (stderr + chunk.toString()).slice(-4000);
    };
    proc.stderr.on("data", onStderr);
    if (this.opts.cliInactivityMs) proc.stdout.on("data", control.activity);
    const lines = createInterface({ input: proc.stdout });
    const onLine = (line: string) => {
      if (!current() || this.threads.get(thread.id) !== thread) return;
      let ev: Json;
      try {
        ev = JSON.parse(line);
      } catch {
        return;
      }
      const before = thread.items.length;
      this.diagnostics.observe(thread, ev);
      const changed = apply(thread, ev, role);
      for (const item of thread.items.slice(before)) item.role ??= role;
      if (ev?.type === "user") drafts?.end(thread.id);
      if (changed === "partial") pendingTouch ??= setTimeout(() => { if (this.threads.get(thread.id) === thread) flushTouch(); }, API_TEXT_THROTTLE_MS);
      else if (changed) flushTouch();
      else if (ev?.type !== "stream_event") this.emit("heartbeat", thread);
    };
    lines.on("line", onLine);
    const onError = (err: Error) => {
      if (current()) push(thread, { kind: "error", text: `no se pudo iniciar ${bin}: ${err.message}`, role });
    };
    proc.once("error", onError);
    // Un CLI que ya salió puede cerrar stdin mientras se escribe el prompt.
    const onInputError = (err: Error) => { stderr = (stderr + "\n" + err.message).slice(-4000); };
    proc.stdin.on("error", onInputError);
    proc.once("close", (code) => {
      control.dispose();
      clearTimeout(pendingTouch);
      drafts?.end(thread.id);
      proc.off("error", onError);
      proc.stdin.off("error", onInputError);
      proc.stdout.off("data", control.activity);
      proc.stderr.off("data", onStderr);
      lines.off("line", onLine);
      lines.close();
      if (!current()) return;
      this.procs.delete(thread.id);
      void this.closed(thread, role, code, stderr);
    });
    proc.stdin.end(stdin);
  }

  /**
   * Turno por API (protegido: las pruebas pueden sustituirlo). Mismo final que un proceso: `closed` con código 0
   * (bien) o 1 (error ya escrito en el hilo), así cola, interrupción, crítica y punto de control no cambian.
   */
  protected launchApi(thread: ChatThread, role: AgentRole, turn: Omit<ApiTurnInput, "signal">) {
    const runtime = this.opts.api;
    const ctl = new AbortController();
    this.apiTurns.set(thread.id, ctl);
    const state = newApiApplyState();
    const drafts = role === "critic" || this.planning.has(thread.id) ? undefined : this.opts.drafts;
    let pending: NodeJS.Timeout | undefined;
    const flush = () => {
      clearTimeout(pending);
      pending = undefined;
      this.touch(thread);
    };
    const current = () => this.apiTurns.get(thread.id) === ctl;
    const run = runtime
      ? runtime.run({ ...turn, signal: ctl.signal }, (ev) => {
          if (!current()) return;
          if (ev.type === "tool_args") {
            if (ev.tool === "jav_batch_design") drafts?.update(thread.id, agentLabel(thread.agentName, role), ev.ref, ev.json, this.draftOrigin(thread));
            return;
          }
          if (ev.type === "tool_end") drafts?.end(thread.id);
          this.diagnostics.observe(thread, ev);
          if (applyApiEvent(thread, ev, role, state)) pending ??= setTimeout(flush, API_TEXT_THROTTLE_MS);
          else flush();
        })
      : Promise.reject(new Error(API_TEXT.noProfiles));
    void run
      .then(
        () => 0,
        (err: unknown) => {
          // Parar no es un error: `closed` escribe «Detenido» (o el separador de la interrupción).
          if (current() && !ctl.signal.aborted) push(thread, { kind: "error", text: err instanceof Error ? err.message : String(err), role });
          if (current() && ctl.signal.aborted && err instanceof ApiTurnError && err.persistence) {
            push(thread, { kind: "status", text: `Aviso: ${err.persistence}`, role });
          }
          return 1;
        },
      )
      .then((code) => {
        if (!current()) return;
        drafts?.end(thread.id);
        // Hilo borrado durante el turno: la sesión nueva que pudo abrir también se olvida, ya sin turno en curso.
        if (this.threads.get(thread.id) !== thread) this.forgetApi(thread);
        clearTimeout(pending);
        if (state.item) applyApiEvent(thread, { type: "message_end" }, role, state);
        this.apiTurns.delete(thread.id);
        return this.closed(thread, role, code);
      });
  }

  /**
   * Fin del proceso de un turno (protegido: las pruebas lo llaman para simular el cierre). Parado → «Detenido» (o
   * «Interrumpido · cambio de rumbo» si espera un mensaje); error → mensaje; bien → sigue la cadena o acaba el encargo.
   */
  protected async closed(thread: ChatThread, role: AgentRole, code: number | null, stderr = "") {
    const stopped = this.stopped.delete(thread.id);
    closeOpenItems(thread);
    const lastError = thread.items.at(-1)?.kind === "error";
    if (stopped) push(thread, { kind: "status", text: this.interrupting.has(thread.id) ? INTERRUPT_STATUS : "Detenido", role });
    else if (code !== 0 && !lastError) {
      const tail = stderr.trim().split("\n").filter((l) => !/^\s*$/.test(l)).slice(-3).join("\n");
      push(thread, { kind: "error", text: tail || `el agente terminó con código ${code}`, role });
    }
    const failed = !stopped && (code !== 0 || lastError);
    this.deliveryResults.end(thread.id, !failed && !stopped && role !== "critic" && this.plans.has(thread.id));
    this.diagnostics.finish(thread, stopped ? "stopped" : failed ? "error" : "success");
    if (failed || stopped) {
      this.abandon(thread);
      return this.endTask(thread, failed, stopped);
    }
    try {
      if (await this.advance(thread, role)) return;
    } catch (err) {
      push(thread, { kind: "error", text: err instanceof Error ? err.message : String(err), role });
      this.plans.delete(thread.id);
      return this.endTask(thread, true, false);
    }
    this.endTask(thread, false, false);
  }

  /** Se pidió parar entre dos turnos de la cadena (sin proceso vivo): el encargo acaba como si se hubiera cortado. */
  private haltBetweenTurns(thread: Thread, role: AgentRole) {
    push(thread, { kind: "status", text: this.interrupting.has(thread.id) ? INTERRUPT_STATUS : "Detenido", role });
    this.abandon(thread);
    this.endTask(thread, false, true);
  }

  /** Un plan que no llegó a terminarse no se puede aprobar; la cadena de crítica se cancela. */
  private abandon(thread: Thread) {
    this.planning.delete(thread.id);
    if (thread.pendingPlan && !thread.pendingPlan.ready) delete thread.pendingPlan;
    this.plans.delete(thread.id);
    thread.reviewLeft = undefined;
  }

  /**
   * Fin del encargo (`idle`/`error`): cierra el punto de control y decide la cola. Con un mensaje que interrumpe, lo
   * envía ya (misma sesión, prefijo fijo); tras un error o «Detenido», la cola se pausa; si no (y sin plan listo
   * esperando aprobación), se envía el primero.
   */
  private endTask(thread: ChatThread, failed: boolean, stopped: boolean) {
    this.deliveryResults.end(thread.id);
    this.diagnostics.finish(thread, stopped ? "stopped" : failed ? "error" : "success");
    this.stopped.delete(thread.id);
    thread.status = failed ? "error" : "idle";
    this.turnRoles.delete(thread.id);
    closeCheckpoint(this.opts.checkpoints, thread);
    const redirect = this.interrupting.get(thread.id);
    this.interrupting.delete(thread.id);
    if (redirect && this.threads.get(thread.id) === thread) {
      // El turno pudo acabar solo justo antes del corte: el separador sale igual.
      if (thread.items.at(-1)?.text !== INTERRUPT_STATUS) push(thread, { kind: "status", text: INTERRUPT_STATUS, role: redirect.role });
      // Sin emitir el `idle` intermedio: para el editor el encargo sigue (no es «terminó»).
      void this.runQueued(thread, redirect, true);
      return;
    }
    if (failed || stopped) pauseQueue(thread);
    this.touch(thread);
    // Spec 034 · D7: fin del encargo (no de un turno intermedio ni de una interrupción) → `jobs.threadSettled`.
    this.emit("settled", thread.id);
    if (this.threads.get(thread.id) === thread && !failed && !stopped) void this.drain(thread);
  }

  private checkQueuedTarget(thread: Thread, msg: QueuedMessage) {
    if (thread.provider !== "api") return;
    if (!msg.settings.apiTarget) throw new Error(API_TEXT.missingQueueTarget);
    this.resolveApiModel(thread.provider, msg.settings);
  }

  /** Si la cola puede avanzar (hilo parado, sin pausa ni plan listo esperando), envía el primero. */
  private drain(thread: Thread): Promise<void> {
    if (this.shuttingDown || thread.queuePaused || !thread.queue?.length || thread.pendingPlan?.ready || this.busy(thread)) return Promise.resolve();
    const msg = thread.queue[0]!;
    return this.runQueued(thread, msg, false);
  }

  /**
   * Envía un mensaje que esperaba (cola o interrupción) con lo guardado al escribirlo; la skill se vuelve a leer. Si
   * no cabe por el tope de 6 trabajando, vuelve al principio y la cola se pausa; otro fallo → error en el hilo y pausa.
   */
  private async runQueued(thread: Thread, msg: QueuedMessage, interrupted: boolean) {
    const preparingAt = performance.now();
    const timing = this.sendTimings.get(msg);
    if (timing && timing.waitingSince) {
      timing.queueWaitMs += preparingAt - timing.waitingSince;
      timing.waitingSince = 0;
    }
    const start = new AbortController();
    this.starting.set(thread.id, start);
    const wasQueued = thread.queue?.some(item => item.id === msg.id) === true;
    let consumed = false;
    let launched = false;
    try {
      assertInstalled(this.bins, thread.provider);
      const body = msg.skill ? await preparing(readSkill(this.opts.skills, msg.skill), start.signal) : undefined;
      start.signal.throwIfAborted();
      const images = await preparing(this.inputs.load(thread.provider, msg.attachments), start.signal);
      start.signal.throwIfAborted();
      if (this.threads.get(thread.id) !== thread) return;
      if (wasQueued && !thread.queue?.some(item => item.id === msg.id)) return;
      if (this.shuttingDown) throw new ShuttingDown();
      // Se puede editar el perfil entre dos encargos, incluso con el mismo id.
      this.checkQueuedTarget(thread, msg);
      // Consumir antes de lanzar: una caída entre ambos pasos deja una intención incierta, nunca un reenvío.
      takeQueued(thread, msg.id);
      thread.queueInFlight = msg;
      try { writeHistorySync(this.file, this.list()); consumed = true; } catch (err) {
        delete thread.queueInFlight;
        requeueFront(thread, msg);
        throw err;
      }
      if (timing) timing.preparationMs += performance.now() - preparingAt;
      await this.run(thread, msg, { body, images, interrupted });
      delete thread.queueInFlight;
      // Una vez lanzado, el guardado ya no debe impedir una nueva interrupción
      // ni quitar la reserva del siguiente turno cuando acabe.
      launched = true;
      this.finishStart(thread.id);
      await this.save();
    } catch (err) {
      if (this.threads.get(thread.id) !== thread) return;
      // Quitado de la cola durante las lecturas: la retirada confirmada gana también si la preparación falla.
      if (wasQueued && !consumed && !thread.queue?.some(m => m.id === msg.id) && thread.queueInFlight?.id !== msg.id) return;
      if (timing) timing.waitingSince = performance.now();
      if (!consumed && thread.queueInFlight?.id === msg.id) delete thread.queueInFlight;
      if (err instanceof ShuttingDown || err instanceof StartCancelled) {
        delete thread.queueInFlight;
        if (!thread.queue?.some(m => m.id === msg.id)) requeueFront(thread, msg);
        pauseQueue(thread);
        push(thread, { kind: "status", text: "Detenido", role: msg.role });
      } else if (err instanceof GroupCapError) {
        delete thread.queueInFlight;
        requeueFront(thread, msg);
        push(thread, { kind: "status", text: QUEUE_CAP_STATUS, role: msg.role });
      } else {
        if (!consumed && !thread.queue?.some(m => m.id === msg.id)) requeueFront(thread, msg);
        push(thread, { kind: "error", text: err instanceof Error ? err.message : String(err), role: msg.role });
        pauseQueue(thread);
      }
      try { writeHistorySync(this.file, this.list()); } catch (saveError) { console.error("[jav] no se pudo guardar la cola en pausa:", saveError); }
      this.touch(thread);
      if (interrupted && !launched) this.emit("settled", thread.id);
    } finally {
      if (!launched) this.finishStart(thread.id);
    }
  }

  /** Trabajando o arrancando un encargo: un mensaje nuevo va a la cola (o interrumpe). */
  private busy(thread: ChatThread): boolean {
    return thread.status === "running" || this.starting.has(thread.id);
  }

  private setPlan(threadId: string, plan: ReviewPlan | undefined) {
    if (plan) this.plans.set(threadId, plan);
    else this.plans.delete(threadId);
  }

  private newQueueId(): string {
    return `q${Date.now().toString(36)}${(this.queueSeq++).toString(36)}`;
  }

  private touch(thread: ChatThread) {
    if (this.threads.get(thread.id) !== thread) return;
    if (thread.items.length > MAX_ITEMS) thread.items.splice(0, thread.items.length - MAX_ITEMS);
    thread.updatedAt = new Date().toISOString();
    this.emit("thread", thread);
    this.scheduleSave();
  }

  private prune() {
    const old = this.list().slice(MAX_THREADS);
    for (const t of old) {
      if (t.team || t.queue?.length || t.queueInFlight || t.status === "running" || this.starting.has(t.id)) continue;
      this.threads.delete(t.id);
      this.opts.checkpoints?.forget(t.id);
      this.forgetApi(t);
    }
    if (old.length) this.scheduleGc();
  }

  private scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.save().catch((err) => console.error("[jav] no se pudo guardar el chat:", err)), 500);
  }

  save(): Promise<void> {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    this.saving = this.saving.catch(() => {}).then(() => writeHistory(this.file, this.list()));
    return this.saving;
  }
}
