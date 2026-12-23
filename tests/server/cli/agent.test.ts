import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatThread, ProviderInfo } from "../../../src/core/agents/chat.ts";
import { agentOutcome, chooseAgent, sendMessage, toolsUsed } from "../../../src/server/cli/agent.ts";
import { CliError } from "../../../src/server/cli/errors.ts";

const provider = (id: ProviderInfo["id"], available: boolean, models: ProviderInfo["models"] = []): ProviderInfo => ({ id, label: id, agentName: id, available, models });
const isCode = (code: string, re?: RegExp) => (e: unknown) => e instanceof CliError && e.code === code && (!re || re.test(e.message));

test("proveedor por defecto: el primer CLI instalado (claude, luego codex); api nunca por defecto", () => {
  assert.equal(chooseAgent([provider("claude", true), provider("codex", true)], {}).provider, "claude");
  assert.equal(chooseAgent([provider("claude", false), provider("codex", true)], {}).provider, "codex");
  assert.throws(() => chooseAgent([provider("claude", false), provider("codex", false), provider("api", true, [{ id: "p-aaaaaaaaaa", label: "A", hint: "" }])], {}), isCode("provider", /no hay ningún agente/));
});

test("proveedor explícito no instalado → código provider", () => {
  assert.throws(() => chooseAgent([provider("claude", true), provider("codex", false)], { provider: "codex" }), isCode("provider", /no está instalado/));
});

test("ajustes: esfuerzo medium por defecto, permisos de diseño, sin plan, modelo validado", () => {
  const c = chooseAgent([provider("claude", true)], {});
  assert.equal(c.settings.effort, "medium");
  assert.equal(c.settings.plan, false);
  assert.deepEqual(c.settings.permissions, { level: "design", export: false, remoteImages: false });
  assert.equal(c.settings.model, "claude-opus-5-5");
  assert.equal(chooseAgent([provider("claude", true)], { effort: "high", budgetUsd: 0.5 }).settings.budgetUsd, 0.5);
  assert.throws(() => chooseAgent([provider("claude", true)], { model: "gpt-x" }), isCode("usage", /modelo desconocido/));
  const codex = chooseAgent([provider("claude", false), provider("codex", true)], { model: "gpt-6.1-sol" });
  assert.equal(codex.settings.model, "gpt-6.1-sol");
  assert.equal(codex.settings.effort, "medium");
});

test("api: perfiles, clave y perfil explícito", () => {
  const api = (models: ProviderInfo["models"]) => [provider("api", true, models)];
  assert.throws(() => chooseAgent(api([]), { provider: "api" }), isCode("provider", /no hay perfiles/));
  assert.throws(() => chooseAgent(api([{ id: "p-aaaaaaaaaa", label: "A", hint: "", needsKey: true }]), { provider: "api" }), isCode("provider", /ningún perfil/));
  assert.throws(() => chooseAgent(api([{ id: "p-aaaaaaaaaa", label: "A", hint: "", needsKey: true }]), { provider: "api", model: "p-aaaaaaaaaa" }), isCode("provider", /no tiene clave/));
  assert.throws(() => chooseAgent(api([{ id: "p-aaaaaaaaaa", label: "A", hint: "" }]), { provider: "api", model: "p-bbbbbbbbbb" }), isCode("provider", /no existe/));
  const ok = chooseAgent(api([{ id: "p-aaaaaaaaaa", label: "A", hint: "" }]), { provider: "api" });
  assert.equal(ok.settings.model, "");
  assert.equal(ok.settings.effort, null);
  assert.equal(chooseAgent(api([{ id: "p-aaaaaaaaaa", label: "A", hint: "" }]), { provider: "api", model: "p-aaaaaaaaaa" }).settings.model, "p-aaaaaaaaaa");
});

test("agent:send campo a campo: Diseñador, sin crítica ni selección", () => {
  const msg = sendMessage("r1", chooseAgent([provider("claude", true)], {}), "haz algo");
  assert.equal(msg.type, "agent:send");
  assert.equal(msg.role, "designer");
  assert.equal(msg.review, 0);
  assert.equal(msg.withSelection, false);
  assert.equal(msg.prompt, "haz algo");
});

const thread = (patch: Partial<ChatThread>): ChatThread =>
  ({ id: "t1", provider: "claude", model: "", title: "", status: "idle", items: [], sessions: {}, createdAt: "", updatedAt: "", ...patch }) as ChatThread;
const item = (kind: "user" | "assistant" | "tool" | "error" | "status", text: string) => ({ id: 1, kind, text, at: "" });

test("fin del encargo: solo tras verlo trabajar, sin cola, con error si lo hubo", () => {
  assert.equal(agentOutcome(thread({ status: "idle" }), false).state, "running");
  assert.equal(agentOutcome(thread({ status: "running" }), true).state, "running");
  assert.equal(agentOutcome(thread({ status: "idle", queue: [{} as never] }), true).state, "running");
  assert.equal(agentOutcome(thread({ status: "idle", items: [item("user", "x"), item("assistant", "hecho")] as never }), true).state, "done");
  const err = agentOutcome(thread({ status: "error", items: [item("error", "boom")] as never }), true);
  assert.deepEqual(err, { state: "error", message: "boom" });
  assert.equal(agentOutcome(thread({ status: "idle", items: [item("status", "Detenido")] as never }), true).state, "error");
});

test("herramientas usadas: solo un resultado favorable cuenta como bien", () => {
  const tool = (name: string, status: string) => ({ ...item("tool", ""), tool: name, status });
  const t = thread({ items: [tool("jav_get_state", "done"), tool("jav_screenshot", "error"), tool("jav_batch_design", "unconfirmed")] as never });
  assert.deepEqual(toolsUsed(t), [{ tool: "jav_get_state", ok: true }, { tool: "jav_screenshot", ok: false }, { tool: "jav_batch_design", ok: false }]);
});
