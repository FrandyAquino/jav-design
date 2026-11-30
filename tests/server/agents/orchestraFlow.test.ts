import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentRole, ChatThread } from "../../../src/core/agents/chat.ts";
import { createLauncher, type LauncherTimers } from "../../../src/server/agents/launcher.ts";
import { AgentRunner } from "../../../src/server/agents/runner.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

// Spec 065: orquestador de Repartir (plan → agentes → revisión → correcciones), direcciones automáticas de
// variaciones y variaciones una a una. Runner real con el proceso simulado.

class TestRunner extends AgentRunner {
  launched: { threadId: string; role: AgentRole; stdin: string }[] = [];
  protected override launch(thread: ChatThread, role: AgentRole, _bin: string, _args: string[], stdin: string) {
    this.launched.push({ threadId: thread.id, role, stdin });
    thread.status = "running";
  }
  lastStdin(threadId: string): string {
    return this.launched.findLast((l) => l.threadId === threadId)?.stdin ?? "";
  }
}

const timers: LauncherTimers = { set: () => ({}), clear: () => undefined };
const bridge: EditorBridge = { connected: () => true, request: async () => ({ ok: true }) };
const mcp = { command: "/usr/local/bin/node", args: ["/app/mcp.js"] };

async function setup(fn: (ctx: { runner: TestRunner; store: DocStore; rpc: ReturnType<typeof createRpc>; launcher: ReturnType<typeof createLauncher> }) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "jav-orchestra-"));
  const store = new DocStore(dir);
  await store.init();
  const docId = await store.create("Prueba", "blank");
  await store.activate(docId);
  const runner = new TestRunner(dir, {
    port: 4573,
    mcp,
    bins: { claude: "/bin/claude-test", codex: "/bin/codex-test" },
    context: async () => ({ docId, docName: "Prueba", page: { id: store.activePage(), name: "Página" }, selection: [] }),
  });
  const rpc = createRpc(store, bridge, new AttachmentStore(dir), { zoneOf: (a, d) => runner.zoneOf(a, d) });
  let seq = 0;
  const launcher = createLauncher({ runner, rpc, store, timers, now: () => 2_000_000, ids: (_d, n) => Array.from({ length: n }, () => `z${seq++}`) });
  try {
    await fn({ runner, store, rpc, launcher });
  } finally {
    launcher.dispose();
    await runner.save();
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
}

function finish(runner: TestRunner, threadId: string, said: string, status: ChatThread["status"] = "idle") {
  const t = runner.threads.get(threadId)!;
  t.items.push({ id: t.items.length + 100, kind: "assistant", role: t.judge ? "critic" : "designer", text: said, at: "" });
  t.status = status;
  runner.emit("thread", t);
}
const settle = () => new Promise((r) => setTimeout(r, 30));
const json = (v: unknown) => `Plan:\n\`\`\`json\n${JSON.stringify(v)}\n\`\`\``;
const members = (runner: TestRunner, groupId: string) => [...runner.threads.values()].filter((t) => t.group?.id === groupId).sort((a, b) => a.group!.index - b.group!.index);
const statuses = (t: ChatThread) => t.items.filter((i) => i.kind === "status").map((i) => i.text);

const hero = {
  op: "insert",
  parent: null,
  node: { type: "frame", id: "h1", name: "Hero", x: 0, y: 40, width: 800, height: 400, layout: "vertical", children: [{ type: "text", id: "h1t", text: "Hola" }] },
};

test("Repartir con orquestador: plan de solo lectura → agentes con su encargo → revisión → corrección en su sesión", async () => {
  await setup(async ({ runner, launcher }) => {
    const three = { provider: "claude" };
    const res = await launcher.launch({ mode: "split", orchestrate: true, task: "Landing de una app de notas", agents: [three, three, three] }, "editor");
    assert.deepEqual(res.agents, []);
    const lead = runner.threads.get(res.leadThreadId!)!;
    assert.deepEqual(lead.judge, { groupId: res.groupId, origin: "editor", lead: true });
    assert.equal(lead.settings?.permissions.level, "read");
    assert.equal(runner.readOnlyOf(`${lead.agentName} · Crítico`), true);
    assert.match(runner.lastStdin(lead.id), /Orquestador · reparte el trabajo entre como mucho 3 agentes/);
    assert.equal(runner.runningGrouped(), 1);

    // Plan con 2 partes (menos agentes de los pedidos).
    finish(runner, lead.id, json({ decisions: ["Tipografía Inter, escala 4"], parts: [{ name: "Cabecera", brief: "Hero con CTA", criteria: ["CTA visible"] }, { name: "Precios", brief: "Tres planes" }] }));
    await settle();
    const team = members(runner, res.groupId);
    assert.deepEqual(team.map((t) => t.group!.part), ["Cabecera", "Precios"]);
    assert.ok(statuses(lead).some((s) => /Plan listo · 2 agentes/.test(s)));
    const brief = runner.lastStdin(team[0]!.id);
    assert.match(brief, /Encargo del orquestador para tu parte: «Hero con CTA»/);
    assert.match(brief, /Decisiones compartidas/);
    assert.match(brief, /Landing de una app de notas/);
    assert.equal((await launcher.status(res.groupId)).running, 2);

    // Terminan los dos → turno de revisión del orquestador.
    finish(runner, team[0]!.id, "Hice la cabecera");
    await settle();
    assert.equal(lead.status, "idle");
    finish(runner, team[1]!.id, "Hice los precios");
    await settle();
    assert.equal(lead.status, "running");
    assert.match(runner.lastStdin(lead.id), /revisión final[\s\S]*Hice la cabecera/);

    // Corrección para uno: va a su propia sesión.
    finish(runner, lead.id, `Casi.\n${json({ fixes: [{ name: team[1]!.agentName, message: "Alinea los precios" }] })}`);
    await settle();
    assert.equal(team[1]!.status, "running");
    assert.match(runner.lastStdin(team[1]!.id), /Corrección del orquestador: «Alinea los precios»/);
    assert.equal(team[0]!.status, "idle");
    finish(runner, team[1]!.id, "Alineado");
    await settle();
    assert.ok(statuses(lead).some((s) => /Trabajo terminado/.test(s)));
    assert.equal((await launcher.status(res.groupId)).running, 0);
  });
});

test("Repartir: plan ilegible dos veces → no se lanza a nadie; detener al orquestador corta", async () => {
  await setup(async ({ runner, launcher }) => {
    const res = await launcher.launch({ mode: "split", orchestrate: true, task: "Algo", agents: [{ provider: "claude" }, { provider: "claude" }] }, "editor");
    finish(runner, res.leadThreadId!, "no sé");
    await settle();
    assert.match(runner.lastStdin(res.leadThreadId!), /no se pudo usar/);
    finish(runner, res.leadThreadId!, "sigo sin saber");
    await settle();
    assert.equal(members(runner, res.groupId).length, 0);
    assert.ok(statuses(runner.threads.get(res.leadThreadId!)!).some((s) => /No se pudo planificar/.test(s)));

    const again = await launcher.launch({ mode: "split", orchestrate: true, task: "Otra", agents: [{ provider: "claude" }] }, "editor");
    assert.deepEqual(launcher.stopGroup(again.groupId), [again.leadThreadId]);
  });
});

test("Variaciones automáticas: el orquestador escribe las direcciones del frame; ilegibles → las predeterminadas", async () => {
  await setup(async ({ runner, rpc, launcher }) => {
    await rpc.batch({ ops: [hero] });
    const agents = [{ provider: "claude" }, { provider: "claude" }];
    const res = await launcher.launch({ mode: "variants", task: "", agents, variant: { sourceId: "h1", axis: "creative", judge: false, auto: true } }, "editor");
    assert.match(runner.lastStdin(res.leadThreadId!), /2 variaciones de «Hero» \(h1\) · eje Creativo/);
    finish(runner, res.leadThreadId!, json({ directions: [{ label: "Señalética", brief: "Como un cartel de metro", dims: ["metáfora: metro"] }, { label: "Revista", brief: "Portada editorial" }] }));
    await settle();
    const team = members(runner, res.groupId);
    assert.deepEqual(team.map((t) => t.group!.direction), ["Señalética", "Revista"]);
    assert.equal(team[0]!.group!.variant!.axis, "creative");
    assert.match(runner.lastStdin(team[0]!.id), /Dirección del orquestador: «Como un cartel de metro»/);

    const fallback = await launcher.launch({ mode: "variants", task: "", agents, variant: { sourceId: "h1", axis: "layout", judge: false, auto: true } }, "editor");
    finish(runner, fallback.leadThreadId!, "x");
    await settle();
    finish(runner, fallback.leadThreadId!, "y");
    await settle();
    assert.deepEqual(members(runner, fallback.groupId).map((t) => t.group!.direction), ["Columna centrada", "Dos columnas"]);
  });
});

test("Una a una: se lanza de una en una sabiendo las anteriores; el Crítico espera a la última", async () => {
  await setup(async ({ runner, rpc, launcher }) => {
    await rpc.batch({ ops: [hero] });
    const agents = [{ provider: "claude" }, { provider: "claude" }, { provider: "claude" }];
    const res = await launcher.launch({ mode: "variants", task: "", agents, variant: { sourceId: "h1", axis: "layout", judge: true, sequential: true } }, "editor");
    assert.equal(res.agents.length, 1);
    assert.equal(members(runner, res.groupId).length, 1);
    finish(runner, res.agents[0]!.threadId, "Columna con mucho aire");
    await settle();
    const two = members(runner, res.groupId);
    assert.equal(two.length, 2);
    assert.match(runner.lastStdin(two[1]!.id), /Ya se hicieron estas variaciones[\s\S]*Columna con mucho aire/);
    assert.equal([...runner.threads.values()].filter((t) => t.judge && !t.judge.lead).length, 0);
    finish(runner, two[1]!.id, "Dos columnas densas");
    await settle();
    const three = members(runner, res.groupId);
    assert.equal(three.length, 3);
    assert.match(runner.lastStdin(three[2]!.id), /Dos columnas densas/);
    finish(runner, three[2]!.id, "Rejilla");
    await settle();
    assert.equal([...runner.threads.values()].filter((t) => t.judge && !t.judge.lead).length, 1);
  });
});

test("Detener desde un agente externo no toca al orquestador de la persona; status cuenta al orquestador", async () => {
  await setup(async ({ runner, launcher }) => {
    const res = await launcher.launch({ mode: "split", orchestrate: true, task: "Algo", agents: [{ provider: "claude" }, { provider: "claude" }] }, "editor");
    assert.throws(() => launcher.stopGroup(res.groupId, { origin: "mcp" }), /Ese grupo no existe/);
    await assert.rejects(launcher.status(res.groupId, 0, "mcp"), /Ese grupo no existe/);
    assert.equal(runner.threads.get(res.leadThreadId!)!.status, "running");
    assert.equal((await launcher.status(res.groupId, 0, "editor")).running, 1);
    // Sigue su curso: el plan se lanza.
    finish(runner, res.leadThreadId!, json({ parts: [{ name: "Cabecera", brief: "x" }] }));
    await settle();
    assert.equal(members(runner, res.groupId).length, 1);
  });
});

test("«Detener todos» durante el plan en cola no lanza a nadie después", async () => {
  await setup(async ({ runner, launcher }) => {
    const res = await launcher.launch({ mode: "split", orchestrate: true, task: "Algo", agents: [{ provider: "claude" }] }, "editor");
    finish(runner, res.leadThreadId!, json({ parts: [{ name: "Cabecera", brief: "x" }] }));
    // En el mismo tick, antes de que corra la cola del lanzador.
    launcher.stopGroup(res.groupId);
    await settle();
    assert.equal(members(runner, res.groupId).length, 0);
  });
});

test("Una a una: el nombre del agente es el de su contenedor; «Detener todos» quita las copias sin lanzar", async () => {
  await setup(async ({ runner, rpc, store, launcher }) => {
    await rpc.batch({ ops: [hero] });
    const agents = [{ provider: "claude" }, { provider: "claude" }, { provider: "claude" }];
    const res = await launcher.launch({ mode: "variants", task: "", agents, variant: { sourceId: "h1", axis: "layout", judge: true, sequential: true } }, "editor");
    finish(runner, res.agents[0]!.threadId, "Primera");
    await settle();
    const two = members(runner, res.groupId);
    assert.equal(two.length, 2);
    for (const t of two) assert.ok(t.group!.zoneName!.startsWith(`${t.agentName} · `), `${t.agentName} vs ${t.group!.zoneName}`);
    const third = (await store.get()).pages[0]!.children.map((n) => n.id).filter((id) => !two.some((t) => t.group!.zoneId === id) && id !== "h1");
    assert.equal(third.length, 1);
    launcher.stopGroup(res.groupId);
    await settle();
    const left = (await store.get()).pages[0]!.children.map((n) => n.id);
    assert.ok(!left.includes(third[0]!), "la copia sin lanzar sigue en el documento");
    assert.equal(members(runner, res.groupId).length, 2);
  });
});

test("Reinicio: el orquestador que quedó a medias lo avisa una vez; el terminado no", async () => {
  await setup(async ({ runner, rpc, store, launcher }) => {
    const res = await launcher.launch({ mode: "split", orchestrate: true, task: "Algo", agents: [{ provider: "claude" }, { provider: "claude" }] }, "editor");
    finish(runner, res.leadThreadId!, json({ parts: [{ name: "Cabecera", brief: "x" }] }));
    await settle();
    const done = await launcher.launch({ mode: "split", orchestrate: true, task: "Otra", agents: [{ provider: "claude" }] }, "editor");
    finish(runner, done.leadThreadId!, "nada");
    await settle();
    finish(runner, done.leadThreadId!, "nada");
    await settle();
    launcher.dispose();
    // «Reinicio»: otro lanzador sobre los mismos hilos (las fases en memoria se perdieron).
    const again = createLauncher({ runner, rpc, store, timers, now: () => 3_000_000 });
    const again2 = createLauncher({ runner, rpc, store, timers, now: () => 3_000_001 });
    const interrupted = (id: string) => statuses(runner.threads.get(id)!).filter((s) => /interrumpida/.test(s)).length;
    assert.equal(interrupted(res.leadThreadId!), 1);
    assert.equal(interrupted(done.leadThreadId!), 0);
    again.dispose();
    again2.dispose();
  });
});
