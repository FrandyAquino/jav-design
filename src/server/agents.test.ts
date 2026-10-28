import assert from "node:assert/strict";
import { test } from "node:test";
import { threadTitle, type ChatThread } from "../core/chat.ts";
import { applyClaudeEvent, applyCodexEvent, lastAssistant, safeSession, shortError, VERDICT_OK } from "./agents.ts";

const thread = (provider: ChatThread["provider"]): ChatThread => ({
  id: "t1",
  provider,
  model: "",
  title: "x",
  status: "running",
  items: [],
  sessions: {},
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

  assert.equal(t.sessions.ui, "s1");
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

  assert.equal(t.sessions.ui, "th");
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

test("la crítica se lee completa y el veredicto se detecta", () => {
  const t = thread("claude");
  applyClaudeEvent(t, { type: "assistant", message: { content: [{ type: "text", text: "Hice el hero." }] } }, "ui");
  t.items.at(-1)!.role = "ui";
  t.items.push({ id: 9, kind: "status", text: "Crítico revisando", role: "critic", at: "" });
  applyClaudeEvent(t, { type: "system", subtype: "init", session_id: "c1" }, "critic");
  applyClaudeEvent(t, { type: "assistant", message: { content: [{ type: "text", text: "1. [alta] hero — título pequeño — 48px" }] } }, "critic");
  applyClaudeEvent(t, { type: "assistant", message: { content: [{ type: "tool_use", id: "x", name: "mcp__jav-design__jav_screenshot", input: { id: "hero" } }] } }, "critic");
  applyClaudeEvent(t, { type: "assistant", message: { content: [{ type: "text", text: "VEREDICTO: CAMBIOS" }] } }, "critic");
  for (const i of t.items) i.role ??= "critic";
  assert.equal(t.sessions.critic, "c1");
  const critique = lastAssistant(t, "critic");
  assert.match(critique, /título pequeño[\s\S]*VEREDICTO: CAMBIOS/);
  assert.equal(VERDICT_OK.test(critique), false);
  assert.equal(lastAssistant(t, "ui"), "Hice el hero.");
  assert.ok(VERDICT_OK.test("bien.\nVEREDICTO: APROBADO"));
});

test("el título de la conversación no filtra nombres de herramientas", () => {
  assert.equal(threadTitle("Crea en un espacio libre (jav_find_space) una tarjeta 'Plan Pro' de 320 de ancho"), "Crea en un espacio libre una tarjeta 'Plan…");
  assert.equal(threadTitle("Usa `jav_import_kit` y diseña un login"), "Usa y diseña un login");
});

test("los errores de herramienta se resumen", () => {
  const raw = '<tool_use_error>InputValidationError: mcp__jav-design__jav_batch_design was called with input that could not be parsed as JSON. You sent (first 200 of 1708 bytes): {"intent":"x"}</tool_use_error>';
  assert.equal(shortError(raw), "InputValidationError: mcp__jav-design__jav_batch_design was called with input that could not be parsed as JSON.");
});

test("las sesiones que parecen opciones no se pasan a la línea de comandos", () => {
  assert.equal(safeSession("01a17eb6-80ec-72f2-9ed8-8bcb7524322e"), "01a17eb6-80ec-72f2-9ed8-8bcb7524322e");
  assert.equal(safeSession("--dangerously-bypass-approvals-and-sandbox"), undefined);
  assert.equal(safeSession("-c"), undefined);
  assert.equal(safeSession("a b"), undefined);
});
