import type { AgentRole, ChatItem, ChatThread } from "../../core/agents/chat.ts";

// Traduce los streams de `claude -p --output-format stream-json` y `codex exec --json` a la conversación.

const MCP_PREFIX = "mcp__jav-design__";

export function push(thread: ChatThread, item: Omit<ChatItem, "id" | "at">): ChatItem {
  const full: ChatItem = { id: (thread.items.at(-1)?.id ?? 0) + 1, at: new Date().toISOString(), ...item };
  thread.items.push(full);
  return full;
}

function closeTool(thread: ChatThread, ref: string, ok: boolean, detail?: string) {
  const item = thread.items.findLast((i) => i.ref === ref);
  if (!item) return;
  item.status = ok ? "done" : "error";
  if (!ok && detail) item.text = `${item.text ? `${item.text} · ` : ""}${shortError(detail)}`;
}

/** Primera frase útil de un error de herramienta, sin etiquetas ni volcados JSON. */
export function shortError(detail: string): string {
  const clean = detail
    .replace(/<\/?[\w_]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const cut = clean.search(/ You sent| \{|\[\{|: \{/);
  const text = cut > 20 ? clean.slice(0, cut) : clean;
  return text.length > 160 ? `${text.slice(0, 157)}…` : text;
}

/** Resumen corto de los argumentos de una herramienta para el chat. */
export function toolSummary(tool: string, input: unknown): string {
  const args = (input ?? {}) as Record<string, unknown>;
  if (typeof args.intent === "string") return args.intent;
  if (typeof args.query === "string") return args.query;
  if (typeof args.topic === "string") return args.topic;
  if (typeof args.command === "string") return args.command.slice(0, 120);
  if (typeof args.id === "string") return args.id;
  if (Array.isArray(args.ids)) return args.ids.slice(0, 4).join(", ");
  if (typeof args.kit === "string") return args.kit;
  void tool;
  return "";
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((c) => (c && typeof c === "object" && "text" in c && typeof c.text === "string" ? c.text : ""))
      .join(" ")
      .trim();
  }
  return "";
}

export type Json = Record<string, any>;

/** Aplica una línea de `claude -p --output-format stream-json` a la conversación. */
export function applyClaudeEvent(thread: ChatThread, ev: Json, role: AgentRole = "ui") {
  switch (ev.type) {
    case "system":
      if (ev.subtype === "init" && ev.session_id) thread.sessions[role] = ev.session_id;
      return;
    case "assistant":
      for (const block of ev.message?.content ?? []) {
        if (block.type === "text" && block.text?.trim()) push(thread, { kind: "assistant", text: block.text.trim() });
        if (block.type === "tool_use" && block.name !== "ToolSearch") {
          const tool = String(block.name).replace(MCP_PREFIX, "");
          push(thread, { kind: "tool", tool, text: toolSummary(tool, block.input), status: "running", ref: block.id });
        }
      }
      return;
    case "user":
      for (const block of ev.message?.content ?? []) {
        if (block.type === "tool_result") closeTool(thread, block.tool_use_id, !block.is_error, resultText(block.content));
      }
      return;
    case "result":
      if (ev.session_id) thread.sessions[role] = ev.session_id;
      if (typeof ev.total_cost_usd === "number") thread.costUsd = (thread.costUsd ?? 0) + ev.total_cost_usd;
      if (ev.is_error) push(thread, { kind: "error", text: String(ev.result || ev.subtype || "el agente terminó con error") });
      return;
  }
}

/** Aplica una línea de `codex exec --json` a la conversación. */
export function applyCodexEvent(thread: ChatThread, ev: Json, role: AgentRole = "ui") {
  const item = ev.item as Json | undefined;
  switch (ev.type) {
    case "thread.started":
      thread.sessions[role] = ev.thread_id;
      return;
    case "item.started":
      if (item?.type === "mcp_tool_call") {
        push(thread, { kind: "tool", tool: item.tool, text: toolSummary(item.tool, item.arguments), status: "running", ref: item.id });
      } else if (item?.type === "command_execution") {
        push(thread, { kind: "tool", tool: "comando", text: String(item.command ?? "").slice(0, 120), status: "running", ref: item.id });
      }
      return;
    case "item.completed":
      if (!item) return;
      if (item.type === "agent_message" && item.text?.trim()) push(thread, { kind: "assistant", text: item.text.trim() });
      else if (item.type === "mcp_tool_call" || item.type === "command_execution") {
        const failed = item.status === "failed" || !!item.error || (typeof item.exit_code === "number" && item.exit_code !== 0);
        closeTool(thread, item.id, !failed, item.error?.message);
      } else if (item.type === "error" && !/under-development features/i.test(item.message ?? "")) {
        push(thread, { kind: "error", text: String(item.message) });
      }
      return;
    case "turn.failed":
      push(thread, { kind: "error", text: String(ev.error?.message ?? "el turno falló") });
      return;
    case "error":
      push(thread, { kind: "error", text: String(ev.message ?? "error de Codex") });
      return;
  }
}

/** Texto que escribió un rol en su último turno (puede llegar en varios bloques). */
export function lastAssistant(thread: ChatThread, role: AgentRole): string {
  const parts: string[] = [];
  for (let i = thread.items.length - 1; i >= 0; i--) {
    const item = thread.items[i]!;
    if (item.kind === "user" || (item.kind === "status" && parts.length)) break;
    if (item.kind === "assistant" && item.role === role) parts.unshift(item.text);
    else if (parts.length && item.kind === "assistant") break;
  }
  return parts.join("\n\n");
}
