import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { groupSettings, parseSettings, type AgentSettings } from "../../core/agents/settings.ts";
import { containerName, MAX_RUNNING_GROUP_AGENTS, modelShortLabel, parseJudgeLink, parseThreadGroup, type ThreadGroup } from "../../core/agents/group.ts";
import { parseVariantPicked, type JudgeLink, type VariantPicked } from "../../core/agents/variants.ts";
import type { Zone } from "../../core/agents/zones.ts";
import {
  ATTACHMENT_ID,
  MAX_ATTACHMENTS,
  MAX_REVIEW_ROUNDS,
  PROVIDERS,
  PICKABLE_ROLES,
  cleanAttachmentName,
  parseAgentNames,
  pickAgentName,
  threadTitle,
  type AgentProvider,
  type AgentRole,
  type ChatAttachment,
  type ChatThread,
  type ProviderInfo,
} from "../../core/agents/chat.ts";
import { ATTACHMENT_MIME, type AttachmentStore } from "../storage/attachments.ts";
import { buildClaudeArgs, buildCodexArgs, findBinary, safeSession, SAFE_ARG, type McpLaunch, type TurnArgsInput } from "./cli.ts";
import { attachmentsBlock, contextBlock, roleLabel, turnMessage, VERDICT_OK, type AgentContext } from "./prompts.ts";
import { applyClaudeEvent, applyCodexEvent, lastAssistant, push, type Json } from "./transcript.ts";

// Orquestación del chat del editor: conversaciones, turnos (proceso del CLI por rol), crítica automática,
// flujo de plan, adjuntos y persistencia en `documents/.agents.json`. Los textos, los argumentos de cada CLI
// y la traducción de sus streams viven en prompts.ts, cli.ts y transcript.ts.

const MAX_THREADS = 30;
const MAX_ITEMS = 400;
/**
 * Tope del mensaje al agente. Va por stdin (sin límite de línea de comandos): solo protege de mensajes
 * absurdos. ~500k caracteres ≈ 125k tokens, dentro de la ventana de contexto de los modelos.
 */
const MAX_PROMPT = 500_000;
/** Tope del base64 de imágenes que se manda a Claude por turno. */
const MAX_TURN_BASE64 = 30 * 1024 * 1024;
/** Retardo del gc de adjuntos tras borrar o podar conversaciones. */
const GC_DELAY_MS = 5_000;
/** Cuánto aguanta un nombre reservado con `reserveNames` sin que llegue su `sendGrouped` (lote de contenedores fallido…). */
const NAME_RESERVATION_MS = 60_000;

type Thread = ChatThread;

/** Lo que el runner necesita del `AttachmentStore` (permite dobles en pruebas). */
export type AttachmentAccess = Pick<AttachmentStore, "info" | "read" | "gc">;

/** Adjunto tal como llega del editor: solo el id y un nombre sugerido. Tipo y medidas los deriva el servidor. */
export interface AttachmentInput {
  id: string;
  name?: string;
  source?: ChatAttachment["source"];
}

/** Imagen lista para un turno: ruta absoluta (Codex) y, para Claude, el base64. */
interface TurnImage {
  attachment: ChatAttachment;
  path: string;
  data?: string;
}

export interface SendInput {
  threadId?: string;
  provider: AgentProvider;
  /** Compatibilidad: si no llegan `settings`, se usa este modelo. */
  model?: string;
  settings?: unknown;
  prompt: string;
  role?: AgentRole;
  /** Rondas de crítica automática tras el encargo (0 = sin crítica). */
  review?: number;
  /** false = no mandar la selección del usuario como contexto. */
  withSelection?: boolean;
  /** Imágenes subidas con `POST /api/attachments` (máx. `MAX_ATTACHMENTS`). */
  attachments?: AttachmentInput[];
  /** Nombres propios para los agentes (se validan con `parseAgentNames`); sin ellos, el banco por defecto. */
  agentNames?: unknown;
}

/** Encargo a un diseñador con crítica automática: diseñador → crítico → diseñador… */
interface ReviewPlan {
  designer: AgentRole;
  task: string;
  rounds: number;
  round: number;
  /** Adjuntos del encargo: van al primer turno del Crítico. */
  attachments?: ChatAttachment[];
}

export interface AgentRunnerOptions {
  port: number;
  mcp: McpLaunch;
  context: () => Promise<AgentContext>;
  /**
   * Adjuntos del chat. main.ts pasa el mismo `AttachmentStore` que usa el RPC:
   * `new AgentRunner(store.dir, { …, attachments })`. Sin store, enviar adjuntos da error.
   */
  attachments?: AttachmentAccess;
  /** Rutas de los binarios (por defecto se buscan en el PATH). Solo para pruebas. */
  bins?: Partial<Record<AgentProvider, string | null>>;
}

export class AgentRunner extends EventEmitter {
  threads = new Map<string, Thread>();
  /** Turnos de plan en curso (solo lectura): al terminar quedan esperando aprobación. */
  private planning = new Set<string>();
  private procs = new Map<string, ChildProcess>();
  private plans = new Map<string, ReviewPlan>();
  private stopped = new Set<string>();
  /** Nombres apartados por `reserveNames` hasta su `sendGrouped` (nombre → caducidad en ms). */
  private reserved = new Map<string, number>();
  private saveTimer?: NodeJS.Timeout;
  private gcTimer?: NodeJS.Timeout;
  private saving: Promise<void> = Promise.resolve();
  private bins: Record<AgentProvider, string | null>;
  private readonly file: string;
  private readonly workdir = join(homedir(), ".jav-design", "agent");

  constructor(dataDir: string, private opts: AgentRunnerOptions) {
    super();
    this.file = join(dataDir, ".agents.json");
    this.bins = { claude: findBinary("claude"), codex: findBinary("codex"), ...opts.bins };
  }

  async init() {
    await mkdir(this.workdir, { recursive: true });
    await this.load();
    await this.gcAttachments().catch((err) => console.error("[jav] no se pudo limpiar adjuntos:", err));
  }

  private async load() {
    try {
      const saved = JSON.parse(await readFile(this.file, "utf8")) as (ChatThread & { sessionId?: string })[];
      for (const t of saved) {
        // Historial anterior a los roles: una sola sesión, del diseñador UI.
        t.sessions ??= t.sessionId ? { ui: t.sessionId } : {};
        delete t.sessionId;
        // Un proceso que corría cuando se apagó el servidor ya no existe.
        if (t.status === "running") t.status = "idle";
        delete t.reviewLeft;
        // Ajustes guardados: se revalidan (van a la línea de comandos); un plan a medias se descarta.
        const saved = t as Thread;
        if (saved.settings) {
          try {
            saved.settings = parseSettings(saved.provider, saved.settings);
          } catch {
            delete saved.settings;
          }
        }
        if (saved.pendingPlan && !saved.pendingPlan.ready) delete saved.pendingPlan;
        // Grupo (spec 017): de él salen la zona y las herramientas; uno roto se descarta y el hilo queda suelto.
        if (saved.group !== undefined) {
          const group = parseThreadGroup(saved.group);
          if (group) saved.group = group;
          else delete saved.group;
        }
        // Crítico de variantes (spec 019 · V6): de él sale el «solo lectura» del RPC; roto → hilo suelto.
        if (saved.judge !== undefined) {
          const judge = parseJudgeLink(saved.judge);
          if (judge) saved.judge = judge;
          else delete saved.judge;
        }
        // Un juez no es miembro de ningún grupo: si llegan las dos cosas, gana la más restrictiva (solo lectura).
        if (saved.judge) delete saved.group;
        if (saved.judge && saved.settings) saved.settings = judgeSettings(saved.settings);
        if (saved.group && saved.settings) {
          try {
            saved.settings = groupSettings(saved.settings);
          } catch {
            delete saved.settings;
          }
        }
        for (const i of t.items) {
          if (i.attachments) i.attachments = Array.isArray(i.attachments) ? i.attachments.filter((a) => ATTACHMENT_ID.test(a?.id ?? "")) : undefined;
        }
        const first = t.items.find((i) => i.kind === "user");
        if (first) t.title = threadTitle(first.text);
        for (const i of t.items) if (i.status === "running") i.status = "error";
        this.threads.set(t.id, t);
      }
    } catch {
      // Sin historial previo.
    }
  }

  providers(): ProviderInfo[] {
    return PROVIDERS.map((p) => ({ ...p, available: !!this.bins[p.id] }));
  }

  list(): ChatThread[] {
    return [...this.threads.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async send(input: SendInput): Promise<ChatThread> {
    const prompt = String(input.prompt ?? "").trim();
    const requested = input.attachments ?? [];
    if (!Array.isArray(requested)) throw new Error("adjuntos inválidos");
    if (!prompt && !requested.length) throw new Error("escribe un mensaje");
    if (prompt.length > MAX_PROMPT) throw new Error(`el mensaje es demasiado largo (${prompt.length.toLocaleString("es")} caracteres; máx. ${MAX_PROMPT.toLocaleString("es")})`);
    const provider = PROVIDERS.find((p) => p.id === input.provider);
    if (!provider) throw new Error(`proveedor desconocido "${input.provider}"`);
    if (!this.bins[provider.id]) throw new Error(`${provider.label} no está instalado (no se encontró "${provider.id}" en el PATH)`);
    const parsed = parseSettings(provider.id, input.settings, input.model);
    // Los roles antiguos (UI/UX) los envía un editor sin actualizar: hoy los cubre el Diseñador.
    let thread = input.threadId ? this.threads.get(input.threadId) : undefined;
    if (input.threadId && !thread) throw new Error("la conversación ya no existe");
    // Seguir hablando con el Crítico de variantes: sigue siendo Crítico (solo lectura), sin rondas ni plan.
    const role: AgentRole = thread?.judge ? "critic" : PICKABLE_ROLES.some((r) => r.id === input.role) ? input.role! : "designer";
    const rounds = role === "critic" ? 0 : Math.max(0, Math.min(MAX_REVIEW_ROUNDS, Math.floor(input.review ?? 0)));
    if (thread && thread.provider !== provider.id) throw new Error("esta conversación es de otro agente; abre una nueva");
    if (thread?.status === "running") throw new Error("el agente sigue trabajando; espera o detenlo");
    // Seguir con un agente de grupo parado vuelve a ponerlo a trabajar: cuenta para el tope, como el lanzador.
    // Mismo texto que el lanzador (`launcher.ts`, D9 · 3) cuando no queda sitio.
    if (thread?.group || thread?.judge) {
      const running = this.runningGrouped();
      if (running >= MAX_RUNNING_GROUP_AGENTS) throw new Error(`Ya hay ${running} agentes trabajando en paralelo; detén alguno para lanzar más.`);
    }
    // Seguir hablando con un agente en paralelo conserva su grupo y sus reglas (D1/D5): sin plan, sin documentos.
    // `group` y `agentName` nunca salen de `input`: solo los pone `sendGrouped`.
    const settings = thread?.judge ? judgeSettings(parsed) : thread?.group ? groupSettings(parsed) : parsed;
    // Antes de tocar nada: un adjunto inválido no deja rastro en la conversación.
    const attachments = await this.resolveAttachments(requested);
    const images = await this.loadImages(provider.id, attachments);
    const now = new Date().toISOString();
    if (!thread) {
      thread = {
        id: this.newThreadId(),
        provider: provider.id,
        model: settings.model,
        title: threadTitle(prompt),
        agentName: this.freeName(input.agentNames),
        status: "idle",
        items: [],
        sessions: {},
        createdAt: now,
        updatedAt: now,
      };
      this.threads.set(thread.id, thread);
      this.prune();
    }
    thread.agentName ??= this.freeName(input.agentNames);
    thread.model = settings.model;
    thread.settings = settings;
    delete thread.pendingPlan;
    push(thread, { kind: "user", text: prompt, role, ...(attachments.length ? { attachments } : {}) });

    const ctx = await this.opts.context();
    if (input.withSelection === false) ctx.selection = [];
    const message = turnMessage(ctx, attachments, prompt);

    // Con planificación (y permisos para hacer algo), primero un plan de solo lectura que el usuario aprueba.
    if (settings.plan && role !== "critic" && settings.permissions.level !== "read") {
      this.plans.delete(thread.id);
      thread.reviewLeft = undefined;
      thread.pendingPlan = { role, task: prompt, rounds, ready: false };
      push(thread, { kind: "status", text: "Planificando · sin cambios hasta que apruebes", role });
      await this.turn(thread, role, message, true, images);
      return thread;
    }
    if (rounds > 0) this.plans.set(thread.id, { designer: role, task: prompt, rounds, round: 0, ...(attachments.length ? { attachments } : {}) });
    else this.plans.delete(thread.id);
    thread.reviewLeft = rounds || undefined;
    await this.turn(thread, role, message, false, images);
    return thread;
  }

  /**
   * Primer turno de un agente en paralelo (spec 017 · D6): siempre un hilo nuevo, con el nombre reservado y el
   * grupo que da el lanzador, rol Diseñador y `groupSettings`. Se guarda como mensaje del usuario solo el
   * encargo; el agente recibe `brief` (bloque de `groupBrief`) + encargo. `input.threadId`/`role` se ignoran.
   */
  async sendGrouped(input: SendInput, group: ThreadGroup, agentName: string, brief: string): Promise<ChatThread> {
    const prompt = String(input.prompt ?? "").trim();
    const requested = input.attachments ?? [];
    if (!Array.isArray(requested)) throw new Error("adjuntos inválidos");
    if (!prompt) throw new Error("Escribe el encargo");
    const text = `${String(brief ?? "").trim()}\n\n${prompt}`;
    if (text.length > MAX_PROMPT) throw new Error(`el mensaje es demasiado largo (${text.length.toLocaleString("es")} caracteres; máx. ${MAX_PROMPT.toLocaleString("es")})`);
    const provider = PROVIDERS.find((p) => p.id === input.provider);
    if (!provider) throw new Error(`proveedor desconocido "${input.provider}"`);
    if (!this.bins[provider.id]) throw new Error(`${provider.label} no está instalado (no se encontró "${provider.id}" en el PATH)`);
    const settings = groupSettings(parseSettings(provider.id, input.settings, input.model));
    // El grupo decide la zona del RPC: se revalida aunque lo construya el lanzador.
    const checked = parseThreadGroup(group);
    if (!checked) throw new Error("grupo de agentes no válido");
    // El nombre firma la zona (`zoneOf` busca por nombre): válido y de nadie más.
    const name = typeof agentName === "string" ? agentName : "";
    if (!name || parseAgentNames([name])[0] !== name) throw new Error("nombre de agente no válido");
    if ([...this.threads.values()].some((t) => t.agentName === name)) throw new Error(`ya hay una conversación con el nombre «${name}»`);
    const role: AgentRole = "designer";
    const rounds = Math.max(0, Math.min(MAX_REVIEW_ROUNDS, Math.floor(Number(input.review) || 0)));
    const attachments = await this.resolveAttachments(requested);
    const images = await this.loadImages(provider.id, attachments);

    const now = new Date().toISOString();
    const thread: Thread = {
      id: this.newThreadId(),
      provider: provider.id,
      model: settings.model,
      title: threadTitle(prompt),
      agentName: name,
      status: "idle",
      items: [],
      sessions: {},
      createdAt: now,
      updatedAt: now,
      settings,
      group: checked,
    };
    push(thread, { kind: "user", text: prompt, role, ...(attachments.length ? { attachments } : {}) });
    // El hilo solo se registra con el turno listo para arrancar: si el contexto o los argumentos fallan, no queda
    // un hilo de grupo a medio crear (con zona y nombre) y el nombre vuelve a estar libre.
    let message: string;
    try {
      const ctx = await this.opts.context();
      if (input.withSelection === false) ctx.selection = [];
      message = turnMessage(ctx, attachments, text);
    } catch (err) {
      this.reserved.delete(name);
      throw err;
    }
    if ([...this.threads.values()].some((t) => t.agentName === name)) {
      this.reserved.delete(name);
      throw new Error(`ya hay una conversación con el nombre «${name}»`);
    }
    if (rounds > 0) this.plans.set(thread.id, { designer: role, task: prompt, rounds, round: 0, ...(attachments.length ? { attachments } : {}) });
    thread.reviewLeft = rounds || undefined;
    await this.startNewThread(thread, name, role, message, images);
    return thread;
  }

  /**
   * Registra un hilo nuevo y arranca su primer turno. Si el turno no llega a lanzar el proceso (argumentos
   * inválidos, error al lanzar), el hilo se quita sin rastro y el nombre queda libre; luego se relanza el error.
   */
  private async startNewThread(thread: Thread, name: string, role: AgentRole, message: string, images: readonly TurnImage[]) {
    this.reserved.delete(name);
    this.threads.set(thread.id, thread);
    try {
      await this.turn(thread, role, message, false, images);
    } catch (err) {
      if (!this.procs.has(thread.id) && this.threads.get(thread.id) === thread) {
        this.threads.delete(thread.id);
        this.plans.delete(thread.id);
        this.planning.delete(thread.id);
      }
      throw err;
    }
    this.prune();
  }

  /**
   * Turno del Crítico de variantes (spec 019 · V6). El juez es un hilo propio con `judge` (no es miembro: sin
   * `group` ni zona), rol Crítico (`READ_TOOLS`) y ajustes de solo lectura. Si el grupo ya tiene juez, es un turno
   * nuevo en ese hilo (`name` se ignora y se libera); si está trabajando → «El Crítico ya está puntuando». Si no,
   * un hilo nuevo con `name` (reservado con `reserveNames(1)`). `prompt` es el texto del turno (`judgeBrief`);
   * `input.prompt`, si llega, es lo que se guarda como mensaje visible. Proveedor y ajustes salen de `input` al
   * crear; adjuntos, rol, rondas y `threadId` se ignoran. Cuenta para el tope de 6 trabajando.
   */
  async sendJudge(input: SendInput, link: JudgeLink, name: string, prompt: string): Promise<ChatThread> {
    const checked = parseJudgeLink(link);
    if (!checked) throw new Error("juez de variantes no válido");
    const members = [...this.threads.values()].filter((t) => t.group?.id === checked.groupId);
    // El juez solo existe para un grupo de variantes vivo, del mismo origen (un editor no puntúa grupos MCP).
    if (!members.length || members.some((t) => t.group!.mode !== "variants" || t.group!.origin !== checked.origin)) throw new Error("Ese grupo no existe");
    const text = String(prompt ?? "").trim();
    if (!text) throw new Error("falta el encargo del Crítico");
    if (text.length > MAX_PROMPT) throw new Error(`el mensaje es demasiado largo (${text.length.toLocaleString("es")} caracteres; máx. ${MAX_PROMPT.toLocaleString("es")})`);
    const visible = String(input.prompt ?? "").trim().slice(0, 2_000) || "Puntúa las variantes y recomienda una";
    const role: AgentRole = "critic";

    const existing = [...this.threads.values()].find((t) => t.judge?.groupId === checked.groupId);
    if (existing?.status === "running") throw new Error("El Crítico ya está puntuando");
    const running = this.runningGrouped();
    if (running >= MAX_RUNNING_GROUP_AGENTS) throw new Error(`Ya hay ${running} agentes trabajando en paralelo; detén alguno para lanzar más.`);

    if (existing) {
      if (typeof name === "string" && name && name !== existing.agentName) this.reserved.delete(name);
      if (!this.bins[existing.provider]) throw new Error(`${PROVIDERS.find((p) => p.id === existing.provider)?.label ?? existing.provider} no está instalado`);
      const ctx = await this.opts.context();
      if (input.withSelection === false) ctx.selection = [];
      const message = turnMessage(ctx, [], text);
      // Mientras se leía el contexto pudo arrancar otro turno o borrarse la conversación.
      const current = this.threads.get(existing.id);
      if (current !== existing) throw new Error("la conversación ya no existe");
      if (current.status === "running") throw new Error("El Crítico ya está puntuando");
      // Plazo y firma de un turno MCP nuevo: los del enlace de este turno.
      existing.judge = checked;
      delete existing.pendingPlan;
      this.plans.delete(existing.id);
      existing.reviewLeft = undefined;
      const before = existing.items.length;
      push(existing, { kind: "user", text: visible, role });
      try {
        await this.turn(existing, role, message);
      } catch (err) {
        if (!this.procs.has(existing.id)) existing.items.splice(before);
        throw err;
      }
      return existing;
    }

    const provider = PROVIDERS.find((p) => p.id === input.provider);
    if (!provider) throw new Error(`proveedor desconocido "${input.provider}"`);
    if (!this.bins[provider.id]) throw new Error(`${provider.label} no está instalado (no se encontró "${provider.id}" en el PATH)`);
    const settings = judgeSettings(parseSettings(provider.id, input.settings, input.model));
    const agentName = typeof name === "string" ? name : "";
    if (!agentName || parseAgentNames([agentName])[0] !== agentName) throw new Error("nombre de agente no válido");
    if ([...this.threads.values()].some((t) => t.agentName === agentName)) throw new Error(`ya hay una conversación con el nombre «${agentName}»`);

    const now = new Date().toISOString();
    const thread: Thread = {
      id: this.newThreadId(),
      provider: provider.id,
      model: settings.model,
      title: threadTitle(visible),
      agentName,
      status: "idle",
      items: [],
      sessions: {},
      createdAt: now,
      updatedAt: now,
      settings,
      judge: checked,
    };
    push(thread, { kind: "user", text: visible, role });
    let message: string;
    try {
      const ctx = await this.opts.context();
      if (input.withSelection === false) ctx.selection = [];
      message = turnMessage(ctx, [], text);
    } catch (err) {
      this.reserved.delete(agentName);
      throw err;
    }
    // Mientras se leía el contexto pudo arrancar otro juez del mismo grupo o coger alguien el nombre.
    if ([...this.threads.values()].some((t) => t.judge?.groupId === checked.groupId)) {
      this.reserved.delete(agentName);
      throw new Error("El Crítico ya está puntuando");
    }
    if ([...this.threads.values()].some((t) => t.agentName === agentName)) {
      this.reserved.delete(agentName);
      throw new Error(`ya hay una conversación con el nombre «${agentName}»`);
    }
    await this.startNewThread(thread, agentName, role, message, []);
    return thread;
  }

  /**
   * Escribe `group.variant.picked` (spec 019 · V7) en todos los hilos del grupo de variantes, guarda y emite.
   * Devuelve cuántos hilos cambió (0 si el grupo no existe o no es de variantes). `picked` inválido → error.
   */
  markPicked(groupId: string, picked: VariantPicked): number {
    const checked = parseVariantPicked(picked);
    if (!checked) throw new Error("variante elegida no válida");
    let n = 0;
    for (const t of this.threads.values()) {
      if (t.group?.id !== groupId || t.group.mode !== "variants" || !t.group.variant) continue;
      t.group = { ...t.group, variant: { ...t.group.variant, picked: { ...checked } } };
      this.touch(t);
      n++;
    }
    return n;
  }

  /**
   * `n` nombres libres y distintos para un lanzamiento en grupo (misma lógica que `freeName`), apartados
   * hasta su `sendGrouped` para que otra conversación no los coja mientras se reservan los contenedores.
   */
  reserveNames(n: number, agentNames: unknown): string[] {
    const count = Math.max(0, Math.min(MAX_THREADS, Math.floor(n)));
    const pool = parseAgentNames(agentNames);
    const out: string[] = [];
    for (let i = 0; i < count; i++) {
      const name = pickAgentName([...this.takenNames(), ...out], Math.random, pool);
      out.push(name);
    }
    const until = Date.now() + NAME_RESERVATION_MS;
    for (const name of out) this.reserved.set(name, until);
    return out;
  }

  /** Devuelve nombres reservados que no se usaron (el lanzamiento falló). */
  releaseNames(names: readonly string[]) {
    for (const name of names) this.reserved.delete(name);
  }

  /**
   * Contenedor de una firma (`Nova · Diseñador`) en un documento: el del hilo de grupo con ese nombre, aunque
   * no esté trabajando (sus turnos siguientes también van con zona). Sin grupo, u otro documento → null.
   */
  zoneOf(agent: string, docId: string): Zone | null {
    const name = nameOf(agent);
    if (!name) return null;
    for (const t of this.threads.values()) {
      if (t.agentName !== name || !t.group || t.group.docId !== docId) continue;
      // El nombre que se fijó al lanzar: en Lado a lado, cambiar luego de modelo no cambia el contenedor.
      if (t.group.zoneName) return { zoneId: t.group.zoneId, name: t.group.zoneName };
      const label =
        t.group.mode === "split" ? (t.group.part ?? "") : t.group.mode === "variants" ? (t.group.direction ?? "") : modelShortLabel(t.provider, t.model);
      return { zoneId: t.group.zoneId, name: containerName(name, label) };
    }
    return null;
  }

  /**
   * Documento del grupo de una firma (`Nova · Diseñador`): el de su hilo de grupo, aunque no esté trabajando.
   * El RPC rechaza cualquier escritura suya en otro documento (D4) y abrir o crear documentos. Sin grupo → null.
   */
  groupDocOf(agent: string): string | null {
    const name = nameOf(agent);
    if (!name) return null;
    for (const t of this.threads.values()) if (t.agentName === name && t.group) return t.group.docId;
    return null;
  }

  /** true si la firma es de un agente del chat (cualquier conversación con ese nombre): no puede lanzar agentes. */
  isChatAgent(agent: string): boolean {
    const name = nameOf(agent);
    return !!name && [...this.threads.values()].some((t) => t.agentName === name);
  }

  /**
   * true si la firma es de un Crítico de variantes (un hilo con `judge` con ese nombre): el RPC le rechaza toda
   * mutación (spec 019 · V6), además de que su turno solo recibe `READ_TOOLS`.
   */
  readOnlyOf(agent: string): boolean {
    const name = nameOf(agent);
    return !!name && [...this.threads.values()].some((t) => t.agentName === name && !!t.judge);
  }

  /**
   * Hilos de grupo y jueces de variantes trabajando ahora (editor + MCP), para el tope de
   * `MAX_RUNNING_GROUP_AGENTS`.
   */
  runningGrouped(): number {
    let n = 0;
    for (const t of this.threads.values()) if ((t.group || t.judge) && t.status === "running") n++;
    return n;
  }

  /** Id de conversación nuevo; varios en el mismo milisegundo (lanzamiento en grupo) no chocan. */
  private newThreadId(): string {
    const base = `t${Date.now().toString(36)}`;
    if (!this.threads.has(base)) return base;
    for (let i = 1; ; i++) {
      const id = `${base}${i.toString(36)}`;
      if (!this.threads.has(id)) return id;
    }
  }

  /** Nombres en uso: los de las conversaciones y los reservados que no han caducado. */
  private takenNames(): string[] {
    const now = Date.now();
    for (const [name, until] of this.reserved) if (until <= now) this.reserved.delete(name);
    return [...[...this.threads.values()].map((t) => t.agentName ?? ""), ...this.reserved.keys()].filter(Boolean);
  }

  /**
   * Comprueba que los adjuntos de un turno existen y caben (lo mismo que hará `sendGrouped`), sin tocar nada.
   * El lanzador la llama antes del lote de contenedores: un adjunto caducado no deja frames vacíos.
   */
  async checkAttachments(provider: AgentProvider, requested: readonly AttachmentInput[] | undefined): Promise<void> {
    if (requested === undefined) return;
    if (!Array.isArray(requested)) throw new Error("adjuntos inválidos");
    await this.loadImages(provider, await this.resolveAttachments(requested));
  }

  /** Valida los adjuntos pedidos contra el store: máx. 6, ids existentes, tipo y medidas del disco, nombre limpio. */
  private async resolveAttachments(requested: readonly AttachmentInput[]): Promise<ChatAttachment[]> {
    if (!requested.length) return [];
    if (requested.length > MAX_ATTACHMENTS) throw new Error(`máximo ${MAX_ATTACHMENTS} imágenes por mensaje`);
    const store = this.opts.attachments;
    if (!store) throw new Error("los adjuntos no están disponibles en este servidor");
    const out: ChatAttachment[] = [];
    for (const req of requested) {
      const id = typeof req?.id === "string" ? req.id : "";
      if (!ATTACHMENT_ID.test(id)) throw new Error("adjunto inválido");
      if (out.some((a) => a.id === id)) continue;
      const info = await store.info(id);
      if (!info) throw new Error(`el adjunto "${id}" no existe (¿se borró la conversación?)`);
      out.push({
        id,
        type: info.type,
        width: info.width,
        height: info.height,
        bytes: info.bytes,
        name: cleanAttachmentName(typeof req.name === "string" ? req.name : "", info.type),
        source: req.source === "capture" ? "capture" : "upload",
      });
    }
    return out;
  }

  /** Prepara las imágenes de un turno: rutas absolutas del store y, para Claude, el base64 (tope por turno). */
  private async loadImages(provider: AgentProvider, attachments: readonly ChatAttachment[] | undefined): Promise<TurnImage[]> {
    if (!attachments?.length) return [];
    const store = this.opts.attachments;
    if (!store) throw new Error("los adjuntos no están disponibles en este servidor");
    const out: TurnImage[] = [];
    let total = 0;
    for (const attachment of attachments) {
      const info = await store.info(attachment.id);
      if (!info) throw new Error(`el adjunto "${attachment.id}" no existe (¿se borró la conversación?)`);
      if (!isAbsolute(info.path)) throw new Error("ruta de adjunto inválida");
      if (provider !== "claude") {
        out.push({ attachment, path: info.path });
        continue;
      }
      const bytes = await store.read(attachment.id);
      if (!bytes) throw new Error(`el adjunto "${attachment.id}" no existe (¿se borró la conversación?)`);
      const data = bytes.toString("base64");
      total += data.length;
      if (total > MAX_TURN_BASE64) throw new Error("las imágenes de este mensaje pesan demasiado para el agente (máx. 30 MB en total)");
      out.push({ attachment, path: info.path, data });
    }
    return out;
  }

  /** Borra del disco los adjuntos que ya no cita ninguna conversación (y tienen más de 24 h). */
  async gcAttachments(olderThanMs?: number): Promise<string[]> {
    const store = this.opts.attachments;
    if (!store) return [];
    const referenced = new Set<string>();
    for (const t of this.threads.values()) for (const i of t.items) for (const a of i.attachments ?? []) referenced.add(a.id);
    return store.gc(referenced, olderThanMs);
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
    if (thread.status === "running") throw new Error("el agente sigue trabajando; espera o detenlo");
    delete thread.pendingPlan;
    const extra = String(note).trim().slice(0, MAX_PROMPT);
    if (!approve) {
      push(thread, { kind: "status", text: "Plan descartado", role: pending.role });
      this.touch(thread);
      return;
    }
    push(thread, { kind: "user", text: extra ? `Plan aprobado. ${extra}` : "Plan aprobado", role: pending.role });
    if (pending.rounds > 0) {
      // Los adjuntos del encargo (si los hubo) siguen yendo al primer turno del Crítico.
      const asked = (thread.items).findLast((i) => i.kind === "user" && i.text === pending.task && i.role === pending.role);
      const attachments = asked?.attachments?.length ? asked.attachments : undefined;
      this.plans.set(thread.id, { designer: pending.role, task: pending.task, rounds: pending.rounds, round: 0, ...(attachments ? { attachments } : {}) });
    }
    thread.reviewLeft = pending.rounds || undefined;
    await this.turn(
      thread,
      pending.role,
      [
        "El usuario aprobó tu plan" + (extra ? ` con este comentario: «${extra}»` : "") + ".",
        "Ejecútalo ahora por secciones con jav_batch_design y verifica cada sección con jav_screenshot. Termina con un resumen corto.",
      ].join(" "),
    );
  }

  stop(threadId: string) {
    this.plans.delete(threadId);
    const proc = this.procs.get(threadId);
    if (!proc?.pid) return;
    this.stopped.add(threadId);
    try {
      process.kill(-proc.pid, "SIGTERM");
    } catch {
      proc.kill("SIGTERM");
    }
  }

  remove(threadId: string) {
    this.stop(threadId);
    this.threads.delete(threadId);
    this.emit("removed", threadId);
    this.scheduleSave();
    this.scheduleGc();
  }

  /** Nombre (de los de la persona o del banco) que no lleva ninguna conversación guardada. */
  private freeName(names: unknown): string {
    return pickAgentName(this.takenNames(), Math.random, parseAgentNames(names));
  }

  stopAll() {
    for (const id of this.procs.keys()) this.stop(id);
  }

  /** Lanza un turno de un rol dentro de la conversación (planning = solo lectura, termina en plan). */
  private async turn(thread: Thread, role: AgentRole, prompt: string, planning = false, images: readonly TurnImage[] = []) {
    const bin = this.bins[thread.provider]!;
    const input: TurnArgsInput = {
      settings: this.settingsOf(thread),
      role,
      agentName: thread.agentName,
      prompt,
      planning,
      grouped: !!thread.group,
      session: thread.sessions[role],
      mcp: this.opts.mcp,
      port: this.opts.port,
    };
    const { args, stdin } =
      thread.provider === "claude"
        ? buildClaudeArgs({ ...input, images: images.map((i) => ({ mediaType: ATTACHMENT_MIME[i.attachment.type], data: i.data ?? "" })) })
        : buildCodexArgs({ ...input, images: images.map((i) => i.path) });
    if (planning) this.planning.add(thread.id);
    else this.planning.delete(thread.id);
    thread.status = "running";
    this.launch(thread, role, bin, args, stdin);
    this.touch(thread);
  }

  /** Tras un turno exitoso, decide si sigue la crítica o la corrección. Devuelve true si lanzó otro turno. */
  private async advance(thread: Thread, role: AgentRole): Promise<boolean> {
    if (this.planning.delete(thread.id) && thread.pendingPlan) {
      thread.pendingPlan.ready = true;
      // "PLAN LISTO" es una marca para el servidor: no se muestra en el chat.
      for (const item of thread.items) {
        if (item.kind === "assistant" && item.role === role) item.text = item.text.replace(/\n*\s*PLAN LISTO\s*$/i, "").trimEnd();
      }
      push(thread, { kind: "status", text: "Plan listo · apruébalo para ejecutarlo o descártalo", role });
      return false;
    }
    const plan = this.plans.get(thread.id);
    if (!plan) return false;
    if (role === plan.designer) {
      if (plan.round >= plan.rounds) {
        this.plans.delete(thread.id);
        thread.reviewLeft = undefined;
        return false;
      }
      plan.round++;
      thread.reviewLeft = plan.rounds - plan.round + 1;
      push(thread, { kind: "status", text: `Revisión · ronda ${plan.round} de ${plan.rounds}`, role: "critic" });
      const summary = lastAssistant(thread, plan.designer);
      // Primera ronda: el Crítico recibe también las imágenes del encargo (luego quedan en su sesión).
      const attachments = plan.round === 1 ? plan.attachments : undefined;
      const images = await this.loadImages(thread.provider, attachments);
      await this.turn(
        thread,
        "critic",
        [
          contextBlock(await this.opts.context()),
          attachmentsBlock(attachments),
          `Revisa el trabajo del ${roleLabel(plan.designer)}.`,
          `Encargo del usuario: «${plan.task}»`,
          summary ? `Resumen del diseñador: «${summary}»` : "",
          attachments?.length ? "Compara también con las imágenes de referencia que adjuntó el usuario." : "",
          "Haz jav_screenshot de los frames que tocó y critica todo lo que veas: jerarquía, alineación, espaciado, tipografía, contraste, consistencia, estados y copy.",
        ]
          .filter(Boolean)
          .join("\n"),
        false,
        images,
      );
      return true;
    }
    if (role === "critic") {
      const critique = lastAssistant(thread, "critic");
      if (VERDICT_OK.test(critique)) {
        push(thread, { kind: "status", text: "El Crítico aprobó el diseño", role: "critic" });
        this.plans.delete(thread.id);
        thread.reviewLeft = undefined;
        return false;
      }
      push(thread, { kind: "status", text: `Corrección · ronda ${plan.round} de ${plan.rounds}`, role: plan.designer });
      await this.turn(
        thread,
        plan.designer,
        [
          "El Crítico revisó tu trabajo y encontró esto:",
          critique,
          "Corrige los problemas de severidad alta y media (y las bajas si son rápidas). Verifica con jav_screenshot.",
          "Si discrepas de algún punto, explica por qué en una línea. Termina con un resumen corto y los ids que cambiaste.",
        ].join("\n\n"),
      );
      return true;
    }
    return false;
  }

  private settingsOf(thread: Thread): AgentSettings {
    const settings = thread.settings ?? parseSettings(thread.provider, undefined, thread.model);
    return thread.judge ? judgeSettings(settings) : thread.group ? groupSettings(settings) : settings;
  }

  /** Lanza el proceso (protegido para que las pruebas lo sustituyan sin lanzar nada). */
  protected launch(thread: ChatThread, role: AgentRole, bin: string, args: string[], stdin: string) {
    const apply = thread.provider === "claude" ? applyClaudeEvent : applyCodexEvent;
    // Sin ELECTRON_RUN_AS_NODE (lo hereda el servidor dentro de la app de escritorio): solo lo necesita el MCP.
    const { ELECTRON_RUN_AS_NODE: _runAsNode, JAV_INSTANCE_ID: _instance, ...env } = process.env;
    const proc = spawn(bin, args, { cwd: this.workdir, env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
    this.procs.set(thread.id, proc);
    proc.stdin.end(stdin);
    let stderr = "";
    proc.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });
    createInterface({ input: proc.stdout }).on("line", (line) => {
      let ev: Json;
      try {
        ev = JSON.parse(line);
      } catch {
        return;
      }
      const before = thread.items.length;
      apply(thread, ev, role);
      for (const item of thread.items.slice(before)) item.role ??= role;
      this.touch(thread);
    });
    proc.on("error", (err) => {
      push(thread, { kind: "error", text: `no se pudo iniciar ${bin}: ${err.message}`, role });
      this.plans.delete(thread.id);
      this.finish(thread, true);
    });
    proc.on("close", async (code) => {
      if (this.procs.get(thread.id) !== proc) return;
      this.procs.delete(thread.id);
      const stopped = this.stopped.delete(thread.id);
      for (const i of thread.items) if (i.status === "running") i.status = stopped ? "error" : "done";
      const lastError = thread.items.at(-1)?.kind === "error";
      if (stopped) push(thread, { kind: "status", text: "Detenido", role });
      else if (code !== 0 && !lastError) {
        const tail = stderr.trim().split("\n").filter((l) => !/^\s*$/.test(l)).slice(-3).join("\n");
        push(thread, { kind: "error", text: tail || `el agente terminó con código ${code}`, role });
      }
      const failed = !stopped && (code !== 0 || lastError);
      if (failed || stopped) {
        // Un plan que no llegó a terminarse no se puede aprobar.
        this.planning.delete(thread.id);
        const t = thread as Thread;
        if (t.pendingPlan && !t.pendingPlan.ready) delete t.pendingPlan;
        this.plans.delete(thread.id);
        thread.reviewLeft = undefined;
        return this.finish(thread, failed);
      }
      try {
        if (await this.advance(thread, role)) return;
      } catch (err) {
        push(thread, { kind: "error", text: err instanceof Error ? err.message : String(err), role });
        this.plans.delete(thread.id);
        return this.finish(thread, true);
      }
      this.finish(thread, false);
    });
  }

  private finish(thread: ChatThread, failed: boolean) {
    this.procs.delete(thread.id);
    thread.status = failed ? "error" : "idle";
    this.touch(thread);
  }

  private touch(thread: ChatThread) {
    if (thread.items.length > MAX_ITEMS) thread.items.splice(0, thread.items.length - MAX_ITEMS);
    thread.updatedAt = new Date().toISOString();
    this.emit("thread", thread);
    this.scheduleSave();
  }

  private prune() {
    const old = this.list().slice(MAX_THREADS);
    for (const t of old) if (t.status !== "running") this.threads.delete(t.id);
    if (old.length) this.scheduleGc();
  }

  private scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.save().catch((err) => console.error("[jav] no se pudo guardar el chat:", err)), 500);
  }

  save(): Promise<void> {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    this.saving = this.saving.catch(() => {}).then(async () => {
      const tmp = `${this.file}.tmp`;
      // Contiene tus prompts: solo legible por tu usuario.
      await writeFile(tmp, JSON.stringify(this.list(), null, 1), { mode: 0o600 });
      await chmod(tmp, 0o600);
      await rename(tmp, this.file);
    });
    return this.saving;
  }
}

/**
 * Ajustes del Crítico de variantes: solo lectura, sin plan ni exportar ni remotas. Su rol ya le da `READ_TOOLS`;
 * esto lo mantiene igual aunque un turno siguiente llegue con otros permisos.
 */
function judgeSettings(settings: AgentSettings): AgentSettings {
  return { ...settings, plan: false, permissions: { level: "read", export: false, remoteImages: false } };
}

/** Nombre de una firma `Nombre · Rol` (los nombres no pueden llevar «·»). */
function nameOf(agent: unknown): string {
  return typeof agent === "string" ? (agent.split(" · ")[0] ?? "").trim() : "";
}
