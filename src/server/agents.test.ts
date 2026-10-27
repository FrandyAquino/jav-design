import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatThread } from "../core/chat.ts";
import { applyClaudeEvent, applyCodexEvent } from "./agents.ts";

const thread = (provider: ChatThread["provider"]): ChatThread => ({
  id: "t1",
  provider,
  model: "",
  title: "x",
  status: "running",
  items: [],
  createdAt: "",
  updatedAt: "",
});

test("stream de Claude: sesión, herramientas, texto y costo", () => {
  const t = thread("claude");
  applyClaudeEvent(t, { type: "system", subtype: "init", session_id: "s1" });
  applyClaudeEvent(t, { type: "assistant", message: { content: [{ type: "tool_use", id: "a", name: "ToolSearch", input: {} }] } });
  applyClaudeEvent(t, {
    type: "assistant",
    message: { content: [{ type: "tool_use", id: "b", name: "mcp__jav-design__jav_batch_design", input: { intent: "Hero", ops: [] } }] },
  });
  applyClaudeEvent(t, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "b", content: [{ type: "text", text: "ok" }] }] } });
  applyClaudeEvent(t, { type: "assistant", message: { content: [{ type: "text", text: "Listo: hero creado." }] } });
  applyClaudeEvent(t, { type: "result", is_error: false, total_cost_usd: 0.02, session_id: "s1" });

  assert.equal(t.sessionId, "s1");
  assert.deepEqual(
    t.items.map((i) => [i.kind, i.tool ?? "", i.text, i.status ?? ""]),
    [
      ["tool", "jav_batch_design", "Hero", "done"],
      ["assistant", "", "Listo: hero creado.", ""],
    ],
  );
  assert.equal(t.costUsd, 0.02);
});

test("stream de Claude: herramienta fallida y resultado con error", () => {
  const t = thread("claude");
  applyClaudeEvent(t, { type: "assistant", message: { content: [{ type: "tool_use", id: "b", name: "mcp__jav-design__jav_screenshot", input: { id: "hero" } }] } });
  applyClaudeEvent(t, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "b", is_error: true, content: "editor cerrado" }] } });
  applyClaudeEvent(t, { type: "result", is_error: true, subtype: "error_max_turns" });
  assert.equal(t.items[0]!.status, "error");
  assert.match(t.items[0]!.text, /hero · editor cerrado/);
  assert.equal(t.items[1]!.kind, "error");
});

test("stream de Codex: hilo, herramientas MCP y avisos ignorados", () => {
  const t = thread("codex");
  applyCodexEvent(t, { type: "thread.started", thread_id: "th" });
  applyCodexEvent(t, { type: "item.completed", item: { id: "0", type: "error", message: "Under-development features enabled: chronicle." } });
  applyCodexEvent(t, { type: "item.started", item: { id: "1", type: "mcp_tool_call", tool: "jav_get_state", arguments: {}, status: "in_progress" } });
  applyCodexEvent(t, { type: "item.completed", item: { id: "1", type: "mcp_tool_call", tool: "jav_get_state", status: "completed", error: null } });
  applyCodexEvent(t, { type: "item.started", item: { id: "2", type: "mcp_tool_call", tool: "jav_screenshot", arguments: { id: "x" } } });
  applyCodexEvent(t, { type: "item.completed", item: { id: "2", type: "mcp_tool_call", status: "failed", error: { message: "sin editor" } } });
  applyCodexEvent(t, { type: "item.completed", item: { id: "3", type: "agent_message", text: "Hecho." } });

  assert.equal(t.sessionId, "th");
  assert.deepEqual(
    t.items.map((i) => [i.kind, i.status ?? ""]),
    [
      ["tool", "done"],
      ["tool", "error"],
      ["assistant", ""],
    ],
  );
  assert.match(t.items[1]!.text, /sin editor/);
});
