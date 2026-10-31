import type { WebSocket } from "ws";
import type { AgentProvider, AgentRole } from "../../core/agents/chat.ts";
import { isPickAction } from "../../core/agents/variants.ts";
import type { FontInput } from "../../core/model/fontsPatch.ts";
import type { ThemeAxisInput } from "../../core/model/themes.ts";
import type { Variable } from "../../core/model/types.ts";
import type { Op } from "../../core/operations/ops.ts";
import { GROUP_NOT_FOUND, type Launcher } from "../agents/launcher.ts";
import type { AgentRunner, AttachmentInput, SendInput } from "../agents/runner.ts";
import type { Rpc } from "../api/rpc.ts";
import type { DocStore } from "../storage/documents.ts";
import type { EditorHub } from "./hub.ts";

/** Mensajes que el editor manda por WebSocket. */
export type EditorMessage =
  | { type: "doc:subscribe"; protocol: number }
  | { type: "doc:resync" }
  | { type: "open"; id: string }
  | { type: "create"; name: string; template?: string }
  | { type: "kit"; kit: string; includeDemo?: boolean }
  | { type: "page"; id: string }
  | {
      type: "ops";
      ops: Op[];
      intent?: string;
      page?: string;
      variables?: Record<string, Variable | null>;
      themes?: Record<string, ThemeAxisInput | null>;
    }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "selection"; ids: string[] }
  /** Parche de variables y/o ejes de tema (al menos uno); `null` borra. Un solo commit. */
  | { type: "variables"; variables?: Record<string, Variable | null>; themes?: Record<string, ThemeAxisInput | null> }
  /**
   * Fuentes propias (solo la persona, nunca los agentes): alta (`add`, base64 sin prefijo) y baja (`remove`, ids
   * `f-…`) en un solo commit. Responde a este socket con `fonts:result` y el mismo `ref`.
   */
  | { type: "fonts"; ref?: string; add?: FontInput[]; remove?: string[] }
  | {
      type: "agent:send";
      ref: string;
      threadId?: string;
      provider: AgentProvider;
      model?: string;
      settings?: unknown;
      prompt: string;
      role?: AgentRole;
      review?: number;
      withSelection?: boolean;
      attachments?: AttachmentInput[];
      agentNames?: unknown;
    }
  /** Varios agentes en paralelo (spec 017 · D12): `spec` es un `LaunchSpec` sin validar; lo valida el lanzador. */
  | { type: "agent:launch"; ref: string; spec: unknown }
  | { type: "agent:stopGroup"; groupId: string }
  /** Crítico de variantes a mano (spec 019 · V6): responde `agent:judging {ref, threadId}` o `agent:error`. */
  | { type: "agent:judge"; ref: string; groupId: string }
  /** «Usar esta variante» (V7): responde `agent:picked` o `agent:error`. Solo grupos lanzados desde el editor. */
  | { type: "agent:pickVariant"; ref: string; groupId: string; zoneId: string; action: string }
  | { type: "agent:plan"; threadId: string; approve: boolean; note?: string }
  | { type: "agent:stop"; threadId: string }
  | { type: "agent:remove"; threadId: string }
  | { type: "result"; reqId: number; ok: boolean; data?: unknown; error?: string };

interface Deps {
  hub: EditorHub;
  rpc: Rpc;
  store: DocStore;
  agents: AgentRunner;
  /** Lanzador de grupos (el mismo que usa `spawnAgents` del MCP, con los mismos topes). */
  launcher: Pick<Launcher, "launch" | "stopGroup" | "judge" | "pick">;
}

/** Lo que hace el editor pasa por el mismo RPC que los agentes, firmado como "Tú". */
const USER = "Tú";

/** `ref` solo sirve para emparejar la respuesta: corto y sin estructura. */
const refOf = (raw: unknown): string | null => (typeof raw === "string" ? raw.slice(0, 64) : null);

// Mismos formatos que `core/agents/group.ts` (ids de grupo y de nodo): lo que no encaja no llega al lanzador.
const GROUP_ID = /^g[a-z0-9]{1,31}$/;
const NODE_ID = /^[\w-]{1,128}$/;
const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype"]);
const PICK_ACTION_MESSAGE = 'acción desconocida: usa "archive" (archivar) o "delete" (borrar)';

function groupIdOf(raw: unknown): string {
  if (typeof raw !== "string" || !GROUP_ID.test(raw)) throw new Error(GROUP_NOT_FOUND);
  return raw;
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * `SendInput` campo a campo: nada de `...msg`, así `group`, `agentName` u otras claves que mande un cliente
 * nunca llegan al runner (solo `sendGrouped` pone grupo y nombre).
 */
function sendInputOf(msg: Extract<EditorMessage, { type: "agent:send" }>, attachments: AttachmentInput[] | undefined): SendInput {
  return {
    provider: msg.provider,
    prompt: typeof msg.prompt === "string" ? msg.prompt : "",
    ...(typeof msg.threadId === "string" && msg.threadId ? { threadId: msg.threadId } : {}),
    ...(typeof msg.model === "string" ? { model: msg.model } : {}),
    ...(msg.settings !== undefined ? { settings: msg.settings } : {}),
    ...(typeof msg.role === "string" ? { role: msg.role } : {}),
    ...(typeof msg.review === "number" ? { review: msg.review } : {}),
    ...(typeof msg.withSelection === "boolean" ? { withSelection: msg.withSelection } : {}),
    ...(attachments ? { attachments } : {}),
    ...(msg.agentNames !== undefined ? { agentNames: msg.agentNames } : {}),
  };
}

/** Del cliente solo se toman id, nombre y origen; tipo y medidas los deriva el servidor del disco. */
function attachmentsOf(raw: unknown): AttachmentInput[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.map((a): AttachmentInput => ({
    id: typeof a?.id === "string" ? a.id : "",
    ...(typeof a?.name === "string" ? { name: a.name.slice(0, 200) } : {}),
    ...(a?.source === "capture" ? { source: "capture" } : {}),
  }));
}

export function createEditorMessageHandler({ hub, rpc, store, agents, launcher }: Deps) {
  return async function handle(ws: WebSocket, msg: EditorMessage) {
    switch (msg.type) {
      case "doc:subscribe":
        return hub.subscribe(ws, msg.protocol);
      case "doc:resync":
        return hub.resync(ws);
      case "open":
        return rpc.openDocument({ id: msg.id });
      case "create":
        return rpc.createDocument({ name: msg.name, template: msg.template });
      case "page":
        if (typeof msg.id !== "string" || !msg.id) throw new Error("falta el id de la página");
        return store.setActivePage(store.active, msg.id);
      case "ops":
        // Sin `page`, la activa (la que resuelve rpc.batch).
        return rpc.batch({
          ops: msg.ops,
          intent: msg.intent,
          agent: USER,
          ...(typeof msg.page === "string" && msg.page ? { page: msg.page } : {}),
          ...(msg.variables !== undefined ? { variables: msg.variables } : {}),
          ...(msg.themes !== undefined ? { themes: msg.themes } : {}),
        });
      case "kit":
        return rpc.importKit({ kit: msg.kit, includeDemo: msg.includeDemo, agent: USER });
      case "undo":
        return store.undo(store.active, USER);
      case "redo":
        return store.redo(store.active, USER);
      case "selection":
        store.selection = Array.isArray(msg.ids) ? msg.ids.slice(0, 200) : [];
        return;
      case "variables":
        return rpc.setVariables({
          ...(msg.variables !== undefined ? { variables: msg.variables } : {}),
          ...(msg.themes !== undefined ? { themes: msg.themes } : {}),
          agent: USER,
        });
      case "fonts": {
        const ref = refOf(msg.ref);
        try {
          const result = (await rpc.setFonts({ add: msg.add, remove: msg.remove, agent: USER })) as { ids: string[]; warnings: string[] };
          ws.send(JSON.stringify({ type: "fonts:result", ref, ok: true, ids: result.ids, warnings: result.warnings }));
        } catch (err) {
          ws.send(JSON.stringify({ type: "fonts:result", ref, ok: false, error: err instanceof Error ? err.message : String(err) }));
          // Y el aviso de siempre (`{type:"error"}` → showError).
          throw err;
        }
        return;
      }
      case "agent:send": {
        const attachments = attachmentsOf(msg.attachments);
        let thread: Awaited<ReturnType<typeof agents.send>>;
        try {
          if (msg.attachments !== undefined && !attachments) throw new Error("adjuntos inválidos");
          thread = await agents.send(sendInputOf(msg, attachments));
        } catch (err) {
          // Con su `ref`, para que el compositor que lo envió (y solo ese) recupere texto y adjuntos.
          // El `throw` mantiene el aviso visible de siempre (`{type:"error"}`).
          ws.send(JSON.stringify({ type: "agent:error", ref: msg.ref, message: err instanceof Error ? err.message : String(err) }));
          throw err;
        }
        // Solo quien lo pidió abre la conversación nueva.
        ws.send(JSON.stringify({ type: "agent:started", ref: msg.ref, threadId: thread.id }));
        return;
      }
      case "agent:launch": {
        const ref = refOf(msg.ref);
        let result: Awaited<ReturnType<typeof launcher.launch>>;
        try {
          // Firmado como «Tú» por el lanzador; mismos topes (6 trabajando) que el MCP.
          result = await launcher.launch(msg.spec, "editor");
        } catch (err) {
          ws.send(JSON.stringify({ type: "agent:error", ref, message: err instanceof Error ? err.message : String(err) }));
          throw err;
        }
        // Solo a quien lo pidió: abre el primer agente del grupo.
        ws.send(JSON.stringify({ type: "agent:launched", ref, groupId: result.groupId, threadIds: result.agents.map((a) => a.threadId) }));
        return;
      }
      case "agent:stopGroup":
        // Sin `origin`: la persona puede detener cualquier grupo, también los lanzados por un agente externo.
        try {
          launcher.stopGroup(String(msg.groupId));
        } catch (err) {
          // Grupo sin hilos (se borraron todos, o el editor tenía una vista antigua): no hay nada que detener.
          if (!(err instanceof Error && err.message === GROUP_NOT_FOUND)) throw err;
        }
        return;
      case "agent:judge": {
        const ref = refOf(msg.ref);
        let result: Awaited<ReturnType<typeof launcher.judge>>;
        try {
          result = await launcher.judge(groupIdOf(msg.groupId), "editor");
        } catch (err) {
          ws.send(JSON.stringify({ type: "agent:error", ref, message: errorText(err) }));
          throw err;
        }
        // Solo a quien lo pidió; el hilo del juez llega a todos por `agent:thread`.
        ws.send(JSON.stringify({ type: "agent:judging", ref, threadId: result.threadId }));
        return;
      }
      case "agent:pickVariant": {
        const ref = refOf(msg.ref);
        let result: Awaited<ReturnType<typeof launcher.pick>>;
        let groupId: string;
        try {
          // Campo a campo: el cliente solo da grupo, elegida y acción; qué se mueve o borra sale de los hilos del grupo.
          groupId = groupIdOf(msg.groupId);
          const zoneId = msg.zoneId;
          if (typeof zoneId !== "string" || !NODE_ID.test(zoneId) || RESERVED_IDS.has(zoneId)) throw new Error("Esa variante no es de este grupo");
          const action: unknown = msg.action;
          if (!isPickAction(action)) throw new Error(PICK_ACTION_MESSAGE);
          result = await launcher.pick(groupId, zoneId, action, "editor");
        } catch (err) {
          ws.send(JSON.stringify({ type: "agent:error", ref, message: errorText(err) }));
          throw err;
        }
        ws.send(
          JSON.stringify({
            type: "agent:picked",
            ref,
            groupId,
            threadId: result.threadId,
            zoneId: result.zoneId,
            action: result.action,
            archived: result.archived,
            deleted: result.deleted,
          }),
        );
        return;
      }
      case "agent:plan":
        return agents.decidePlan(msg.threadId, msg.approve === true, typeof msg.note === "string" ? msg.note : "");
      case "agent:stop":
        return agents.stop(msg.threadId);
      case "agent:remove":
        return agents.remove(msg.threadId);
      case "result":
        return hub.resolve(ws, msg);
    }
  };
}
