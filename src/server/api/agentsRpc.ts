import type { AgentProvider } from "../../core/agents/chat.ts";
import { MAX_GROUP_AGENTS, providerOfModel } from "../../core/agents/group.ts";
import { parseSettings } from "../../core/agents/settings.ts";
import { isPickAction, type PickAction } from "../../core/agents/variants.ts";
import type { AgentRunner } from "../agents/runner.ts";
import { MAX_WAIT_SECONDS, MCP_BUDGET_DEFAULT, MCP_BUDGET_MAX, MCP_BUDGET_MIN, type Launcher } from "../agents/launcher.ts";
import type { EditorBridge } from "./rpc.ts";

// Métodos RPC con los que un agente externo (Claude Code / Codex conectado al MCP de Jav) lanza, sigue y
// detiene diseñadores en paralelo (spec 017 · D9), y pide y elige variantes (spec 019 · V9). Lanzan procesos con las cuentas de la persona: aquí van
// los controles 1–3 (sin recursión, quién, límites); presupuesto, reloj y contenedores los pone el lanzador.
// Solo por `POST /api/rpc`: no hay mensaje WS para estos métodos.

type Params = Record<string, unknown>;
type Handler = (params: Params) => Promise<unknown>;

export interface AgentsRpcDeps {
  launcher: Pick<Launcher, "launch" | "status" | "stopGroup" | "pick">;
  runner: Pick<AgentRunner, "isChatAgent" | "providers">;
  bridge: Pick<EditorBridge, "connected">;
  /** false con `JAV_SPAWN=0`: main.ts pasa `process.env.JAV_SPAWN !== "0"`. */
  enabled: boolean;
}

export type AgentsRpc = Record<"spawnAgents" | "agentsStatus" | "stopAgents" | "pickVariant", Handler>;

export const RECURSION_MESSAGE = "Un agente lanzado por Jav no puede lanzar más agentes.";
export const DISABLED_MESSAGE = "El lanzamiento de agentes por MCP está desactivado (JAV_SPAWN=0).";
export const NO_EDITOR_MESSAGE = "Abre Jav Design para lanzar agentes: la persona tiene que verlos trabajar.";
const NOT_FOUND = "Ese grupo no existe";
const GROUP_ID = /^g[a-z0-9]{1,31}$/;
const THREAD_ID = /^t[a-z0-9]{1,40}$/;
const NODE_ID = /^[\w-]{1,128}$/;
const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype"]);

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const agentOf = (p: Params) => (typeof p.agent === "string" ? p.agent : "Jav Agent");

/**
 * Formas de una firma que acaban siendo la misma para el lanzador: tal cual, en NFC y sin caracteres de control
 * o formato (quitados o como espacio, que es como `cleanSignature` del lanzador la guarda en `group.by` y firma
 * los lotes). Así «Lía\u0000 · Diseñador», «Li\u0301a» o «No\u200Bva» no esquivan `isChatAgent`.
 */
function signatureForms(agent: string): string[] {
  const nfc = agent.normalize("NFC");
  const removed = nfc.replace(/[\p{Cc}\p{Cf}]+/gu, "");
  const spaced = nfc.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim();
  return [...new Set([agent, nfc, removed, spaced])];
}

function groupIdOf(p: Params): string {
  if (typeof p.groupId !== "string" || !GROUP_ID.test(p.groupId)) throw new Error(NOT_FOUND);
  return p.groupId;
}

/** Presupuesto por agente y turno (solo Claude): 1 USD por defecto, 0,05…5. */
function budgetOf(raw: unknown): number {
  if (raw === undefined || raw === null) return MCP_BUDGET_DEFAULT;
  const n = Number(raw);
  if (typeof raw !== "number" || !Number.isFinite(n) || n < MCP_BUDGET_MIN || n > MCP_BUDGET_MAX) {
    throw new Error(`el presupuesto por agente debe estar entre ${MCP_BUDGET_MIN} y ${MCP_BUDGET_MAX} USD`);
  }
  return n;
}

export function createAgentsRpc({ launcher, runner, bridge, enabled }: AgentsRpcDeps): AgentsRpc {
  /**
   * Control 1 (c): `mcp.ts` marca `chat: true` en todas las llamadas de un MCP lanzado por el chat, y una
   * firma de cualquier conversación del chat tampoco vale. Va primero: ni siquiera se dice si está activado.
   */
  const guard = (p: Params) => {
    if (p.chat === true || signatureForms(agentOf(p)).some((a) => runner.isChatAgent(a))) throw new Error(RECURSION_MESSAGE);
    if (!enabled) throw new Error(DISABLED_MESSAGE);
  };

  /** Traduce `jav_spawn_agents` a un `LaunchSpec`: proveedor por modelo y permisos fijos de diseño. */
  const specOf = (p: Params) => {
    const variants = p.mode === "variants";
    if (!Array.isArray(p.agents) || p.agents.length < 1) throw new Error("Lanza al menos 1 agente");
    if (p.agents.length > MAX_GROUP_AGENTS) throw new Error(`Como mucho ${MAX_GROUP_AGENTS} agentes por lanzamiento`);
    const budgetUsd = budgetOf(p.budgetUsd);
    const available = runner.providers().filter((x) => x.available).map((x) => x.id);
    const agents = p.agents.map((raw, i) => {
      const a = isRecord(raw) ? raw : {};
      const model = typeof a.model === "string" ? a.model : undefined;
      const provider: AgentProvider | null = providerOfModel(model, available);
      if (!provider) {
        if (model === undefined) throw new Error("No hay ningún agente instalado (Claude Code o Codex)");
        // Mismo error que el chat para un modelo que no está en el catálogo.
        parseSettings("claude", { model });
        throw new Error(`modelo desconocido en el agente ${i + 1}`);
      }
      const settings = {
        ...(model !== undefined ? { model } : {}),
        ...(typeof a.effort === "string" ? { effort: a.effort } : {}),
        budgetUsd,
        plan: false,
        permissions: { level: "design", export: false, remoteImages: false },
      };
      return {
        provider,
        settings,
        ...(a.part !== undefined ? { part: a.part } : {}),
        ...(variants && a.direction !== undefined ? { direction: a.direction } : {}),
        ...(variants && a.style !== undefined ? { style: a.style } : {}),
      };
    });
    // Variantes (V9): origen obligatorio, eje `layout` por defecto, juez por defecto; `target` lo rechaza
    // `parseLaunchSpec` («Las variantes van siempre junto al original…»).
    const variant = variants ? { sourceId: p.sourceId, axis: p.axis ?? "layout", judge: p.judge ?? true } : undefined;
    return {
      mode: p.mode,
      task: p.task,
      agents,
      ...(p.target !== undefined ? { target: p.target } : {}),
      ...(variant ? { variant } : {}),
      review: 0,
    };
  };

  return {
    async spawnAgents(p) {
      guard(p);
      if (!bridge.connected()) throw new Error(NO_EDITOR_MESSAGE);
      const docId = typeof p.docId === "string" && p.docId ? p.docId : undefined;
      const result = await launcher.launch(specOf(p), "mcp", { by: agentOf(p), ...(docId ? { docId } : {}) });
      // Sin esperar a que terminen: el agente externo sigue con `agentsStatus`.
      return {
        groupId: result.groupId,
        agents: result.agents.map((a) => ({
          threadId: a.threadId,
          name: a.name,
          model: a.model,
          zoneId: a.zoneId,
          zoneName: a.zoneName,
          ...(a.part ? { part: a.part } : {}),
          ...(a.direction ? { direction: a.direction } : {}),
          ...(a.style ? { style: a.style } : {}),
        })),
        ...(result.sourceId ? { sourceId: result.sourceId } : {}),
      };
    },

    async agentsStatus(p) {
      guard(p);
      const raw = Number(p.waitSeconds ?? 0);
      const wait = Number.isFinite(raw) ? Math.max(0, Math.min(MAX_WAIT_SECONDS, raw)) : 0;
      // Solo grupos del MCP: los del editor son de la persona.
      return launcher.status(groupIdOf(p), wait, "mcp");
    },

    async stopAgents(p) {
      guard(p);
      const groupId = groupIdOf(p);
      let threadIds: string[] | undefined;
      if (p.threadIds !== undefined) {
        if (!Array.isArray(p.threadIds) || p.threadIds.length > MAX_GROUP_AGENTS || !p.threadIds.every((t) => typeof t === "string" && THREAD_ID.test(t))) {
          throw new Error("threadIds no válidos");
        }
        threadIds = p.threadIds as string[];
      }
      const stopped = launcher.stopGroup(groupId, { origin: "mcp", ...(threadIds ? { threadIds } : {}) });
      return { groupId, stopped };
    },

    /**
     * «Usar esta variante» de un grupo lanzado por MCP (V9): mismos controles que lanzar (recursión, editor
     * conectado, `JAV_SPAWN`); los ids que se mueven o borran salen de los hilos del grupo, no de aquí.
     */
    async pickVariant(p) {
      guard(p);
      if (!bridge.connected()) throw new Error(NO_EDITOR_MESSAGE);
      const groupId = groupIdOf(p);
      if (typeof p.zoneId !== "string" || !NODE_ID.test(p.zoneId) || RESERVED_IDS.has(p.zoneId)) throw new Error("Esa variante no es de este grupo");
      const action: PickAction | null = p.action === undefined || p.action === null ? "archive" : isPickAction(p.action) ? p.action : null;
      if (!action) throw new Error('acción desconocida: usa "archive" (archivar) o "delete" (borrar)');
      return launcher.pick(groupId, p.zoneId, action, "mcp", { by: agentOf(p) });
    },
  };
}
