import type { AgentProvider, ChatThread } from "../../core/agents/chat.ts";
import {
  BY_MAX,
  CONTAINER_GAP,
  MAX_RUNNING_GROUP_AGENTS,
  MCP_AGENT_MINUTES,
  containerName,
  modelShortLabel,
  newGroupId,
  parseLaunchSpec,
  pickColorSlots,
  planContainers,
  type LaunchSpec,
  type ThreadGroup,
} from "../../core/agents/group.ts";
import { groupSettings, parseSettings, type AgentSettings } from "../../core/agents/settings.ts";
import type { Zone } from "../../core/agents/zones.ts";
import { newId } from "../../core/model/id.ts";
import { collectIds, locate } from "../../core/model/tree.ts";
import type { JavDocument } from "../../core/model/types.ts";
import type { DocStore } from "../storage/documents.ts";
import { groupBrief } from "./prompts.ts";
import type { AgentRunner } from "./runner.ts";
import { lastAssistant, push } from "./transcript.ts";

// Lanzador de agentes en paralelo (spec 017 · D9, D11): lo comparten el editor (`agent:launch`) y el MCP
// (`spawnAgents`), y 2.2 (variantes) lo reutilizará con otro modo. Orden fijo: validar → límites → nombres →
// colores → adjuntos → contenedores en UN lote → `sendGrouped` por agente (con su reloj, si es MCP). Si el lote de
// contenedores falla, no se lanza a nadie; si falla un agente después, se detiene y quita a los lanzados y se quitan
// los contenedores con otro lote firmado igual (ni medio grupo ni frames vacíos).

export type LaunchOrigin = ThreadGroup["origin"];

/** Lo que el lanzador usa del runner (un `AgentRunner` real o un doble de pruebas). */
export type LauncherRunner = Pick<
  AgentRunner,
  "threads" | "providers" | "reserveNames" | "releaseNames" | "checkAttachments" | "sendGrouped" | "stop" | "remove" | "runningGrouped" | "on" | "off"
>;

type RpcCall = (params: Record<string, unknown>) => Promise<unknown>;

/** Temporizadores inyectables (las pruebas los disparan a mano). */
export interface LauncherTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface LauncherDeps {
  runner: LauncherRunner;
  /** El RPC real (`createRpc`): reserva con `batch` (todo o nada) y mide la página con `findSpace`. */
  rpc: Partial<Record<string, RpcCall>>;
  store: Pick<DocStore, "active" | "get">;
  /** Ids de los contenedores, libres en `doc` (por defecto `newId`). */
  ids?: (doc: JavDocument, n: number) => string[];
  /** Reloj en ms (ids de grupo y `deadline`). */
  now?: () => number;
  timers?: LauncherTimers;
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
}

export interface LaunchResult {
  groupId: string;
  origin: LaunchOrigin;
  docId: string;
  agents: LaunchedAgent[];
}

export interface LaunchEvent {
  groupId: string;
  origin: LaunchOrigin;
  by: string;
  count: number;
  threadIds: string[];
}

export type AgentRunState = "running" | "done" | "error" | "stopped";

export interface GroupStatus {
  groupId: string;
  running: number;
  agents: { threadId: string; name: string; status: AgentRunState; zoneId: string; summary: string }[];
}

export interface Launcher {
  launch(raw: unknown, origin: LaunchOrigin, options?: LaunchOptions): Promise<LaunchResult>;
  /** Estado del grupo; espera hasta `waitSeconds` (0…50) a que no quede ninguno trabajando. */
  status(groupId: string, waitSeconds?: number, origin?: LaunchOrigin): Promise<GroupStatus>;
  /** Detiene a los del grupo que trabajan (o solo `threadIds`). Devuelve los ids detenidos. */
  stopGroup(groupId: string, options?: { threadIds?: readonly string[]; origin?: LaunchOrigin }): string[];
  /** Suelta temporizadores, esperas y oyentes (apagado del servidor). */
  dispose(): void;
}

/** Firma del editor en el lote de contenedores (= `USER` de messages.ts). */
export const EDITOR_SIGNATURE = "Tú";
/** Firma por defecto de un agente externo (= `AGENT` de mcp.ts sin `JAV_AGENT_NAME`). */
export const EXTERNAL_SIGNATURE = "Jav Agent";
/** Presupuesto por agente y turno de los lanzados por MCP (solo Claude). */
export const MCP_BUDGET_DEFAULT = 1;
export const MCP_BUDGET_MAX = 5;
export const MCP_BUDGET_MIN = 0.05;
export const MAX_WAIT_SECONDS = 50;
export const SUMMARY_MAX = 1000;
export const TIMEOUT_STATUS = `Tiempo agotado (${MCP_AGENT_MINUTES} min)`;
const STOP_STATUS = /^(Detenido|Tiempo agotado)/;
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
  return by && bare !== EDITOR_SIGNATURE.toLocaleLowerCase("es") ? by : EXTERNAL_SIGNATURE;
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
    if (!thread || thread.group?.id !== groupId || thread.status !== "running") return;
    // Antes de parar: el runner añade «Detenido» al cerrar el proceso y emite el hilo.
    push(thread, { kind: "status", text: TIMEOUT_STATUS, role: "designer" });
    runner.stop(threadId);
  };

  /** Límites de D9 · 3 con los hilos de ahora. */
  const checkLimits = (spec: LaunchSpec, origin: LaunchOrigin) => {
    const n = spec.agents.length;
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
      const live = [...runner.threads.values()].find((t) => t.group?.origin === "mcp" && t.status === "running");
      if (live) throw new Error(`Ya hay un grupo lanzado por un agente externo trabajando (${live.group!.id}); espera o detenlo con jav_stop_agents.`);
    }
    const available = new Set(runner.providers().filter((p) => p.available).map((p) => p.id));
    for (const a of spec.agents) {
      if (!available.has(a.provider)) throw new Error(a.provider === "codex" ? "Codex no está instalado" : "Claude Code no está instalado");
    }
  };

  async function doLaunch(raw: unknown, origin: LaunchOrigin, options: LaunchOptions): Promise<LaunchResult> {
    const spec = parseLaunchSpec(raw);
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
    // Desde el MCP: sin crítica, sin adjuntos de la persona y con el banco de nombres por defecto.
    const review = origin === "mcp" ? 0 : (spec.review ?? 0);
    const attachments = origin === "mcp" ? undefined : spec.attachments;

    const names = runner.reserveNames(n, origin === "mcp" ? undefined : spec.agentNames);
    if (names.length !== n) {
      runner.releaseNames(names);
      throw new Error("no hay nombres libres para tantos agentes");
    }
    const launched: ChatThread[] = [];
    /** Lote de contenedores confirmado: si algo falla después, hay que quitarlo. */
    let plan: ReturnType<typeof planContainers> | undefined;
    let reserved = false;
    try {
      const all = [...runner.threads.values()];
      const colors = pickColorSlots(all.filter((t) => t.group && t.status === "running").map((t) => t.group!.color), n);
      const groupId = newGroupId(now(), all.map((t) => t.group?.id ?? "").filter(Boolean));
      const labels = spec.agents.map((a, i) => (spec.mode === "split" ? (a.part ?? "") : modelShortLabel(a.provider, settings[i]!.model)));

      // Adjuntos antes del lote: uno caducado no puede dejar N contenedores vacíos.
      for (const agent of spec.agents) await runner.checkAttachments(agent.provider, attachments);

      // ── Contenedores: un solo lote firmado (un ⌘Z los quita). Si falla, nadie se lanza.
      const doc = await store.get(docId);
      if (spec.target.kind === "screens") {
        const space = (await rpcCall("findSpace", { docId, gap: CONTAINER_GAP })) as { x?: unknown; page?: unknown };
        const x = typeof space?.x === "number" && Number.isFinite(space.x) ? space.x : 0;
        const page = typeof space?.page === "string" ? space.page : undefined;
        plan = planContainers({ target: spec.target, labels, names, ids: ids(doc, n), rightEdge: x - CONTAINER_GAP, ...(page ? { page } : {}) });
      } else {
        const parent = locate(doc, spec.target.parentId)?.node;
        plan = planContainers({ target: spec.target, labels, names, ids: ids(doc, n), rightEdge: 0, ...(parent ? { parent } : {}) });
      }
      await rpcCall("batch", { docId, ops: plan.ops, intent: `Reservar ${n} ${n === 1 ? "contenedor" : "contenedores"}`, agent: signer });
      reserved = true;

      const zones: Zone[] = plan.ids.map((zoneId, i) => ({ zoneId, name: containerName(names[i]!, labels[i]!) }));
      const deadline = origin === "mcp" ? new Date(now() + MCP_AGENT_MINUTES * 60_000).toISOString() : undefined;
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
          ...(origin === "mcp" ? { by: signer, deadline } : {}),
        };
        const peers = names.map((name, k) => ({ name, label: labels[k]! })).filter((_, k) => k !== i);
        const brief = groupBrief({ mode: spec.mode, part: agent.part, zone: zones[i]!, peers, size: n });
        const thread = await runner.sendGrouped(
          {
            provider: agent.provider,
            settings: settings[i],
            prompt: spec.task,
            review,
            ...(spec.withSelection !== undefined ? { withSelection: spec.withSelection } : {}),
            ...(attachments?.length ? { attachments } : {}),
          },
          group,
          names[i]!,
          brief,
        );
        launched.push(thread);
        // El reloj arranca con su turno, no al terminar de lanzar al grupo (y no si ya acabó o falló al empezar).
        if (origin === "mcp" && thread.status === "running") {
          clearDeadline(thread.id);
          deadlines.set(thread.id, timers.set(() => timeOut(thread.id, groupId), MCP_AGENT_MINUTES * 60_000));
        }
      }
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
        })),
      };
      deps.onLaunch?.({ groupId, origin, by: signer, count: n, threadIds: launched.map((t) => t.id) });
      return result;
    } catch (err) {
      runner.releaseNames(names);
      if (!reserved || !plan) throw err;
      // Falló un agente tras reservar (raro: todo se valida antes). Los ya lanzados se detienen y se quitan: su
      // contenedor desaparece y una conversación de grupo sin zona ni compañeros no tiene sentido; así sus
      // nombres quedan libres para reintentar.
      for (const t of launched) {
        clearDeadline(t.id);
        runner.remove(t.id);
      }
      const zoneIds = plan.ids;
      let cleaned = true;
      try {
        const left = await store.get(docId);
        const ops = zoneIds.filter((id) => locate(left, id)).map((id) => ({ op: "delete" as const, id }));
        if (ops.length) await rpcCall("batch", { docId, ops, intent: "Quitar contenedores reservados", agent: signer });
      } catch {
        cleaned = false;
      }
      const stopped = launched.length ? " Se detuvo a los que ya habían empezado." : "";
      const left = cleaned ? "" : " No se pudieron quitar los contenedores reservados: bórralos a mano.";
      throw new Error(`No se pudo lanzar el grupo: ${errText(err)}.${stopped}${left}`);
    }
  }

  const anyRunning = (groupId: string) => groupThreads(groupId).some((t) => t.status === "running");

  const waitIdle = (groupId: string, ms: number) =>
    new Promise<void>((resolve) => {
      if (ms <= 0 || !anyRunning(groupId)) return resolve();
      let handle: unknown;
      const done = () => {
        runner.off("thread", check);
        runner.off("removed", check);
        timers.clear(handle);
        waiters.delete(done);
        resolve();
      };
      const check = () => {
        if (!anyRunning(groupId)) done();
      };
      waiters.add(done);
      runner.on("thread", check);
      runner.on("removed", check);
      handle = timers.set(done, ms);
    });

  return {
    launch(raw, origin, options = {}) {
      const run = queue.then(() => doLaunch(raw, origin, options));
      queue = run.catch(() => undefined);
      return run;
    },

    async status(groupId, waitSeconds = 0, origin) {
      ownGroup(groupId, origin);
      const wait = Math.max(0, Math.min(MAX_WAIT_SECONDS, Number.isFinite(waitSeconds) ? waitSeconds : 0));
      await waitIdle(groupId, wait * 1000);
      // Releído tras la espera: alguno pudo borrarse mientras tanto.
      const threads = groupThreads(groupId);
      const agents = threads.map((t) => ({ threadId: t.id, name: t.agentName ?? "", status: runState(t), zoneId: t.group!.zoneId, summary: runSummary(t) }));
      return { groupId, running: agents.filter((a) => a.status === "running").length, agents };
    },

    stopGroup(groupId, options = {}) {
      const threads = ownGroup(groupId, options.origin);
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
      runner.off("removed", onRemoved);
      runner.off("thread", onThread);
    },
  };
}
