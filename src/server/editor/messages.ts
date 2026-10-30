import type { WebSocket } from "ws";
import type { AgentProvider, AgentRole } from "../../core/agents/chat.ts";
import type { FontInput } from "../../core/model/fontsPatch.ts";
import type { ThemeAxisInput } from "../../core/model/themes.ts";
import type { Variable } from "../../core/model/types.ts";
import type { Op } from "../../core/operations/ops.ts";
import type { AgentRunner, AttachmentInput } from "../agents/runner.ts";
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
  | { type: "agent:plan"; threadId: string; approve: boolean; note?: string }
  | { type: "agent:stop"; threadId: string }
  | { type: "agent:remove"; threadId: string }
  | { type: "result"; reqId: number; ok: boolean; data?: unknown; error?: string };

interface Deps {
  hub: EditorHub;
  rpc: Rpc;
  store: DocStore;
  agents: AgentRunner;
}

/** Lo que hace el editor pasa por el mismo RPC que los agentes, firmado como "Tú". */
const USER = "Tú";

/** Del cliente solo se toman id, nombre y origen; tipo y medidas los deriva el servidor del disco. */
function attachmentsOf(raw: unknown): AttachmentInput[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.map((a): AttachmentInput => ({
    id: typeof a?.id === "string" ? a.id : "",
    ...(typeof a?.name === "string" ? { name: a.name.slice(0, 200) } : {}),
    ...(a?.source === "capture" ? { source: "capture" } : {}),
  }));
}

export function createEditorMessageHandler({ hub, rpc, store, agents }: Deps) {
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
        // `ref` solo sirve para emparejar la respuesta: corto y sin estructura.
        const ref = typeof msg.ref === "string" ? msg.ref.slice(0, 64) : null;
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
          thread = await agents.send({ ...msg, attachments });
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
