import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { profileView, type ApiProfile } from "../../../src/core/agents/apiProfiles.ts";
import type { ThreadGroup } from "../../../src/core/agents/group.ts";
import { READ_TOOLS } from "../../../src/core/agents/tools.ts";
import { threadCost } from "../../../src/core/agents/usage.ts";
import { API_TEXT, ApiTurnError, type ApiRuntime, type ApiTurnEvent, type ApiTurnInput } from "../../../src/server/agents/api/runtime.ts";
import { PLAN_PROMPT, INTERRUPT_PREFIX, INTERRUPT_STATUS } from "../../../src/server/agents/prompts.ts";
import { agentProcessEnv, AgentRunner } from "../../../src/server/agents/runner.ts";

const PROFILE: ApiProfile = { id: "p-aaaaaaaaaa", label: "OpenRouter", kind: "openrouter", baseUrl: "https://openrouter.ai/api/v1", model: "x/y", contextTokens: 100_000 };
const LOCAL: ApiProfile = { id: "p-bbbbbbbbbb", label: "Ollama", kind: "openai-compatible", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen" };

type Script = (input: ApiTurnInput, emit: (e: ApiTurnEvent) => void) => Promise<void>;

/** Runtime falso: registra cada turno y ejecuta el guion; sin guion, responde «Hecho» con uso. */
function fakeRuntime(keys: Record<string, boolean> = { [PROFILE.id]: true }) {
  const turns: ApiTurnInput[] = [];
  const forgotten: string[] = [];
  let script: Script | null = null;
  const views = () => [PROFILE, LOCAL].map((p) => profileView(p, !!keys[p.id]));
  const rt: ApiRuntime & { turns: ApiTurnInput[]; forgotten: string[]; next(s: Script | null): void } = {
    turns,
    forgotten,
    next: (s) => (script = s),
    profiles: views,
    resolveProfileId: (id) => (id ? (views().some((p) => p.id === id) ? id : null) : PROFILE.id),
    async run(input, emit) {
      turns.push(input);
      if (script) return script(input, emit);
      if (!input.session) emit({ type: "session", id: `api-${String(turns.length).padStart(12, "0")}` });
      emit({ type: "text", text: "Hech" });
      emit({ type: "text", text: input.role === "critic" ? "o. VEREDICTO: APROBADO" : "o" });
      emit({ type: "message_end" });
      emit({ type: "usage", usage: { input: 10, cached: 2, output: 3, costUsd: 0.001 }, session: input.session ?? `api-${String(turns.length).padStart(12, "0")}`, model: "x/y", window: 100_000 });
    },
    forget: (s) => forgotten.push(...s),
  };
  return rt;
}

async function withRunner(fn: (runner: AgentRunner, rt: ReturnType<typeof fakeRuntime>, dir: string) => Promise<void>, rt = fakeRuntime()) {
  const dir = await mkdtemp(join(tmpdir(), "jav-agents-api-"));
  const runner = new AgentRunner(dir, {
    port: 4573,
    mcp: { command: "/bin/mcp", args: ["mcp.ts"] },
    bins: { claude: null, codex: null },
    api: rt,
    context: async () => ({ docId: "d1", docName: "App", page: { id: "page-1", name: "P" }, selection: [] }),
  });
  try {
    await fn(runner, rt, dir);
  } finally {
    runner.stopAll();
    await runner.save();
    await rm(dir, { recursive: true, force: true });
  }
}

const settle = () => new Promise((r) => setTimeout(r, 10));
const waitIdle = async (runner: AgentRunner, id: string) => {
  for (let i = 0; i < 200 && runner.threads.get(id)?.status === "running"; i++) await settle();
};

test("API: proveedores con perfiles (sin clave) y el primero utilizable por defecto", async () => {
  await withRunner(async (runner, rt) => {
    const api = runner.providers().find((p) => p.id === "api")!;
    assert.equal(api.available, true);
    assert.deepEqual(api.models.map((m) => m.id), [PROFILE.id, LOCAL.id]);
    assert.match(api.models[0]!.hint, /openrouter\.ai · HTTPS/);
    const thread = await runner.send({ provider: "api", prompt: "hola" });
    await waitIdle(runner, thread.id);
    assert.equal(thread.model, PROFILE.id);
    assert.equal(rt.turns[0]!.profileId, PROFILE.id);
    // Texto en vivo en un solo mensaje, uso del proveedor (con su coste) y la ventana del perfil.
    assert.deepEqual(thread.items.map((i) => [i.kind, i.text]), [["user", "hola"], ["assistant", "Hecho"]]);
    assert.equal(thread.usage?.outputTokens, 3);
    assert.equal(threadCost(thread.usage), 0.001);
    assert.equal(thread.usage?.context?.window, 100_000);
    assert.equal(thread.status, "idle");
  });
});

test("API: cancelar conserva el aviso si no se pudo guardar la conversación", async () => {
  await withRunner(async (runner, rt) => {
    rt.next(async ({ signal }) => {
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
      const error = new ApiTurnError(API_TEXT.canceled);
      error.persistence = "No se pudo guardar la conversación.";
      throw error;
    });
    const thread = await runner.send({ provider: "api", prompt: "hola" });
    runner.stop(thread.id);
    await waitIdle(runner, thread.id);
    assert.ok(thread.items.some((item) => item.text === "Aviso: No se pudo guardar la conversación."));
    assert.equal(thread.status, "idle");
  });
});

test("API: permisos por rol, plan y grupo llegan como herramientas del turno", async () => {
  await withRunner(async (runner, rt) => {
    const design = await runner.send({ provider: "api", prompt: "a", review: 1, settings: { model: PROFILE.id, permissions: { level: "documents", export: true, remoteImages: true } } });
    await waitIdle(runner, design.id);
    const [d, c] = rt.turns;
    assert.ok(d!.tools.includes("jav_batch_design") && d!.tools.includes("jav_create_document") && d!.tools.includes("jav_export_html"));
    assert.equal(d!.mcpEnv.JAV_ALLOWED_TOOLS, d!.tools.join(","));
    assert.equal(d!.mcpEnv.JAV_EXPORT_SANDBOX, "1");
    assert.equal(d!.mcpEnv.JAV_ALLOW_REMOTE, "1");
    assert.match(d!.mcpEnv.JAV_AGENT_NAME!, / · Diseñador$/);
    // Crítica automática: el Crítico solo lee, en su propia conversación.
    assert.equal(c!.role, "critic");
    assert.deepEqual(c!.tools, READ_TOOLS);
    assert.equal(c!.session, undefined);
    assert.ok(!Object.values(c!.mcpEnv).join(" ").includes("sk-"));

    const plan = await runner.send({ provider: "api", prompt: "b", settings: { model: PROFILE.id, plan: true } });
    await waitIdle(runner, plan.id);
    const p = rt.turns.at(-1)!;
    assert.deepEqual(p.tools, READ_TOOLS);
    assert.ok(p.system.includes(PLAN_PROMPT));
    assert.equal(p.mcpEnv.JAV_ALLOW_REMOTE, undefined);
    assert.equal(runner.threads.get(plan.id)!.pendingPlan?.ready, true);
    await runner.decidePlan(plan.id, true);
    await waitIdle(runner, plan.id);
    assert.ok(rt.turns.at(-1)!.tools.includes("jav_batch_design"));
    assert.equal(rt.turns.at(-1)!.session, p.session ?? rt.turns.at(-1)!.session, "misma conversación del rol");

    const read = await runner.send({ provider: "api", prompt: "c", settings: { model: PROFILE.id, permissions: { level: "read", export: true, remoteImages: false } } });
    await waitIdle(runner, read.id);
    assert.deepEqual(rt.turns.at(-1)!.tools, READ_TOOLS);

    // Un hilo en grupo pierde deshacer, kits, estilos y documentos aunque los pida.
    const grouped = runner.threads.get(read.id)!;
    grouped.group = { id: "g1abc", mode: "split", index: 0, size: 2, color: 0, zoneId: "z1abc", docId: "d1", part: "Cabecera", origin: "editor" } satisfies ThreadGroup;
    await runner.send({ provider: "api", threadId: grouped.id, prompt: "d", settings: { model: PROFILE.id, permissions: { level: "documents", export: false, remoteImages: false, assets: true } } });
    await waitIdle(runner, grouped.id);
    const g = rt.turns.at(-1)!;
    for (const t of ["jav_undo", "jav_import_kit", "jav_create_document", "jav_apply_style", "jav_generate_image"]) assert.ok(!g.tools.includes(t), t);
    assert.ok(g.tools.includes("jav_batch_design"));
  });
});

test("API: detener aborta el turno; interrumpir sigue en la misma conversación", async () => {
  await withRunner(async (runner, rt) => {
    const hang: Script = (input, emit) =>
      new Promise((_, reject) => {
        if (!input.session) emit({ type: "session", id: "api-000000000077" });
        emit({ type: "text", text: "trabajando" });
        input.signal.addEventListener("abort", () => reject(new ApiTurnError(API_TEXT.canceled)));
      });
    rt.next(hang);
    const thread = await runner.send({ provider: "api", prompt: "largo" });
    assert.equal(thread.status, "running");
    assert.equal(runner.isBusy(thread.id), true);
    runner.stop(thread.id);
    await waitIdle(runner, thread.id);
    assert.equal(rt.turns[0]!.signal.aborted, true);
    assert.equal(thread.items.at(-1)!.text, "Detenido");
    assert.ok(!thread.items.some((i) => i.kind === "error"), "parar no es un error");
    assert.equal(thread.items.find((i) => i.kind === "assistant")!.text, "trabajando");

    rt.next(hang);
    await runner.send({ provider: "api", threadId: thread.id, prompt: "sigue" });
    rt.next(null);
    await runner.submit({ provider: "api", threadId: thread.id, prompt: "mejor azul", delivery: "interrupt" });
    await waitIdle(runner, thread.id);
    const last = rt.turns.at(-1)!;
    assert.equal(last.session, "api-000000000077");
    assert.ok(last.prompt.includes(`\n\n${INTERRUPT_PREFIX}\n\nmejor azul`));
    assert.ok(thread.items.some((i) => i.text === INTERRUPT_STATUS));
  });
});

test("API: la cola espera al turno y un error del proveedor se ve sin pausar el hilo para siempre", async () => {
  await withRunner(async (runner, rt) => {
    let release!: () => void;
    rt.next((_i, emit) => new Promise<void>((r) => (release = () => (emit({ type: "message_end" }), r()))));
    const thread = await runner.send({ provider: "api", prompt: "uno" });
    const queued = await runner.submit({ provider: "api", threadId: thread.id, prompt: "dos" });
    assert.ok(queued.queueId);
    rt.next(null);
    release();
    await settle();
    await waitIdle(runner, thread.id);
    assert.equal(rt.turns.length, 2);
    assert.equal(rt.turns[1]!.prompt.endsWith("dos"), true);

    rt.next(async () => {
      throw new ApiTurnError("el proveedor respondió HTTP 401 (revisa la clave)");
    });
    await runner.send({ provider: "api", threadId: thread.id, prompt: "tres" });
    await waitIdle(runner, thread.id);
    assert.equal(thread.status, "error");
    assert.equal(thread.items.at(-1)!.kind, "error");
    assert.match(thread.items.at(-1)!.text, /HTTP 401/);
  });
});

test("API: un turno que falla o se detiene deja sin confirmar la herramienta sin resultado", async () => {
  await withRunner(async (runner, rt) => {
    const tools = (emit: (e: ApiTurnEvent) => void) => {
      emit({ type: "tool_start", ref: "a", tool: "jav_get_state", input: {} });
      emit({ type: "tool_end", ref: "a", ok: true });
      emit({ type: "tool_start", ref: "b", tool: "jav_batch_design", input: {} });
    };
    const expected = [["jav_get_state", "done"], ["jav_batch_design", "unconfirmed"]];
    const states = (id: string) => runner.threads.get(id)!.items.filter((i) => i.kind === "tool").map((i) => [i.tool, i.status]);

    rt.next(async (_input, emit) => {
      tools(emit);
      throw new ApiTurnError("sin conexión");
    });
    const failed = await runner.send({ provider: "api", prompt: "falla" });
    await waitIdle(runner, failed.id);
    assert.equal(failed.status, "error");
    assert.deepEqual(states(failed.id), expected);

    rt.next((input, emit) => new Promise((_, reject) => {
      tools(emit);
      input.signal.addEventListener("abort", () => reject(new ApiTurnError(API_TEXT.canceled)));
    }));
    const stopped = await runner.send({ provider: "api", prompt: "largo" });
    runner.stop(stopped.id);
    await waitIdle(runner, stopped.id);
    assert.equal(stopped.items.at(-1)!.text, "Detenido");
    assert.deepEqual(states(stopped.id), expected);
  });
});

test("API: perfil que ya no existe y sin runtime", async () => {
  await withRunner(async (runner) => {
    await assert.rejects(runner.send({ provider: "api", prompt: "x", settings: { model: "p-zzzzzzzzzz" } }), { message: API_TEXT.missingProfile });
    await assert.rejects(runner.send({ provider: "api", prompt: "x", settings: { model: "no-es-un-perfil" } }), /modelo desconocido/);
    await assert.rejects(runner.send({ provider: "claude", prompt: "x" }), /no está instalado/);
  });
  const dir = await mkdtemp(join(tmpdir(), "jav-agents-api-"));
  try {
    const bare = new AgentRunner(dir, { port: 4573, mcp: { command: "x", args: [] }, bins: { claude: "/bin/c", codex: null }, context: async () => ({ docId: "d", docName: "D", selection: [] }) });
    assert.equal(bare.providers().some((p) => p.id === "api"), false);
    await assert.rejects(bare.send({ provider: "api", prompt: "x" }), /no están disponibles/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("API: historial guardado y recargado; borrar el hilo olvida sus conversaciones", async () => {
  await withRunner(async (runner, rt, dir) => {
    const thread = await runner.send({ provider: "api", prompt: "hola" });
    await waitIdle(runner, thread.id);
    await runner.save();
    const saved = JSON.parse(await readFile(join(dir, ".agents.json"), "utf8"));
    assert.equal(saved[0].provider, "api");
    const again = new AgentRunner(dir, { port: 4573, mcp: { command: "x", args: [] }, bins: { claude: null, codex: null }, api: rt, context: async () => ({ docId: "d", docName: "D", selection: [] }) });
    await again.init();
    const restored = again.threads.get(thread.id)!;
    assert.equal(restored.settings?.model, PROFILE.id);
    assert.equal(restored.sessions.designer, thread.sessions.designer);
    again.remove(thread.id);
    assert.deepEqual(rt.forgotten, [thread.sessions.designer]);
    await again.save();
  });
});

test("historial antiguo de CLI sigue cargando junto a hilos por API", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-agents-api-"));
  try {
    const now = new Date().toISOString();
    await writeFile(join(dir, ".agents.json"), JSON.stringify([
      { id: "t1", provider: "claude", model: "sonnet", title: "x", status: "running", items: [{ id: 1, kind: "user", text: "hola", at: now }], sessionId: "abc", createdAt: now, updatedAt: now },
      { id: "t2", provider: "api", model: PROFILE.id, title: "y", status: "idle", items: [], sessions: { designer: "api-000000000001" }, settings: { model: PROFILE.id, effort: "high", plan: false, permissions: { level: "design" }, budgetUsd: 5 }, createdAt: now, updatedAt: now },
    ]));
    const runner = new AgentRunner(dir, { port: 4573, mcp: { command: "x", args: [] }, bins: { claude: null, codex: null }, api: fakeRuntime(), context: async () => ({ docId: "d", docName: "D", selection: [] }) });
    await runner.init();
    assert.deepEqual(runner.threads.get("t1")!.sessions, { ui: "abc" });
    assert.equal(runner.threads.get("t1")!.status, "idle");
    // Un esfuerzo que la API no admite invalida los ajustes guardados (se vuelven a pedir al enviar).
    assert.equal(runner.threads.get("t2")!.settings, undefined);
    assert.equal(runner.threads.get("t2")!.sessions.designer, "api-000000000001");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("entorno de los CLI: fuera claves ajenas, se conserva la autenticación de Claude y Codex", () => {
  const env = agentProcessEnv({ PATH: "/bin", GEMINI_API_KEY: "g", GOOGLE_API_KEY: "g2", OPENROUTER_API_KEY: "o", ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "oa", JAV_OPENAI_API_KEY: "j" });
  assert.deepEqual(Object.keys(env).sort(), ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "PATH"]);
});

test("planes y colas antiguos sin huella requieren una nueva elección y no consumen el mensaje", async () => {
  await withRunner(async (runner, rt) => {
    const thread = await runner.send({ provider: "api", prompt: "plan", settings: { model: PROFILE.id, plan: true } });
    await waitIdle(runner, thread.id);
    assert.ok(thread.pendingPlan?.ready);
    delete thread.settings!.apiTarget;
    await assert.rejects(runner.decidePlan(thread.id, true), { message: API_TEXT.missingPlan });
    assert.ok(thread.pendingPlan?.ready);
    await runner.decidePlan(thread.id, false);
    thread.queuePaused = true;
    thread.queue = [{ id: "qlegacy", role: "designer", review: 1, withSelection: false, text: "Privado",
      settings: thread.settings!, at: new Date().toISOString() }];
    await assert.rejects(runner.queueAction(thread.id, "resume"), { message: API_TEXT.missingQueueTarget });
    await assert.rejects(runner.queueAction(thread.id, "now", "qlegacy"), { message: API_TEXT.missingQueueTarget });
    assert.equal(thread.queue.length, 1);
    assert.equal(thread.queuePaused, true);
    assert.equal(rt.turns.length, 1);
  });
});

test("#35: borrar un hilo con un turno por API en curso olvida también la sesión que abra ese turno", async () => {
  await withRunner(async (runner, rt) => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    rt.next(async (_input, emit) => { await gate; emit({ type: "session", id: "api-late00000000" }); });
    const thread = await runner.send({ provider: "api", prompt: "hola" });
    runner.remove(thread.id);
    release();
    for (let i = 0; i < 50 && !rt.forgotten.includes("api-late00000000"); i++) await settle();
    assert.ok(rt.forgotten.includes("api-late00000000"));
    assert.equal(runner.threads.has(thread.id), false);
  });
});
