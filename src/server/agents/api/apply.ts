// Eventos de un turno por API → conversación del chat (Sprint 7 · R3): texto en vivo en un único mensaje por llamada,
// herramientas con su resumen (`toolSummary`, como los CLI) y el uso que informó el proveedor (`applyApiUsage`).
import type { AgentRole, ChatItem, ChatThread } from "../../../core/agents/chat.ts";
import { applyApiUsage, usageOf } from "../../../core/agents/usage.ts";
import { push, shortError, toolSummary } from "../transcript.ts";
import type { ApiTurnEvent } from "./runtime.ts";

/** Estado de un turno (mensaje del asistente que se está escribiendo). Uno por turno. */
export interface ApiApplyState {
  item: ChatItem | null;
}

export const newApiApplyState = (): ApiApplyState => ({ item: null });

/** Tope de un mensaje del asistente en el chat (el modelo lo recibe entero; el hilo se guarda en disco). */
const MAX_ITEM_TEXT = 200_000;

/** Aplica un evento; devuelve true si es un cambio de los que se pueden agrupar (un trozo de texto). */
export function applyApiEvent(thread: ChatThread, ev: ApiTurnEvent, role: AgentRole, state: ApiApplyState): boolean {
  switch (ev.type) {
    case "session":
      thread.sessions[role] = ev.id;
      return false;
    case "text": {
      if (!state.item || thread.items.at(-1) !== state.item) state.item = push(thread, { kind: "assistant", text: "", role, status: "running" });
      if (state.item.text.length < MAX_ITEM_TEXT) state.item.text = (state.item.text + ev.text).slice(0, MAX_ITEM_TEXT);
      return true;
    }
    case "tool_args":
      return true;
    case "message_end":
      if (state.item) {
        state.item.text = state.item.text.trim();
        delete state.item.status;
        if (!state.item.text) thread.items.splice(thread.items.indexOf(state.item), 1);
      }
      state.item = null;
      return false;
    case "tool_start":
      state.item = null;
      push(thread, { kind: "tool", tool: ev.tool, text: toolSummary(ev.tool, ev.input).slice(0, 200), status: "running", ref: ev.ref, role });
      return false;
    case "tool_end": {
      const item = thread.items.findLast((i) => i.ref === ev.ref);
      if (!item) return false;
      item.status = ev.ok ? "done" : "error";
      if (!ev.ok && ev.detail) item.text = `${item.text ? `${item.text} · ` : ""}${shortError(ev.detail)}`;
      return false;
    }
    case "usage": {
      const base = usageOf(thread);
      const next = applyApiUsage(base, ev.usage, role, { session: ev.session, model: ev.model, ...(ev.window ? { window: ev.window } : {}) });
      if (next && next !== base) thread.usage = next;
      return false;
    }
  }
}
