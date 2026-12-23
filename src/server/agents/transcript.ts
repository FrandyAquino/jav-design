import type { AgentProvider, AgentRole, ChatItem, ChatThread, ThreadUsage } from "../../core/agents/chat.ts";
import { applyClaudeUsage, applyCodexUsage, usageOf } from "../../core/agents/usage.ts";

// Traduce los streams de `claude -p --output-format stream-json` y `codex exec --json` a la conversación.

const MCP_PREFIX = "mcp__jav-design__";

export function push(thread: ChatThread, item: Omit<ChatItem, "id" | "at">): ChatItem {
  const full: ChatItem = { id: (thread.items.at(-1)?.id ?? 0) + 1, at: new Date().toISOString(), ...item };
  thread.items.push(full);
  return full;
}

function closeTool(thread: ChatThread, ref: string, ok: boolean, detail?: string) {
  const item = thread.items.findLast((i) => i.ref === ref);
  if (!item) return false;
  item.status = ok ? "done" : "error";
  if (!ok && detail) item.text = `${item.text ? `${item.text} · ` : ""}${shortError(detail)}`;
  return true;
}

/**
 * Fin del turno (o reapertura tras un corte): una herramienta sin resultado queda sin confirmar, acabe como acabe el
 * turno; solo su propio resultado la marca como hecha o fallida. Un mensaje a medio escribir deja de estar en curso.
 */
export function closeOpenItems(thread: ChatThread) {
  for (const item of thread.items) {
    if (item.status !== "running") continue;
    if (item.kind === "tool") item.status = "unconfirmed";
    else delete item.status;
  }
}

/** Primera frase útil de un error de herramienta, sin etiquetas ni volcados JSON. */
export function shortError(detail: string): string {
  const clean = detail
    .slice(0, 4096)
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/data:[^\s]+/gi, "[datos omitidos]")
    .replace(/\b(?:sk-|sk_)[A-Za-z0-9_-]{12,}/g, "[clave omitida]")
    .replace(/(authorization\s*[:=]\s*(?:bearer\s+)?|api[_-]?key\s*[:=]\s*)\S+/gi, "$1[omitido]")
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
  // El nº de ops queda en el historial: sin él no se puede medir el tamaño de los lotes (transcriptStats).
  if (tool === "jav_batch_design" && Array.isArray(args.ops)) return `${typeof args.intent === "string" ? `${args.intent} · ` : ""}${opsLabel(args.ops.length)}`;
  if (typeof args.intent === "string") return args.intent;
  if (typeof args.query === "string") return args.query;
  if (typeof args.topic === "string") return args.topic;
  if (typeof args.command === "string") return args.command.slice(0, 120);
  if (typeof args.id === "string") return args.id;
  if (Array.isArray(args.ids)) return args.ids.slice(0, 4).join(", ");
  if (typeof args.kit === "string") return args.kit;
  return "";
}

export const opsLabel = (n: number) => `${n} ${n === 1 ? "op" : "ops"}`;

function resultText(content: unknown): string {
  if (typeof content === "string") return content.slice(0, 4096);
  if (Array.isArray(content)) {
    return content
      .slice(0, 8)
      .map((c) => (c && typeof c === "object" && "text" in c && typeof c.text === "string" ? c.text.slice(0, 4096) : ""))
      .join(" ")
      .trim();
  }
  return "";
}

export type Json = Record<string, any>;

/**
 * Estado de un proceso del CLI que no se guarda en el hilo (spec 022 · D1): ids de mensaje de Claude ya contados
 * (un mensaje con varios bloques llega repetido con el mismo `usage`) y llamadas a herramientas del turno de Codex
 * (para estimar el contexto). Uno por proceso: al lanzar otro, otro estado.
 */
export interface StreamState {
  seen: Set<string>;
  calls: number;
}

export const newStreamState = (): StreamState => ({ seen: new Set(), calls: 0 });

/** Escribe el uso nuevo solo si cambió: un evento sin uso no migra ni toca `thread.usage`. */
function setUsage(thread: ChatThread, base: ThreadUsage | undefined, next: ThreadUsage | undefined) {
  if (!next || next === base) return false;
  thread.usage = next;
  return true;
}

/**
 * Aplicador de eventos para un proceso: `const apply = streamApplier(thread.provider)` al lanzar y
 * `apply(thread, ev, role)` por línea. Guarda su propio `StreamState`.
 */
export function streamApplier(provider: AgentProvider): (thread: ChatThread, ev: Json, role: AgentRole) => boolean {
  const state = newStreamState();
  return provider === "claude" ? (t, ev, role) => applyClaudeEvent(t, ev, role, state) : (t, ev, role) => applyCodexEvent(t, ev, role, state);
}

/**
 * Aplica una línea de `claude -p --output-format stream-json` a la conversación y a `thread.usage`.
 * `state` debe ser el mismo durante todo el proceso (sin él, los bloques repetidos de un mensaje cuentan de más).
 */
export function applyClaudeEvent(thread: ChatThread, ev: Json, role: AgentRole = "ui", state: StreamState = newStreamState()): boolean {
  let changed = false;
  if (ev?.type === "assistant" || ev?.type === "result") {
    const base = usageOf(thread);
    changed = setUsage(thread, base, applyClaudeUsage(base, ev, role, state.seen));
  }
  switch (ev.type) {
    case "system":
      if (ev.subtype === "init" && ev.session_id) { thread.sessions[role] = ev.session_id; return true; }
      break;
    case "assistant":
      for (const block of ev.message?.content ?? []) {
        if (block.type === "text" && block.text?.trim()) { push(thread, { kind: "assistant", text: block.text.trim() }); changed = true; }
        if (block.type === "tool_use" && block.name !== "ToolSearch") {
          const tool = String(block.name).replace(MCP_PREFIX, "");
          push(thread, { kind: "tool", tool, text: toolSummary(tool, block.input), status: "running", ref: block.id });
          changed = true;
        }
      }
      break;
    case "user":
      for (const block of ev.message?.content ?? []) if (block.type === "tool_result")
        changed = closeTool(thread, block.tool_use_id, !block.is_error, resultText(block.content)) || changed;
      break;
    case "result":
      if (ev.session_id) { thread.sessions[role] = ev.session_id; changed = true; }
      if (ev.is_error) { push(thread, { kind: "error", text: String(ev.result || ev.subtype || "el agente terminó con error") }); changed = true; }
      break;
  }
  return changed;
}

/**
 * Aplica una línea de `codex exec --json` a la conversación y a `thread.usage`. `turn.completed` trae el acumulado
 * del hilo de Codex: se pasa con su sesión (`thread_id` de `thread.started`) y las llamadas al modelo del turno
 * (herramientas + 1), nunca se suma a lo anterior.
 */
export function applyCodexEvent(thread: ChatThread, ev: Json, role: AgentRole = "ui", state: StreamState = newStreamState()): boolean {
  const item = ev.item as Json | undefined;
  switch (ev.type) {
    case "thread.started":
      thread.sessions[role] = ev.thread_id;
      return true;
    case "turn.started":
      state.calls = 0;
      return false;
    case "turn.completed": {
      const session = thread.sessions[role];
      const base = usageOf(thread);
      const changed = setUsage(thread, base, applyCodexUsage(base, ev, role, { ...(typeof session === "string" ? { session } : {}), calls: state.calls + 1 }));
      state.calls = 0;
      return changed;
    }
    case "item.started":
      if (item?.type === "mcp_tool_call" || item?.type === "command_execution") state.calls++;
      if (item?.type === "mcp_tool_call") {
        push(thread, { kind: "tool", tool: item.tool, text: toolSummary(item.tool, item.arguments), status: "running", ref: item.id });
        return true;
      }
      if (item?.type === "command_execution") {
        push(thread, { kind: "tool", tool: "comando", text: String(item.command ?? "").slice(0, 120), status: "running", ref: item.id });
        return true;
      }
      return false;
    case "item.completed":
      if (!item) return false;
      if (item.type === "agent_message" && item.text?.trim()) { push(thread, { kind: "assistant", text: item.text.trim() }); return true; }
      if (item.type === "mcp_tool_call" || item.type === "command_execution") {
        const failed = item.status === "failed" || !!item.error || item.result?.isError === true || (typeof item.exit_code === "number" && item.exit_code !== 0);
        // Un MCP que devuelve isError llega como `failed` sin `error`: el porqué va en `result.content`.
        const detail = item.error?.message || resultText(item.result?.content) || (failed ? String(item.aggregated_output ?? "") : "");
        return closeTool(thread, item.id, !failed, detail);
      }
      if (item.type === "error" && !/under-development features/i.test(item.message ?? "")) {
        push(thread, { kind: "error", text: String(item.message) });
        return true;
      }
      return false;
    case "turn.failed":
      push(thread, { kind: "error", text: String(ev.error?.message ?? "el turno falló") });
      return true;
    case "error":
      push(thread, { kind: "error", text: String(ev.message ?? "error de Codex") });
      return true;
  }
  return false;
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

/** Tope del resumen de un turno que pasa al siguiente de la cadena (el Crítico). */
export const SUMMARY_MAX = 4_000;

/** Recorta `text` a `max` caracteres con una marca visible de que falta el resto. */
export function capText(text: string, max: number): string {
  if (text.length <= max) return text;
  const mark = "… [recortado]";
  return `${text.slice(0, Math.max(0, max - mark.length)).trimEnd()}${mark}`;
}

/**
 * Mensaje final del último turno de un rol: el texto que escribió después de su última herramienta (la narración
 * de progreso de antes no cuenta), acotado a `max`. Si el turno acabó en una herramienta, su último texto.
 */
export function finalAssistant(thread: ChatThread, role: AgentRole, max = SUMMARY_MAX): string {
  return capText(finalAssistantItems(thread, role).map(item => item.text).join("\n\n"), max);
}

/** Comparte la frontera del mensaje final para evaluar y ocultar bloques privados sin tocar turnos anteriores. */
export function finalAssistantItems(thread: ChatThread, role: AgentRole): ChatItem[] {
  const parts: ChatItem[] = [];
  let afterTool = false;
  for (let i = thread.items.length - 1; i >= 0; i--) {
    const item = thread.items[i]!;
    const started = parts.length > 0 || afterTool;
    if (item.kind === "user" || (item.kind === "status" && started)) break;
    if (item.kind === "tool") {
      if (parts.length) break;
      afterTool = true;
    } else if (item.kind === "assistant") {
      if (item.role !== role) {
        if (started) break;
        continue;
      }
      parts.unshift(item);
      if (afterTool) break;
    }
  }
  return parts;
}
