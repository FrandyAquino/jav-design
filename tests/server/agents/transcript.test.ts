import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { AgentProvider, AgentRole, ChatThread } from "../../../src/core/agents/chat.ts";
import { costIsApprox, LEGACY_SESSION, threadCost } from "../../../src/core/agents/usage.ts";
import {
  applyClaudeEvent,
  applyCodexEvent,
  newStreamState,
  streamApplier,
  type Json,
  type StreamState,
} from "../../../src/server/agents/transcript.ts";

// Uso de la conversación desde los streams (spec 022 · D1), con las fixtures reales de `tests/fixtures/streams/`.

const fixture = (name: string): Json[] =>
  readFileSync(new URL(`../../fixtures/streams/${name}`, import.meta.url), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Json);

const thread = (provider: AgentProvider, over: Partial<ChatThread> = {}): ChatThread => ({
  id: "t1",
  provider,
  model: "",
  title: "x",
  status: "running",
  items: [],
  sessions: {},
  createdAt: "",
  updatedAt: "",
  ...over,
});

/** Un proceso del CLI: un estado nuevo por fixture, como hace el runner al lanzar. */
const run = (t: ChatThread, name: string, role: AgentRole = "designer") => {
  const apply = streamApplier(t.provider);
  for (const ev of fixture(name)) apply(t, ev, role);
};

test("Claude: un turno con dos bloques del mismo mensaje cuenta una vez y no escribe costUsd", () => {
  const t = thread("claude");
  run(t, "claude-turn.jsonl");
  assert.equal(t.costUsd, undefined);
  const u = t.usage!;
  assert.ok(u);
  // modelUsage del result: 5 de entrada, 21 000 de caché, 40 de salida (no 2 × el usage del assistant).
  assert.equal(u.inputTokens, 5);
  assert.equal(u.cachedTokens, 21_000);
  assert.equal(u.outputTokens, 40);
  assert.equal(threadCost(u), 0.00491);
  assert.equal(u.context?.role, "designer");
  assert.equal(u.context?.window, 1_000_000);
  // Texto del stream: los dos bloques siguen llegando como mensajes.
  assert.deepEqual(
    t.items.map((i) => i.text),
    ["Primer bloque 1", "Segundo bloque 1"],
  );
});

test("Claude: reanudar la sesión no duplica el coste (acumulado por sesión)", () => {
  const t = thread("claude");
  run(t, "claude-turn.jsonl");
  run(t, "claude-resume.jsonl");
  const u = t.usage!;
  // El result reanudado ya trae el total de la sesión: 0,01223, no 0,00491 + 0,01223.
  assert.equal(threadCost(u), 0.01223);
  assert.equal(u.inputTokens, 15);
  assert.equal(u.cachedTokens, 62_000);
  assert.equal(u.outputTokens, 120);
  assert.equal(t.costUsd, undefined);
});

test("Claude: Diseñador y Crítico con sesiones distintas suman y el contexto es del último rol", () => {
  const t = thread("claude");
  run(t, "claude-turn.jsonl", "designer");
  const critic = fixture("claude-turn.jsonl").map((ev) => JSON.parse(JSON.stringify(ev).replaceAll("29b7b73a-e68d-44f0-920e-392fd0a3c609", "critic-session-1").replaceAll("msg_fake1", "msg_critic1")) as Json);
  const state = newStreamState();
  for (const ev of critic) applyClaudeEvent(t, ev, "critic", state);
  assert.equal(threadCost(t.usage), 0.00982);
  assert.equal(t.usage!.cachedTokens, 42_000);
  assert.equal(t.usage!.context?.role, "critic");
  assert.equal(t.sessions.critic, "critic-session-1");
});

test("Claude: sin estado compartido se cuenta de más hasta el result, que deja el acumulado exacto", () => {
  // El runner pasa un estado por proceso (`streamApplier`); esto documenta por qué.
  const t = thread("claude");
  const events = fixture("claude-turn.jsonl");
  for (const ev of events.slice(0, 3)) applyClaudeEvent(t, ev, "designer");
  assert.equal(t.usage!.cachedTokens, 42_000);
  const shared = thread("claude");
  const state: StreamState = newStreamState();
  for (const ev of events.slice(0, 3)) applyClaudeEvent(shared, ev, "designer", state);
  assert.equal(shared.usage!.cachedTokens, 21_000);
});

test("Claude: hilo antiguo con costUsd se migra a legacy y el coste nuevo se suma aparte", () => {
  const t = thread("claude", { costUsd: 0.5 });
  run(t, "claude-turn.jsonl");
  assert.equal(t.usage!.costBySession![LEGACY_SESSION], 0.5);
  assert.equal(threadCost(t.usage), 0.50491);
  assert.ok(costIsApprox(t.usage));
  // costUsd queda solo para leer: no se reescribe.
  assert.equal(t.costUsd, 0.5);
});

test("Claude: eventos sin uso no crean ni migran usage", () => {
  const t = thread("claude", { costUsd: 0.2 });
  applyClaudeEvent(t, { type: "system", subtype: "init", session_id: "s1" });
  applyClaudeEvent(t, { type: "user", message: { content: [] } });
  assert.equal(t.usage, undefined);
  // Un result con números raros no rompe nada ni escribe valores inválidos.
  const u = thread("claude");
  applyClaudeEvent(u, { type: "result", session_id: "s1", total_cost_usd: -3, modelUsage: { m: { inputTokens: Number.NaN } } });
  assert.equal(threadCost(u.usage), null);
});

test("Codex: turn.completed guarda el acumulado del hilo por sesión (no suma los turnos)", () => {
  const t = thread("codex");
  run(t, "codex-turn.jsonl");
  let u = t.usage!;
  assert.equal(u.inputTokens, 900);
  assert.equal(u.cachedTokens, 100);
  assert.equal(u.outputTokens, 10);
  assert.equal(threadCost(u), null);
  assert.equal(u.context?.approx, true);
  assert.equal(u.context?.tokens, 1000); // sin herramientas: 1 llamada
  run(t, "codex-resume.jsonl");
  u = t.usage!;
  assert.equal(u.inputTokens, 2700);
  assert.equal(u.cachedTokens, 300);
  assert.equal(u.outputTokens, 30);
  assert.equal(u.context?.tokens, 2000); // entrada de este turno: 3000 − 1000
  assert.equal(t.costUsd, undefined);
});

test("Codex: las herramientas del turno reparten la entrada para estimar el contexto", () => {
  const t = thread("codex");
  const state = newStreamState();
  const evs: Json[] = [
    { type: "thread.started", thread_id: "th-1" },
    { type: "turn.started" },
    { type: "item.started", item: { id: "1", type: "mcp_tool_call", tool: "jav_get_state", arguments: {} } },
    { type: "item.completed", item: { id: "1", type: "mcp_tool_call", status: "completed" } },
    { type: "item.started", item: { id: "2", type: "command_execution", command: "ls" } },
    { type: "item.completed", item: { id: "2", type: "command_execution", exit_code: 0 } },
    { type: "turn.completed", usage: { input_tokens: 3000, cached_input_tokens: 0, output_tokens: 50 } },
  ];
  for (const ev of evs) applyCodexEvent(t, ev, "designer", state);
  assert.equal(t.usage!.context?.tokens, 1000); // 3000 / (2 herramientas + 1)
  assert.equal(state.calls, 0);
  assert.equal(t.items.length, 2);
});

test('el aplicador no anuncia cambios por líneas que no modifican el hilo', () => {
  const t = { id: 't', provider: 'codex' as const, model: 'model', title: 'Title', status: 'running' as const, sessions: {}, items: [], createdAt: '', updatedAt: '' };
  const apply = streamApplier('codex');
  for (let i = 0; i < 1000; i++) assert.equal(apply(t, { type: 'item.updated', item: { type: 'command_execution', aggregated_output: 'output' } }, 'designer'), false);
  assert.equal(apply(t, { type: 'turn.started' }, 'designer'), false);
  assert.equal(apply(t, { type: 'thread.started', thread_id: 'session' }, 'designer'), true);
  assert.equal(apply(t, { type: 'item.started', item: { id: 'tool', type: 'mcp_tool_call', tool: 'jav_get_nodes', arguments: {} } }, 'designer'), true);
  assert.equal(apply(t, { type: 'item.completed', item: { id: 'tool', type: 'mcp_tool_call', status: 'completed' } }, 'designer'), true);
  assert.equal(apply(t, { type: 'item.completed', item: { type: 'agent_message', text: 'Completed answer' } }, 'designer'), true);
});

test("Codex: un MCP con isError cuenta su porqué desde result.content", () => {
  const t = thread("codex");
  applyCodexEvent(t, { type: "item.started", item: { id: "1", type: "mcp_tool_call", tool: "jav_batch_design", arguments: { ops: [] } } });
  applyCodexEvent(t, { type: "item.completed", item: { id: "1", type: "mcp_tool_call", status: "failed", error: null, result: { content: [{ type: "text", text: "op[2]: la capa «x» no existe" }] } } });
  assert.equal(t.items[0]!.status, "error");
  assert.match(t.items[0]!.text, /op\[2\]: la capa «x» no existe/);
  applyCodexEvent(t, { type: "item.started", item: { id: "2", type: "mcp_tool_call", tool: "jav_get_state", arguments: {} } });
  applyCodexEvent(t, { type: "item.completed", item: { id: "2", type: "mcp_tool_call", status: "completed", result: { content: [{ type: "text", text: "estado largo" }] } } });
  assert.equal(t.items[1]!.status, "done");
  assert.doesNotMatch(t.items[1]!.text, /estado largo/);
});
