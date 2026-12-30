import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProviderInfo } from "../../../src/core/agents/chat.ts";
import { parseLaunchSpec } from "../../../src/core/agents/group.ts";
import type { PickAction } from "../../../src/core/agents/variants.ts";
import type { GroupStatus, LaunchOptions, LaunchOrigin, LaunchResult } from "../../../src/server/agents/launcher.ts";
import { createAgentsRpc, DISABLED_MESSAGE, NO_EDITOR_MESSAGE, RECURSION_MESSAGE, type AgentsRpcDeps } from "../../../src/server/api/agentsRpc.ts";

interface Calls {
  launch: { raw: unknown; origin: LaunchOrigin; options?: LaunchOptions }[];
  status: { groupId: string; wait?: number; origin?: LaunchOrigin }[];
  stop: { groupId: string; options?: { threadIds?: readonly string[]; origin?: LaunchOrigin } }[];
  pick: { groupId: string; zoneId: string; action: PickAction; origin: LaunchOrigin; options?: { by?: string } }[];
  recover: { groupId: string; action: "resume" | "cancel"; origin: LaunchOrigin }[];
}

const PROVIDERS: ProviderInfo[] = [
  { id: "claude", label: "Claude Code", available: true },
  { id: "codex", label: "Codex", available: true },
] as ProviderInfo[];

function make(over: Partial<{ connected: boolean; enabled: boolean; chatNames: string[]; providers: ProviderInfo[] }> = {}) {
  const calls: Calls = { launch: [], status: [], stop: [], pick: [], recover: [] };
  const deps: AgentsRpcDeps = {
    enabled: over.enabled ?? true,
    bridge: { connected: () => over.connected ?? true },
    runner: {
      isChatAgent: (agent: string) => (over.chatNames ?? []).includes(agent.split(" · ")[0]!),
      providers: () => over.providers ?? PROVIDERS,
    },
    launcher: {
      async launch(raw, origin, options) {
        // Como el lanzador real: lo que manda el RPC tiene que pasar `parseLaunchSpec`.
        const spec = parseLaunchSpec(raw);
        calls.launch.push({ raw, origin, options });
        if (spec.mode === "variants") {
          return {
            groupId: "gabc",
            origin,
            docId: "d1",
            sourceId: spec.variant!.sourceId,
            agents: spec.agents.map((a, i) => ({
              threadId: `t${i + 1}`,
              name: `N${i}`,
              provider: a.provider,
              model: "claude-sonnet-5-5",
              color: i,
              zoneId: `z${i + 1}`,
              zoneName: `N${i} · ${a.direction ?? "Variante"}`,
              direction: a.direction ?? "Variante",
              ...(a.style ? { style: a.style } : {}),
            })),
          } satisfies LaunchResult;
        }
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
      async pick(groupId, zoneId, action, origin, options) {
        calls.pick.push({ groupId, zoneId, action, origin, options });
        return { threadId: "t1", zoneId, action, archived: 2, deleted: 0 };
      },
      async recover(groupId, action, origin) {
        calls.recover.push({ groupId, action, origin });
      },
    },
  };
  return { rpc: createAgentsRpc(deps), calls };
}

const spawn = { task: "Landing", mode: "split", agents: [{ part: "Cabecera" }], agent: "Claude Code" };

test("recuperar exige origen externo, acción explícita y editor conectado para reanudar", async () => {
  const { rpc, calls } = make();
  await assert.rejects(rpc.recoverAgents({ groupId: "gabc", action: "resume", chat: true }), { message: RECURSION_MESSAGE });
  await assert.rejects(rpc.recoverAgents({ groupId: "gabc", action: "retry" }));
  await assert.rejects(rpc.recoverAgents({ groupId: "../otro", action: "resume" }));
  await assert.rejects(make({ enabled: false }).rpc.recoverAgents({ groupId: "gabc", action: "resume" }), { message: DISABLED_MESSAGE });
  await assert.rejects(make({ connected: false }).rpc.recoverAgents({ groupId: "gabc", action: "resume" }), { message: NO_EDITOR_MESSAGE });
  assert.equal(calls.recover.length, 0);
  await rpc.recoverAgents({ groupId: "gabc", action: "resume" });
  assert.deepEqual(calls.recover, [{ groupId: "gabc", action: "resume", origin: "mcp" }]);
  const offline = make({ connected: false });
  await offline.rpc.recoverAgents({ groupId: "gabc", action: "cancel" });
  assert.deepEqual(offline.calls.recover, [{ groupId: "gabc", action: "cancel", origin: "mcp" }]);
});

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

const variants = { mode: "variants", sourceId: "h1", agents: [{}, {}, {}], agent: "Claude Code" };

test("spawnAgents variantes: origen, eje, juez, dirección y estilo; devuelve dirección, estilo y sourceId", async () => {
  const { rpc, calls } = make();
  const out = (await rpc.spawnAgents!({
    ...variants,
    axis: "style",
    judge: false,
    agents: [{ direction: "Más aire" }, { style: "editorial" }, { model: "gpt-6.1-sol", part: "ignorada" }],
  })) as { sourceId: string; agents: { direction?: string; style?: string; part?: string }[] };
  const raw = calls.launch[0]!.raw as { mode: string; task?: string; variant: unknown; target?: unknown; agents: Record<string, unknown>[] };
  assert.equal(raw.mode, "variants");
  assert.equal(raw.task, undefined);
  assert.equal("target" in raw, false);
  assert.deepEqual(raw.variant, { sourceId: "h1", axis: "style", judge: false });
  assert.equal(raw.agents[0]!.direction, "Más aire");
  assert.equal(raw.agents[1]!.style, "editorial");
  assert.deepEqual(raw.agents.map((a) => a.provider), ["claude", "claude", "codex"]);
  assert.equal(out.sourceId, "h1");
  assert.equal(out.agents[0]!.direction, "Más aire");
  assert.equal(out.agents[1]!.style, "editorial");
  assert.equal(out.agents[2]!.part, undefined);

  // Por defecto: eje layout y sin juez: la comparación se pide.
  await rpc.spawnAgents!(variants);
  assert.deepEqual((calls.launch[1]!.raw as { variant: unknown }).variant, { sourceId: "h1", axis: "layout", judge: false });
});

test("spawnAgents variantes: target, estilo en eje layout, 1 agente o sin origen → rechazo sin lanzar", async () => {
  const { rpc, calls } = make();
  await assert.rejects(rpc.spawnAgents!({ ...variants, target: { kind: "screens", preset: "desktop" } }), /no indiques destino/);
  await assert.rejects(rpc.spawnAgents!({ ...variants, agents: [{ style: "editorial" }, {}] }), /solo sirve en variantes de estilo/);
  await assert.rejects(rpc.spawnAgents!({ ...variants, axis: "style", agents: [{ style: "nope" }, {}] }), /estilo/i);
  await assert.rejects(rpc.spawnAgents!({ ...variants, agents: [] }), /al menos 1 (agente|variante)/);
  await assert.rejects(rpc.spawnAgents!({ ...variants, sourceId: "../x" }), /Selecciona un frame/);
  await assert.rejects(rpc.spawnAgents!({ ...variants, agents: Array.from({ length: 7 }, () => ({})) }), /Como mucho 6/);
  assert.equal(calls.launch.length, 0);
});

test("pickVariant: origen mcp, firma, archive por defecto; zoneId y acción validados", async () => {
  const { rpc, calls } = make();
  assert.deepEqual(await rpc.pickVariant!({ groupId: "gabc", zoneId: "z2", agent: "Claude Code" }), { threadId: "t1", zoneId: "z2", action: "archive", archived: 2, deleted: 0 });
  await rpc.pickVariant!({ groupId: "gabc", zoneId: "z2", action: "delete" });
  assert.deepEqual(calls.pick, [
    { groupId: "gabc", zoneId: "z2", action: "archive", origin: "mcp", options: { by: "Claude Code" } },
    { groupId: "gabc", zoneId: "z2", action: "delete", origin: "mcp", options: { by: "Jav Agent" } },
  ]);
  await assert.rejects(rpc.pickVariant!({ groupId: "gabc", zoneId: "z2", action: "move" }), /acción desconocida/);
  await assert.rejects(rpc.pickVariant!({ groupId: "gabc", zoneId: "a/b" }), /no es de este grupo/);
  await assert.rejects(rpc.pickVariant!({ groupId: "gabc", zoneId: "__proto__" }), /no es de este grupo/);
  await assert.rejects(rpc.pickVariant!({ groupId: "../x", zoneId: "z2" }), /Ese grupo no existe/);
  assert.equal(calls.pick.length, 2);
});

test("pickVariant: chat: true, firma del chat (también la del juez), editor desconectado y JAV_SPAWN=0 → rechazo", async () => {
  const pick = { groupId: "gabc", zoneId: "z2" };
  const a = make({ chatNames: ["Bruno"] });
  await assert.rejects(a.rpc.pickVariant!({ ...pick, chat: true }), { message: RECURSION_MESSAGE });
  await assert.rejects(a.rpc.pickVariant!({ ...pick, agent: "Bruno · Crítico" }), { message: RECURSION_MESSAGE });
  const b = make({ connected: false });
  await assert.rejects(b.rpc.pickVariant!(pick), { message: NO_EDITOR_MESSAGE });
  const c = make({ enabled: false });
  await assert.rejects(c.rpc.pickVariant!(pick), { message: DISABLED_MESSAGE });
  // La recursión va antes que JAV_SPAWN=0: no se dice si está activado.
  await assert.rejects(c.rpc.pickVariant!({ ...pick, chat: true }), { message: RECURSION_MESSAGE });
  assert.equal(a.calls.pick.length + b.calls.pick.length + c.calls.pick.length, 0);
});
