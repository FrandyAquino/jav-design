import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProviderInfo } from "../../../src/core/agents/chat.ts";
import type { GroupStatus, LaunchOptions, LaunchOrigin, LaunchResult } from "../../../src/server/agents/launcher.ts";
import { createAgentsRpc, DISABLED_MESSAGE, NO_EDITOR_MESSAGE, RECURSION_MESSAGE, type AgentsRpcDeps } from "../../../src/server/api/agentsRpc.ts";

interface Calls {
  launch: { raw: unknown; origin: LaunchOrigin; options?: LaunchOptions }[];
  status: { groupId: string; wait?: number; origin?: LaunchOrigin }[];
  stop: { groupId: string; options?: { threadIds?: readonly string[]; origin?: LaunchOrigin } }[];
}

const PROVIDERS: ProviderInfo[] = [
  { id: "claude", label: "Claude Code", available: true },
  { id: "codex", label: "Codex", available: true },
] as ProviderInfo[];

function make(over: Partial<{ connected: boolean; enabled: boolean; chatNames: string[]; providers: ProviderInfo[] }> = {}) {
  const calls: Calls = { launch: [], status: [], stop: [] };
  const deps: AgentsRpcDeps = {
    enabled: over.enabled ?? true,
    bridge: { connected: () => over.connected ?? true },
    runner: {
      isChatAgent: (agent: string) => (over.chatNames ?? []).includes(agent.split(" · ")[0]!),
      providers: () => over.providers ?? PROVIDERS,
    },
    launcher: {
      async launch(raw, origin, options) {
        calls.launch.push({ raw, origin, options });
        const result: LaunchResult = {
          groupId: "gabc",
          origin,
          docId: "d1",
          agents: [{ threadId: "t1", name: "Nova", provider: "claude", model: "claude-sonnet-5-5", color: 0, zoneId: "z1", zoneName: "Nova · Cabecera", part: "Cabecera" }],
        };
        return result;
      },
      async status(groupId, wait, origin) {
        calls.status.push({ groupId, wait, origin });
        const s: GroupStatus = { groupId, running: 0, agents: [] };
        return s;
      },
      stopGroup(groupId, options) {
        calls.stop.push({ groupId, options });
        return ["t1"];
      },
    },
  };
  return { rpc: createAgentsRpc(deps), calls };
}

const spawn = { task: "Landing", mode: "split", agents: [{ part: "Cabecera" }], agent: "Claude Code" };

test("chat: true → rechazo en los tres métodos, sin llamar al lanzador", async () => {
  const { rpc, calls } = make();
  await assert.rejects(rpc.spawnAgents!({ ...spawn, chat: true }), { message: RECURSION_MESSAGE });
  await assert.rejects(rpc.agentsStatus!({ groupId: "gabc", chat: true }), { message: RECURSION_MESSAGE });
  await assert.rejects(rpc.stopAgents!({ groupId: "gabc", chat: true }), { message: RECURSION_MESSAGE });
  assert.equal(calls.launch.length + calls.status.length + calls.stop.length, 0);
});

test("firma de un hilo del chat → rechazo", async () => {
  const { rpc, calls } = make({ chatNames: ["Nova"] });
  await assert.rejects(rpc.spawnAgents!({ ...spawn, agent: "Nova · Diseñador" }), { message: RECURSION_MESSAGE });
  await assert.rejects(rpc.stopAgents!({ groupId: "gabc", agent: "Nova · Crítico" }), { message: RECURSION_MESSAGE });
  assert.equal(calls.launch.length, 0);
});

test("editor desconectado → rechazo", async () => {
  const { rpc, calls } = make({ connected: false });
  await assert.rejects(rpc.spawnAgents!(spawn), { message: NO_EDITOR_MESSAGE });
  assert.equal(calls.launch.length, 0);
});

test("enabled: false (JAV_SPAWN=0) → rechazo", async () => {
  const { rpc, calls } = make({ enabled: false });
  await assert.rejects(rpc.spawnAgents!(spawn), { message: DISABLED_MESSAGE });
  await assert.rejects(rpc.agentsStatus!({ groupId: "gabc" }), { message: DISABLED_MESSAGE });
  assert.equal(calls.launch.length + calls.status.length, 0);
});

test("spawnAgents: proveedor por modelo, permisos fijos, sin crítica, presupuesto 1 por defecto y firma", async () => {
  const { rpc, calls } = make();
  const out = await rpc.spawnAgents!({
    task: "Comparar",
    mode: "compare",
    agents: [{ model: "claude-opus-5-5", effort: "low" }, { model: "gpt-6.1-sol" }, {}],
    target: { kind: "screens", preset: "tablet" },
    docId: "d2",
    agent: "Claude Code",
    review: 4,
  });
  assert.deepEqual(out, { groupId: "gabc", agents: [{ threadId: "t1", name: "Nova", model: "claude-sonnet-5-5", zoneId: "z1", zoneName: "Nova · Cabecera", part: "Cabecera" }] });
  const call = calls.launch[0]!;
  assert.equal(call.origin, "mcp");
  assert.deepEqual(call.options, { by: "Claude Code", docId: "d2" });
  const raw = call.raw as { review: number; target: unknown; agents: { provider: string; settings: Record<string, unknown> }[] };
  assert.equal(raw.review, 0);
  assert.deepEqual(raw.target, { kind: "screens", preset: "tablet" });
  assert.deepEqual(raw.agents.map((a) => a.provider), ["claude", "codex", "claude"]);
  for (const a of raw.agents) {
    assert.deepEqual(a.settings.permissions, { level: "design", export: false, remoteImages: false });
    assert.equal(a.settings.plan, false);
    assert.equal(a.settings.budgetUsd, 1);
  }
  assert.equal(raw.agents[0]!.settings.effort, "low");
});

test("spawnAgents: sin Claude instalado, sin modelo → Codex; modelo desconocido y presupuesto fuera de rango → error", async () => {
  const onlyCodex = make({ providers: [{ ...PROVIDERS[0]!, available: false }, PROVIDERS[1]!] });
  await onlyCodex.rpc.spawnAgents!(spawn);
  assert.equal((onlyCodex.calls.launch[0]!.raw as { agents: { provider: string }[] }).agents[0]!.provider, "codex");

  const { rpc, calls } = make();
  await assert.rejects(rpc.spawnAgents!({ ...spawn, agents: [{ model: "gpt-9" }] }), /modelo desconocido "gpt-9"/);
  await assert.rejects(rpc.spawnAgents!({ ...spawn, budgetUsd: 6 }), /entre 0.05 y 5 USD/);
  await assert.rejects(rpc.spawnAgents!({ ...spawn, budgetUsd: 0.01 }), /entre 0.05 y 5 USD/);
  await assert.rejects(rpc.spawnAgents!({ ...spawn, agents: [] }), /al menos 1 agente/);
  await assert.rejects(rpc.spawnAgents!({ ...spawn, agents: Array.from({ length: 7 }, () => ({ part: "x" })) }), /Como mucho 6/);
  assert.equal(calls.launch.length, 0);

  const none = make({ providers: PROVIDERS.map((p) => ({ ...p, available: false })) });
  await assert.rejects(none.rpc.spawnAgents!(spawn), /No hay ningún agente instalado/);
});

test("agentsStatus: solo grupos MCP, waitSeconds recortado a 0…50 e id inválido → no existe", async () => {
  const { rpc, calls } = make();
  await rpc.agentsStatus!({ groupId: "gabc", waitSeconds: 120 });
  await rpc.agentsStatus!({ groupId: "gabc", waitSeconds: -3 });
  await rpc.agentsStatus!({ groupId: "gabc" });
  assert.deepEqual(calls.status, [
    { groupId: "gabc", wait: 50, origin: "mcp" },
    { groupId: "gabc", wait: 0, origin: "mcp" },
    { groupId: "gabc", wait: 0, origin: "mcp" },
  ]);
  await assert.rejects(rpc.agentsStatus!({ groupId: "../x" }), /Ese grupo no existe/);
  await assert.rejects(rpc.agentsStatus!({}), /Ese grupo no existe/);
});

test("stopAgents: origen mcp, threadIds validados", async () => {
  const { rpc, calls } = make();
  assert.deepEqual(await rpc.stopAgents!({ groupId: "gabc" }), { groupId: "gabc", stopped: ["t1"] });
  await rpc.stopAgents!({ groupId: "gabc", threadIds: ["t1"] });
  assert.deepEqual(calls.stop, [
    { groupId: "gabc", options: { origin: "mcp" } },
    { groupId: "gabc", options: { origin: "mcp", threadIds: ["t1"] } },
  ]);
  await assert.rejects(rpc.stopAgents!({ groupId: "gabc", threadIds: "t1" }), /threadIds no válidos/);
  await assert.rejects(rpc.stopAgents!({ groupId: "gabc", threadIds: ["--x"] }), /threadIds no válidos/);
});
