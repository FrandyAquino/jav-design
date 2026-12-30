import type { AgentProvider, ChatThread } from "../../core/agents/chat.ts";
import type { PickAction } from "../../core/agents/variants.ts";
import type { GroupRecoveryAction } from "../../core/editorProtocol.ts";
import { EDITOR_SIGNATURE, EXTERNAL_SIGNATURE, isPersonSignature } from "../../core/agents/signature.ts";
import {
  BY_MAX,
  CONTAINER_GAP,
  MAX_RUNNING_GROUP_AGENTS,
  MAX_WAIT_SECONDS,
  MCP_AGENT_MINUTES,
  MCP_BUDGET_DEFAULT,
  MCP_BUDGET_MAX,
  MCP_BUDGET_MIN,
  containerName,
  modelShortLabel,
  newGroupId,
  parseLaunchSpec,
  pickColorSlots,
  planContainers,
  type LaunchSpec,
  type ThreadGroup,
} from "../../core/agents/group.ts";
import { branchCount, columnOf, planDesignContainers, settleDesignOps } from "../../core/agents/arrange.ts";
import { seedBlock, type SeedMemory } from "../../core/agents/artDirection.ts";
import type { OrchestraPlan } from "../../core/agents/orchestra.ts";
import { groupSettings, parseSettings, type AgentSettings } from "../../core/agents/settings.ts";
import type { Zone } from "../../core/agents/zones.ts";
import { newId } from "../../core/model/id.ts";
import { collectIds, locate } from "../../core/model/tree.ts";
import type { JavDocument, Variable } from "../../core/model/types.ts";
import type { DocStore } from "../storage/documents.ts";
import { groupBrief } from "./prompts.ts";
import type { AgentRunner } from "./runner.ts";
import { lastAssistant, push } from "./transcript.ts";
import {
  createVariantsFlow,
  planVariantLaunch,
  reserveCopies,
  runState,
  variantAgentFields,
  variantBriefOf,
  variantGroupFields,
  variantLaunchProblem,
  type AgentRunState,
  type PickResult,
  type VariantsStatus,
} from "./variantsFlow.ts";
import { BATCH_GUARD } from "../api/batchGuard.ts";
import { recoveryHash } from "./orchestraRecovery.ts";
import type { OrchestraRecoveryInfo } from "./orchestraRecovery.ts";
import { createOrchestra } from "./orchestraFlow.ts";

export { runState, type AgentRunState, type PickResult, type VariantsStatus };

// Lanzador de agentes en paralelo (spec 021 · D9, D11): lo comparten el editor (`agent:launch`) y el MCP
// (`spawnAgents`). Orden fijo: validar → límites → nombres → colores → adjuntos → contenedores en UN lote →
// `sendGrouped` por agente (con su reloj, si es MCP). Si el lote de contenedores falla, no se lanza a nadie; si falla
// un agente después, se detiene y quita a los lanzados y se quitan los contenedores con otro lote firmado igual (ni
// medio grupo ni frames vacíos). En Variantes (spec 019) los contenedores son copias del origen y hay juez y
// elección: esa parte vive en `variantsFlow.ts`.

export type LaunchOrigin = ThreadGroup["origin"];

/** Lo que el lanzador usa del runner (un `AgentRunner` real o un doble de pruebas). */
export type LauncherRunner = Pick<
  AgentRunner,
  "threads" | "createRecoveryMarker" | "providers" | "reserveNames" | "releaseNames" | "checkAttachments" | "sendGrouped" | "sendJudge" | "submit" | "note" | "markPicked" | "stop" | "remove" | "runningGrouped" | "on" | "off"
>;

type RpcCall = (params: Record<string, unknown>) => Promise<unknown>;

/** Temporizadores inyectables (las pruebas los disparan a mano). */
export interface LauncherTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface LauncherDeps {
  recoveryFile?: string;
  runner: LauncherRunner;
  /** El RPC real (`createRpc`): reserva con `batch` (todo o nada) y mide la página con `findSpace`. */
  rpc: Partial<Record<string, RpcCall>>;
  store: Pick<DocStore, "active" | "get">;
  /** Ids de los contenedores, libres en `doc` (por defecto `newId`). */
  ids?: (doc: JavDocument, n: number) => string[];
  /** Reloj en ms (ids de grupo y `deadline`). */
  now?: () => number;
  timers?: LauncherTimers;
  /** Direcciones de arte sorteadas; sin ella, los encargos van sin punto de partida. */
  seeds?: SeedMemory;
  /** Tras cada lanzamiento correcto (main.ts difunde `agent:group` si `origin === "mcp"`). */
  onLaunch?: (event: LaunchEvent) => void;
}

export interface LaunchOptions {
  /** Firma de quien lanza por MCP (va al lote de contenedores y a `group.by`). El editor firma como «Tú». */
  by?: string;
  /** Documento de los contenedores; por defecto el activo. */
  docId?: string;
}

export interface LaunchedAgent {
  threadId: string;
  name: string;
  provider: AgentProvider;
  model: string;
  color: number;
  zoneId: string;
  zoneName: string;
  part?: string;
  /** Solo Variantes: dirección (= etiqueta del contenedor) y estilo del catálogo (eje `style`). */
  direction?: string;
  style?: string;
}

export interface LaunchResult {
  groupId: string;
  origin: LaunchOrigin;
  docId: string;
  /** Lanzados ya. Con orquestador, vacío hasta que planifica; una a una, solo el primero. */
  agents: LaunchedAgent[];
  /** Solo Variantes: el frame de partida. */
  sourceId?: string;
  /** Spec 065: hilo del orquestador (planifica, dirige y revisa). */
  leadThreadId?: string;
}

/** Lanzamiento interno del orquestador (spec 065): nunca llega del cliente. */
export interface InternalLaunch {
  /** Id de grupo ya apartado por el orquestador (su hilo lo lleva en `judge.groupId`). */
  groupId?: string;
  /** Bloque extra del brief de cada agente (encargo o dirección del orquestador). */
  extras?: readonly (string | undefined)[];
  /** Plan del coordinador: colocación, fondo y variables de «un solo diseño». */
  plan?: OrchestraPlan;
}

export interface LaunchEvent {
  groupId: string;
  origin: LaunchOrigin;
  by: string;
  count: number;
  threadIds: string[];
}

export interface GroupStatus {
  groupId: string;
  /** Trabajando ahora: miembros y, en Variantes, el Crítico. */
  running: number;
  agents: { threadId: string; name: string; status: AgentRunState; zoneId: string; summary: string }[];
  /** Solo Variantes: origen, juez (estado, notas y recomendada) y la elegida. */
  variants?: VariantsStatus;
  recovery?: OrchestraRecoveryInfo;
}

export interface Launcher {
  recover(groupId: string, action: GroupRecoveryAction, origin: LaunchOrigin): Promise<void>;
  launch(raw: unknown, origin: LaunchOrigin, options?: LaunchOptions): Promise<LaunchResult>;
  /** Estado del grupo; espera hasta `waitSeconds` (0…50) a que no quede ninguno trabajando. */
  status(groupId: string, waitSeconds?: number, origin?: LaunchOrigin): Promise<GroupStatus>;
  /**
   * Crítico de variantes a mano (V6): un hilo juez nuevo o un turno nuevo en el que ya hay. Errores: grupo de
   * otro origen o inexistente, alguien trabajando, juez trabajando, < 2 terminadas, tope de 6.
   */
  judge(groupId: string, origin: LaunchOrigin): Promise<{ threadId: string }>;
  /** «Usar esta variante» (V7): un lote firmado (un ⌘Z) y `markPicked`. MCP: `by` firma el lote. */
  pick(groupId: string, zoneId: string, action: PickAction, origin: LaunchOrigin, options?: { by?: string }): Promise<PickResult>;
  /** Detiene a los del grupo que trabajan, juez incluido (o solo `threadIds`). Devuelve los ids detenidos. */
  stopGroup(groupId: string, options?: { threadIds?: readonly string[]; origin?: LaunchOrigin }): string[];
  /** Suelta temporizadores, esperas y oyentes (apagado del servidor). */
  dispose(): void;
}

/** Un agente listo para su primer turno (todo validado y su contenedor reservado). */
export interface PreparedMember {
  index: number;
  provider: AgentProvider;
  settings: AgentSettings;
  group: ThreadGroup;
  name: string;
  /** Brief completo de `groupBrief` + extra del orquestador. */
  brief: string;
  task: string;
  review: number;
  withSelection?: boolean;
  attachments?: LaunchSpec["attachments"];
}

export const SUMMARY_MAX = 1000;
export const TIMEOUT_STATUS = `Tiempo agotado (${MCP_AGENT_MINUTES} min)`;
/** Error de `status`/`stopGroup` con un grupo sin hilos (messages.ts lo ignora al detener desde el editor). */
export const GROUP_NOT_FOUND = "Ese grupo no existe";
export const NOT_ACTIVE = "Solo se pueden lanzar agentes en el documento abierto en Jav Design: ábrelo primero.";
const DOC_ID = /^[a-z0-9][a-z0-9-]{0,127}$/;

/** Firma de quien lanza por MCP: una línea sin control, recortada (va al lote, a la UI y a `.agents.json`). */
const cleanSignature = (raw: unknown): string =>
  typeof raw === "string" ? raw.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, BY_MAX).trim() : "";

/**
 * Firma de un lanzamiento MCP: nunca la de la persona. «Tú» (en cualquier forma) firmaría el lote de
 * contenedores y el aviso «Tú lanzó 3 agentes» en nombre de quien usa el editor.
 */
const externalSignature = (raw: unknown): string => {
  const by = cleanSignature(raw);
  const bare = by.normalize("NFC").split(" · ")[0]!.trim().toLocaleLowerCase("es");
  return by && bare !== EDITOR_SIGNATURE.toLocaleLowerCase("es") && !isPersonSignature(by) ? by : EXTERNAL_SIGNATURE;
};

const realTimers: LauncherTimers = {
  set(fn, ms) {
    const t = setTimeout(fn, ms);
    t.unref?.();
    return t;
  },
  clear: (handle) => clearTimeout(handle as NodeJS.Timeout),
};

const defaultIds = (doc: JavDocument, n: number): string[] => {
  const taken = collectIds(doc);
  return Array.from({ length: n }, () => newId(taken));
};

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Ajustes efectivos de un agente: los de la persona (editor) o los fijos del MCP (D9 · 4): diseño, sin
 * exportar, sin imágenes remotas, sin plan y, en Claude, presupuesto por turno 1 USD por defecto (máx. 5).
 */
export function launchSettings(provider: AgentProvider, raw: unknown, origin: LaunchOrigin): AgentSettings {
  const parsed = groupSettings(parseSettings(provider, raw));
  if (origin !== "mcp") return parsed;
  const wanted = parsed.budgetUsd ?? MCP_BUDGET_DEFAULT;
  const budget = Math.min(MCP_BUDGET_MAX, Math.max(MCP_BUDGET_MIN, wanted));
  return {
    ...parsed,
    plan: false,
    permissions: { level: "design", export: false, remoteImages: false },
    budgetUsd: provider === "claude" ? Math.round(budget * 100) / 100 : null,
  };
}

/** Último mensaje del Diseñador (o el último error), recortado a `SUMMARY_MAX`. */
export function runSummary(thread: ChatThread): string {
  const said = lastAssistant(thread, "designer");
  const text = thread.status === "error" || !said ? (thread.items.findLast((i) => i.kind === "error")?.text ?? said) : said;
  return text.length > SUMMARY_MAX ? `${text.slice(0, SUMMARY_MAX - 1)}…` : text;
}

export function createLauncher(deps: LauncherDeps): Launcher {
  const { runner, rpc, store } = deps;
  const ids = deps.ids ?? defaultIds;
  const now = deps.now ?? Date.now;
  const timers = deps.timers ?? realTimers;
  const rpcCall = (method: "batch" | "findSpace", params: Record<string, unknown>) => {
    const fn = rpc[method];
    if (!fn) throw new Error(`falta el método RPC "${method}"`);
    return fn(params);
  };
  /** threadId → temporizador del límite de reloj (solo MCP). */
  const deadlines = new Map<string, unknown>();
  /** Esperas de `status` pendientes: `dispose` las suelta. */
  const waiters = new Set<() => void>();
  /** Un lanzamiento a la vez: dos llamadas simultáneas no pueden pasar los topes con la misma cuenta. */
  let queue: Promise<unknown> = Promise.resolve();

  const clearDeadline = (threadId: string) => {
    const handle = deadlines.get(threadId);
    if (handle === undefined) return;
    timers.clear(handle);
    deadlines.delete(threadId);
  };
  const onRemoved = (threadId: string) => clearDeadline(threadId);
  runner.on("removed", onRemoved);
  // Terminado el trabajo del agente MCP, su reloj sobra: si la persona sigue la conversación después, no se la corta.
  const onThread = (thread: ChatThread) => {
    if (thread.status !== "running" && deadlines.has(thread.id)) clearDeadline(thread.id);
  };
  runner.on("thread", onThread);

  const groupThreads = (groupId: string): ChatThread[] =>
    [...runner.threads.values()].filter((t) => t.group?.id === groupId).sort((a, b) => a.group!.index - b.group!.index);

  /** Hilos del grupo, solo si existe y es del origen pedido (los del editor son de la persona: D9). */
  const ownGroup = (groupId: string, origin?: LaunchOrigin): ChatThread[] => {
    const threads = typeof groupId === "string" ? groupThreads(groupId) : [];
    if (!threads.length || (origin && threads[0]!.group!.origin !== origin)) throw new Error(GROUP_NOT_FOUND);
    return threads;
  };

  const timeOut = (threadId: string, groupId: string) => {
    deadlines.delete(threadId);
    const thread = runner.threads.get(threadId);
    // Miembro del grupo o su Crítico de variantes.
    if (!thread || (thread.group?.id ?? thread.judge?.groupId) !== groupId || thread.status !== "running") return;
    // Antes de parar: el runner añade «Detenido» al cerrar el proceso y emite el hilo.
    push(thread, { kind: "status", text: TIMEOUT_STATUS, role: thread.judge ? "critic" : "designer" });
    runner.stop(threadId);
  };

  const armDeadline = (threadId: string, groupId: string) => {
    clearDeadline(threadId);
    deadlines.set(threadId, timers.set(() => timeOut(threadId, groupId), MCP_AGENT_MINUTES * 60_000));
  };

  /** Grupo MCP vivo (un miembro o su juez trabajando) distinto de `except`, o null (D9 · 3, V6). */
  const liveMcpGroup = (except: string): string | null => {
    for (const t of runner.threads.values()) {
      if (t.status !== "running") continue;
      const id = t.group?.origin === "mcp" ? t.group.id : t.judge?.origin === "mcp" ? t.judge.groupId : null;
      if (id && id !== except) return id;
    }
    return null;
  };

  /**
   * Miembros del grupo de `origin`; un grupo que aún solo tiene orquestador (planificando) también cuenta, con el
   * origen de su orquestador. Si no existe o es de otro origen → «Ese grupo no existe».
   */
  const ownOrLead = (groupId: string, origin?: LaunchOrigin): ChatThread[] => {
    const members = typeof groupId === "string" ? groupThreads(groupId) : [];
    if (members.length) return ownGroup(groupId, origin);
    const lead = orchestra.leadOf(groupId);
    if (!lead || (origin && lead.judge!.origin !== origin)) throw new Error(GROUP_NOT_FOUND);
    return [];
  };

  /** Un lanzamiento (o juez, o elección) a la vez: dos llamadas simultáneas no pasan los topes con la misma cuenta. */
  const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn);
    queue = run.catch(() => undefined);
    return run;
  };
  /** Esperas de `status` que hay que volver a mirar sin evento del runner (juez automático que no arrancó). */
  const pokes = new Set<() => void>();

  const flow = createVariantsFlow({
    runner,
    store,
    batch: (params) => rpcCall("batch", params),
    now,
    ownGroup,
    settingsFor: (provider, raw, origin) => launchSettings(provider, raw, origin),
    liveMcpGroup,
    armDeadline,
    enqueue,
    externalSignature: EXTERNAL_SIGNATURE,
    poke: () => {
      for (const p of [...pokes]) p();
    },
    // Una a una: el juez espera a la última variación (spec 065 · D5).
    pending: (groupId) => orchestra.busy(groupId) || orchestra.pendingSequence(groupId),
  });

  /** Primer turno de un agente preparado (con su reloj si es MCP). */
  const sendMember = async (m: PreparedMember): Promise<ChatThread> => {
    const thread = await runner.sendGrouped(
      {
        provider: m.provider,
        settings: m.settings,
        prompt: m.task,
        review: m.review,
        ...(m.withSelection !== undefined ? { withSelection: m.withSelection } : {}),
        ...(m.attachments?.length ? { attachments: m.attachments } : {}),
      },
      m.group,
      m.name,
      m.brief,
    );
    // El reloj arranca con su turno, no al terminar de lanzar al grupo (y no si ya acabó o falló al empezar).
    if (m.group.origin === "mcp" && thread.status === "running") armDeadline(thread.id, m.group.id);
    return thread;
  };

  const orchestra = createOrchestra({
    recoveryFile: deps.recoveryFile,
    runner,
    store,
    now,
    enqueue,
    poke: () => {
      for (const p of [...pokes]) p();
    },
    launch: (raw, origin, options, internal) => doLaunch(raw, origin, options, internal),
    sendMember,
    dropZones: async (docId, zoneIds, hashes) => {
      const doc = await store.get(docId);
      const ops = zoneIds.filter((id) => locate(doc, id)).map((id) => ({ op: "delete" as const, id }));
      if (ops.length) await rpcCall("batch", { docId, ops, intent: "Quitar variaciones sin lanzar", agent: EDITOR_SIGNATURE,
        [BATCH_GUARD]: (current: JavDocument) => {
          if (zoneIds.some(id => recoveryHash(locate(current, id)?.node ?? null) !== hashes[id])) throw new Error("Las variaciones cambiaron; se conservan sin borrar");
        },
      });
    },
    ...(deps.seeds ? { seeds: deps.seeds } : {}),
    settle: async (docId, parts) => {
      const doc = await store.get(docId);
      const ops = settleDesignOps(parts.map((p) => ({ ...p, node: locate(doc, p.id)?.node })));
      if (ops.length) await rpcCall("batch", { docId, ops, intent: "Unir las partes del diseño", agent: EDITOR_SIGNATURE });
    },
    sequenceEnded: (groupId) => flow.recheck(groupId),
    checkRoom: (n) => {
      const running = runner.runningGrouped();
      if (running + n > MAX_RUNNING_GROUP_AGENTS) throw new Error(`Ya hay ${running} agentes trabajando en paralelo; detén alguno para lanzar más.`);
    },
  });

  /** Límites de D9 · 3 con los hilos de ahora. */
  const checkLimits = (spec: LaunchSpec, origin: LaunchOrigin) => {
    // Una a una solo trabaja uno a la vez.
    const n = spec.variant?.sequential ? 1 : spec.agents.length;
    const running = runner.runningGrouped();
    if (running + n > MAX_RUNNING_GROUP_AGENTS) {
      const free = Math.max(0, MAX_RUNNING_GROUP_AGENTS - running);
      throw new Error(
        free > 0
          ? `Ya hay ${running} agentes trabajando en paralelo; puedes lanzar ${free} más o detener alguno.`
          : `Ya hay ${running} agentes trabajando en paralelo; detén alguno para lanzar más.`,
      );
    }
    if (origin === "mcp") {
      const live = liveMcpGroup("");
      if (live) throw new Error(`Ya hay un grupo lanzado por un agente externo trabajando (${live}); espera o detenlo con jav_stop_agents.`);
    }
    const available = new Set(runner.providers().filter((p) => p.available).map((p) => p.id));
    for (const a of spec.agents) {
      if (!available.has(a.provider)) throw new Error(a.provider === "codex" ? "Codex no está instalado" : "Claude Code no está instalado");
    }
  };

  /**
   * Dirección de arte de cada agente. Repartir: la misma para todos (es una sola pieza), salvo que el coordinador ya
   * la fijara. Lado a lado: una distinta por agente. Variantes: solo en el eje creativo o en modo Experimento, y si
   * el coordinador no escribió ya las direcciones.
   */
  const memberArt = (spec: LaunchSpec, settings: readonly AgentSettings[], internal: InternalLaunch): string[] => {
    const { seeds } = deps;
    if (!seeds || internal.extras) return [];
    const kind = (i: number) => (settings[i]?.experiment ? "experiment" as const : "base" as const);
    if (spec.mode === "split") {
      const shared = seedBlock(seeds.next(kind(0)));
      return spec.agents.map(() => shared);
    }
    if (spec.mode === "compare") return spec.agents.map((_, i) => seedBlock(seeds.next(kind(i))));
    return spec.agents.map((_, i) => (spec.variant?.axis === "creative" || settings[i]?.experiment ? seedBlock(seeds.next("experiment")) : ""));
  };

  async function doLaunch(raw: unknown, origin: LaunchOrigin, options: LaunchOptions, internal: InternalLaunch = {}): Promise<LaunchResult> {
    const spec = parseLaunchSpec(raw);
    // Con orquestador (spec 065) primero planifica él: los agentes se lanzan luego con su plan.
    if (!internal.groupId && orchestra.wants(spec)) return orchestra.start(spec, raw, origin, options);
    checkLimits(spec, origin);
    // Ajustes validados antes de tocar el documento: un modelo desconocido no deja contenedores huérfanos.
    const settings = spec.agents.map((a) => launchSettings(a.provider, a.settings, origin));
    const n = spec.agents.length;
    const signer = origin === "editor" ? EDITOR_SIGNATURE : externalSignature(options.by);
    const docId = options.docId || store.active;
    // Misma forma que exige `parseThreadGroup`: si no, se reservarían contenedores para hilos que no se crean.
    if (!DOC_ID.test(docId)) throw new Error("documento no válido");
    // Solo en el documento abierto: los agentes trabajan en el activo (su `docId` por defecto) y la zona solo
    // restringe en `group.docId`; con contenedores en otro documento escribirían sin zona en el activo. Además,
    // la persona tiene que verlos trabajar (D9 · 2).
    if (docId !== store.active) throw new Error(NOT_ACTIVE);
    // Variantes: el origen tiene que servir (y estar en este documento) antes de reservar nada.
    const variants = spec.mode === "variants";
    if (variants) {
      const problem = variantLaunchProblem(spec, await store.get(docId));
      if (problem) throw new Error(problem);
    }
    // Desde el MCP: sin crítica, sin adjuntos de la persona y con el banco de nombres por defecto.
    const review = origin === "mcp" ? 0 : (spec.review ?? 0);
    const attachments = origin === "mcp" ? undefined : spec.attachments;

    const names = runner.reserveNames(n, origin === "mcp" ? undefined : spec.agentNames);
    if (names.length !== n) {
      runner.releaseNames(names);
      throw new Error("no hay nombres libres para tantos agentes");
    }
    const launched: ChatThread[] = [];
    /** Contenedores del lote confirmado: si algo falla después, hay que quitarlos. */
    let zoneIds: string[] | undefined;
    /** «Un solo diseño»: raíz que contiene todos los contenedores y variables que aporta el plan. */
    let designRoot: string | undefined;
    let sharedVariables: Record<string, Variable> | undefined;
    try {
      const all = [...runner.threads.values()];
      const colors = pickColorSlots(all.filter((t) => t.group && t.status === "running").map((t) => t.group!.color), n);
      const groupId = internal.groupId ?? newGroupId(now(), [...all.map((t) => t.group?.id ?? t.judge?.groupId ?? ""), ...orchestra.groupIds()].filter(Boolean));

      // Adjuntos antes del lote: uno caducado no puede dejar N contenedores vacíos.
      for (const agent of spec.agents) await runner.checkAttachments(agent.provider, attachments);

      // ── Contenedores: un solo lote firmado (un ⌘Z los quita). Si falla, nadie se lanza.
      const doc = await store.get(docId);
      const vplan = variants ? planVariantLaunch(spec, doc, names) : undefined;
      const labels = vplan
        ? vplan.labels
        : spec.agents.map((a, i) => (spec.mode === "split" ? (a.part ?? "") : modelShortLabel(a.provider, settings[i]!.model)));
      if (vplan) {
        zoneIds = await reserveCopies(vplan, (ops, intent) => rpcCall("batch", { docId, ops, intent, agent: signer }));
      } else {
        const target = spec.target ?? { kind: "screens", preset: "desktop" };
        let plan: ReturnType<typeof planContainers>;
        const freeSpace = async () => {
          const space = (await rpcCall("findSpace", { docId, gap: CONTAINER_GAP })) as { x?: unknown; page?: unknown };
          const x = typeof space?.x === "number" && Number.isFinite(space.x) ? space.x : 0;
          return { x, ...(typeof space?.page === "string" ? { page: space.page } : {}) };
        };
        if (target.kind === "screens") {
          const { x, ...page } = await freeSpace();
          plan = planContainers({ target, labels, names, ids: ids(doc, n), rightEdge: x - CONTAINER_GAP, ...page });
        } else if (target.kind === "design") {
          const lead = internal.plan?.parts.length === n ? internal.plan : undefined;
          const layout = lead?.layout ?? columnOf(n);
          const all = ids(doc, n + 1 + branchCount(layout));
          const frameIds = all.slice(n);
          designRoot = frameIds[0];
          plan = {
            ids: all.slice(0, n),
            ops: planDesignContainers({
              preset: target.preset, title: lead?.name ?? "Diseño", labels, names, layout, ids: all.slice(0, n), frameIds,
              ...(await freeSpace()), ...(lead ? { widths: lead.parts.map((p) => p.width) } : {}), ...(lead?.background ? { background: lead.background } : {}),
            }),
          };
        } else {
          const parent = locate(doc, target.parentId)?.node;
          plan = planContainers({ target, labels, names, ids: ids(doc, n), rightEdge: 0, ...(parent ? { parent } : {}) });
        }
        // Las variables del plan entran con el marco: todos dibujan ya con ellas. Nunca pisan las que hay, tampoco una
        // creada mientras se preparaba el lote: si cambiaron, se vuelve a mirar.
        const tokens = target.kind === "design" ? Object.entries(internal.plan?.tokens ?? {}) : [];
        for (let attempt = 0; ; attempt++) {
          const { variables } = tokens.length ? await store.get(docId) : doc;
          const fresh = tokens.filter(([name]) => !Object.hasOwn(variables, name));
          sharedVariables = fresh.length ? Object.fromEntries(fresh) : undefined;
          try {
            await rpcCall("batch", { docId, ops: plan.ops, ...(sharedVariables ? { variables: sharedVariables, expectedVariables: JSON.stringify(variables) } : {}), intent: designRoot ? "Preparar el diseño" : `Reservar ${n} ${n === 1 ? "contenedor" : "contenedores"}`, agent: signer });
            break;
          } catch (err) {
            if (!sharedVariables || attempt >= 3 || !(err instanceof Error) || !err.message.startsWith("Las variables cambiaron")) throw err;
          }
        }
        zoneIds = plan.ids;
      }
      const task = vplan ? vplan.task : spec.task;

      const zones: Zone[] = zoneIds.map((zoneId, i) => ({ zoneId, name: containerName(names[i]!, labels[i]!) }));
      const deadline = origin === "mcp" ? new Date(now() + MCP_AGENT_MINUTES * 60_000).toISOString() : undefined;
      const prepared: PreparedMember[] = [];
      const art = memberArt(spec, settings, internal);
      for (let i = 0; i < n; i++) {
        const agent = spec.agents[i]!;
        const group: ThreadGroup = {
          id: groupId,
          mode: spec.mode,
          index: i,
          size: n,
          color: colors[i]!,
          zoneId: zones[i]!.zoneId,
          docId,
          zoneName: zones[i]!.name,
          origin,
          ...(spec.mode === "split" && agent.part ? { part: agent.part } : {}),
          ...(vplan ? variantGroupFields(vplan, i) : {}),
          ...(origin === "mcp" ? { by: signer, deadline } : {}),
        };
        const peers = names.map((name, k) => ({ name, label: labels[k]! })).filter((_, k) => k !== i);
        const base = groupBrief({ mode: spec.mode, part: agent.part, zone: zones[i]!, peers, size: n, ...(vplan ? { variant: variantBriefOf(vplan, i) } : {}) });
        const extra = internal.extras?.[i];
        prepared.push({
          index: i,
          provider: agent.provider,
          settings: settings[i]!,
          group,
          name: names[i]!,
          brief: [base, extra, art[i]].filter(Boolean).join("\n"),
          task,
          review,
          ...(spec.withSelection !== undefined ? { withSelection: spec.withSelection } : {}),
          ...(attachments?.length ? { attachments } : {}),
        });
      }
      // Una a una (spec 065 · D5): el primero ahora; los demás, cada uno al terminar el anterior.
      const sequential = !!spec.variant?.sequential && n > 1;
      if (sequential) await orchestra.sequence(groupId, prepared.slice(1));
      for (const member of sequential ? prepared.slice(0, 1) : prepared) launched.push(await sendMember(member));
      const result: LaunchResult = {
        groupId,
        origin,
        docId,
        agents: launched.map((t, i) => ({
          threadId: t.id,
          name: names[i]!,
          provider: t.provider,
          model: t.model,
          color: colors[i]!,
          zoneId: zones[i]!.zoneId,
          zoneName: zones[i]!.name,
          ...(spec.mode === "split" && spec.agents[i]!.part ? { part: spec.agents[i]!.part } : {}),
          ...(vplan ? variantAgentFields(vplan, i) : {}),
        })),
        ...(vplan ? { sourceId: vplan.info.sourceId } : {}),
      };
      // Con todos lanzados (el grupo ya está completo); si ya terminaron todos, `watch` lanza al juez en el acto.
      if (vplan?.info.judge) flow.watch(groupId);
      deps.onLaunch?.({ groupId, origin, by: signer, count: n, threadIds: launched.map((t) => t.id) });
      return result;
    } catch (err) {
      runner.releaseNames(names);
      if (!zoneIds) throw err;
      orchestra.cancel(internal.groupId ?? "");
      // Falló un agente tras reservar (raro: todo se valida antes). Los ya lanzados se detienen y se quitan: su
      // contenedor desaparece y una conversación de grupo sin zona ni compañeros no tiene sentido; así sus
      // nombres quedan libres para reintentar.
      for (const t of launched) {
        clearDeadline(t.id);
        runner.remove(t.id);
      }
      const reservedIds = designRoot ? [designRoot] : zoneIds;
      let cleaned = true;
      try {
        const left = await store.get(docId);
        const ops = reservedIds.filter((id) => locate(left, id)).map((id) => ({ op: "delete" as const, id }));
        if (ops.length) await rpcCall("batch", { docId, ops, intent: "Quitar contenedores reservados", agent: signer });
      } catch {
        cleaned = false;
      }
      const stopped = launched.length ? " Se detuvo a los que ya habían empezado." : "";
      const left = cleaned ? "" : " No se pudieron quitar los contenedores reservados: bórralos a mano.";
      throw new Error(`No se pudo lanzar el grupo: ${errText(err)}.${stopped}${left}`);
    }
  }

  /** Alguien del grupo trabajando: miembros, su juez o un juez automático a punto de arrancar. */
  const anyRunning = (groupId: string) => groupThreads(groupId).some((t) => t.status === "running") || flow.busy(groupId) || orchestra.busy(groupId);

  const waitIdle = (groupId: string, ms: number) =>
    new Promise<void>((resolve) => {
      if (ms <= 0 || !anyRunning(groupId)) return resolve();
      let handle: unknown;
      const done = () => {
        runner.off("thread", check);
        runner.off("removed", check);
        pokes.delete(check);
        timers.clear(handle);
        waiters.delete(done);
        resolve();
      };
      const check = () => {
        if (!anyRunning(groupId)) done();
      };
      waiters.add(done);
      pokes.add(check);
      runner.on("thread", check);
      runner.on("removed", check);
      handle = timers.set(done, ms);
    });

  return {
    launch: (raw, origin, options = {}) => enqueue(() => doLaunch(raw, origin, options)),

    async recover(groupId, action, origin) {
      ownOrLead(groupId, origin);
      await orchestra.recover(groupId, action);
      const thread = orchestra.leadOf(groupId) ?? groupThreads(groupId)[0];
      if (thread) runner.note(thread.id, action === "resume" ? "Orquestación reanudada desde el estado actual" : "Recuperación cancelada; se conserva el trabajo realizado", thread.judge ? "critic" : "designer");
    },

    judge: (groupId, origin) => flow.judge(groupId, origin),

    pick(groupId, zoneId, action, origin, options = {}) {
      const signer = origin === "editor" ? EDITOR_SIGNATURE : externalSignature(options.by);
      return flow.pick(groupId, zoneId, action, origin, signer);
    },

    async status(groupId, waitSeconds = 0, origin) {
      ownOrLead(groupId, origin);
      const wait = Math.max(0, Math.min(MAX_WAIT_SECONDS, Number.isFinite(waitSeconds) ? waitSeconds : 0));
      await waitIdle(groupId, wait * 1000);
      // Releído tras la espera: alguno pudo borrarse mientras tanto.
      const threads = groupThreads(groupId);
      const agents = threads.map((t) => ({ threadId: t.id, name: t.agentName ?? "", status: runState(t), zoneId: t.group!.zoneId, summary: runSummary(t) }));
      const variants = flow.status(groupId);
      const running = agents.filter((a) => a.status === "running").length + (variants?.judge?.status === "running" ? 1 : 0) + (orchestra.leadRunning(groupId) ? 1 : 0);
      const recovery = orchestra.recovery(groupId);
      return { groupId, running, agents, ...(variants ? { variants } : {}), ...(recovery ? { recovery } : {}) };
    },

    stopGroup(groupId, options = {}) {
      // «Detener todos» también detiene al Crítico de variantes, al orquestador y lo que faltaba por lanzar. El origen
      // se comprueba antes de tocar nada: un agente externo no detiene ni cancela el grupo de la persona.
      const members = ownOrLead(groupId, options.origin);
      const judge = flow.judgeOf(groupId);
      const lead = orchestra.leadOf(groupId);
      if (!options.threadIds) orchestra.cancel(groupId);
      const threads = [...members, ...(judge ? [judge] : []), ...(lead ? [lead] : [])];
      const only = options.threadIds ? new Set(options.threadIds) : null;
      const stopped: string[] = [];
      for (const t of threads) {
        if (only && !only.has(t.id)) continue;
        clearDeadline(t.id);
        if (t.status !== "running") continue;
        runner.stop(t.id);
        stopped.push(t.id);
      }
      return stopped;
    },

    dispose() {
      for (const handle of deadlines.values()) timers.clear(handle);
      deadlines.clear();
      for (const done of [...waiters]) done();
      flow.dispose();
      orchestra.dispose();
      runner.off("removed", onRemoved);
      runner.off("thread", onThread);
    },
  };
}
