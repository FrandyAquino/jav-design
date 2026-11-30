import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentRole, ChatThread } from "../../../src/core/agents/chat.ts";
import { locate } from "../../../src/core/model/tree.ts";
import { createLauncher, NOT_ACTIVE, TIMEOUT_STATUS, type LauncherTimers } from "../../../src/server/agents/launcher.ts";
import { AgentRunner } from "../../../src/server/agents/runner.ts";
import { createAgentsRpc, RECURSION_MESSAGE } from "../../../src/server/api/agentsRpc.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

const mcp = { command: "/usr/local/bin/node", args: ["/app/mcp.js"] };

class TestRunner extends AgentRunner {
  launched: { role: AgentRole; args: string[]; stdin: string }[] = [];
  /** true = el turno queda "trabajando" (como un proceso vivo). */
  keepRunning = true;
  stops: string[] = [];
  /** Índice (0…) del `sendGrouped` que falla, como un adjunto que caduca a mitad del lanzamiento. */
  failOn = -1;
  private grouped = 0;
  /** Se llama al empezar cada `sendGrouped` (con su índice). */
  beforeGrouped?: (index: number) => void;
  override async sendGrouped(...args: Parameters<AgentRunner["sendGrouped"]>) {
    this.beforeGrouped?.(this.grouped);
    if (this.grouped++ === this.failOn) throw new Error("el adjunto ya no existe");
    return super.sendGrouped(...args);
  }
  protected override launch(thread: ChatThread, role: AgentRole, _bin: string, args: string[], stdin: string) {
    this.launched.push({ role, args, stdin });
    thread.status = this.keepRunning ? "running" : "idle";
  }
  override stop(threadId: string) {
    this.stops.push(threadId);
    super.stop(threadId);
  }
}

interface FakeTimer {
  fn: () => void;
  ms: number;
  cleared: boolean;
}

function fakeTimers(): LauncherTimers & { list: FakeTimer[]; fire(): void } {
  const list: FakeTimer[] = [];
  return {
    list,
    set(fn, ms) {
      const t = { fn, ms, cleared: false };
      list.push(t);
      return t;
    },
    clear(handle) {
      if (handle) (handle as FakeTimer).cleared = true;
    },
    fire() {
      for (const t of list) if (!t.cleared) {
        t.cleared = true;
        t.fn();
      }
    },
  };
}

const bridge: EditorBridge = { connected: () => true, request: async () => ({ ok: true }) };

async function setup(fn: (ctx: {
  runner: TestRunner;
  store: DocStore;
  rpc: ReturnType<typeof createRpc>;
  timers: ReturnType<typeof fakeTimers>;
  launcher: ReturnType<typeof createLauncher>;
  events: unknown[];
}) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "jav-launcher-"));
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
  const timers = fakeTimers();
  const events: unknown[] = [];
  let seq = 0;
  const launcher = createLauncher({
    runner,
    rpc,
    store,
    timers,
    now: () => 1_000_000,
    ids: (_doc, n) => Array.from({ length: n }, () => `z${seq++}`),
    onLaunch: (e) => events.push(e),
  });
  try {
    await fn({ runner, store, rpc, timers, launcher, events });
  } finally {
    launcher.dispose();
    await runner.save();
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
}

const split = (parts: string[], extra: Record<string, unknown> = {}) => ({
  mode: "split",
  task: "Landing de una app de notas",
  agents: parts.map((part) => ({ provider: "claude", part })),
  ...extra,
});

test("split con 3 agentes: 3 frames en un lote y 3 hilos con su zona y colores libres", async () => {
  await setup(async ({ runner, store, launcher, events }) => {
    const before = store.activity.length;
    const result = await launcher.launch(split(["Cabecera", "Precios", "Preguntas frecuentes"]), "editor");
    assert.equal(result.agents.length, 3);
    assert.deepEqual(result.agents.map((a) => a.color), [0, 1, 2]);

    // Un solo commit (un ⌘Z) firmado como «Tú».
    assert.equal(store.activity.length, before + 1);
    assert.equal(store.activity.at(-1)?.agent, "Tú");
    const doc = await store.get();
    const roots = doc.pages.find((p) => p.id === store.activePage())!.children;
    assert.deepEqual(roots.map((n) => [n.x, n.y, n.width, n.height]), [
      [0, 0, 1440, 1024],
      [1560, 0, 1440, 1024],
      [3120, 0, 1440, 1024],
    ]);

    for (const [i, a] of result.agents.entries()) {
      const thread = runner.threads.get(a.threadId)!;
      assert.equal(thread.group?.zoneId, roots[i]!.id);
      assert.equal(thread.group?.origin, "editor");
      assert.equal(thread.group?.part, ["Cabecera", "Precios", "Preguntas frecuentes"][i]);
      assert.equal(roots[i]!.name, `${a.name} · ${thread.group?.part}`);
      assert.equal(runner.zoneOf(`${a.name} · Diseñador`, store.active)?.zoneId, a.zoneId);
    }
    // El encargo va por stdin con el bloque de trabajo en paralelo; sin crítica (review 0) un turno por agente.
    assert.equal(runner.launched.length, 3);
    assert.match(runner.launched[0]!.stdin, /\[Trabajo en paralelo · 3 agentes · modo Repartir\]/);
    assert.match(runner.launched[0]!.stdin, /Landing de una app de notas/);
    assert.deepEqual(events, [{ groupId: result.groupId, origin: "editor", by: "Tú", count: 3, threadIds: result.agents.map((a) => a.threadId) }]);

    // Un segundo lanzamiento coge los colores libres.
    const next = await launcher.launch(split(["Pie"]), "editor");
    assert.deepEqual(next.agents.map((a) => a.color), [3]);
  });
});

test("compare: etiqueta del modelo en el contenedor", async () => {
  await setup(async ({ store, launcher }) => {
    const result = await launcher.launch(
      {
        mode: "compare",
        task: "Pantalla de inicio",
        agents: [{ provider: "claude", settings: { model: "claude-opus-5-5" } }, { provider: "codex" }],
        target: { kind: "screens", preset: "mobile" },
      },
      "editor",
    );
    assert.deepEqual(result.agents.map((a) => a.zoneName), [`${result.agents[0]!.name} · Opus 5.5`, `${result.agents[1]!.name} · Codex`]);
    const doc = await store.get();
    assert.equal(locate(doc, result.agents[1]!.zoneId)?.node.width, 390);
  });
});

test("sections con un padre sin layout vertical: error y ningún hilo ni frame", async () => {
  await setup(async ({ runner, store, rpc, launcher }) => {
    await rpc.batch({ ops: [{ op: "insert", node: { type: "frame", id: "landing", name: "Landing", width: 800, height: 600 } }] });
    const activity = store.activity.length;
    await assert.rejects(
      launcher.launch(split(["A", "B"], { target: { kind: "sections", parentId: "landing" } }), "editor"),
      /Para repartir por secciones elige un frame con auto layout vertical/,
    );
    assert.equal(runner.threads.size, 0);
    assert.equal(store.activity.length, activity);
    // Los nombres reservados se devolvieron: el siguiente lanzamiento puede usar cualquiera.
    const ok = await launcher.launch(split(["A"]), "editor");
    assert.equal(ok.agents.length, 1);
  });
});

test("sections con frame vertical: hijos al final, en orden", async () => {
  await setup(async ({ store, rpc, launcher }) => {
    await rpc.batch({ ops: [{ op: "insert", node: { type: "frame", id: "landing", name: "Landing", width: 800, layout: "vertical" } }] });
    const result = await launcher.launch(split(["Cabecera", "Pie"], { target: { kind: "sections", parentId: "landing" } }), "editor");
    const doc = await store.get();
    const parent = locate(doc, "landing")!.node;
    assert.deepEqual(parent.children?.map((n) => n.id), result.agents.map((a) => a.zoneId));
    assert.equal(parent.children?.[0]?.width, "fill");
  });
});

test("si el lote de contenedores falla, no hay hilos", async () => {
  await setup(async ({ runner, store, rpc }) => {
    // Ids que chocan con un nodo existente: el lote entero se rechaza.
    await rpc.batch({ ops: [{ op: "insert", node: { type: "frame", id: "zdup", name: "x", width: 10, height: 10 } }] });
    const launcher = createLauncher({ runner, rpc, store, timers: fakeTimers(), ids: () => ["zdup"] });
    await assert.rejects(launcher.launch(split(["Cabecera"]), "editor"));
    assert.equal(runner.threads.size, 0);
    assert.equal(runner.launched.length, 0);
    launcher.dispose();
  });
});

for (const failOn of [0, 1]) {
  test(`si falla el agente ${failOn + 1} de 3 tras reservar: sin hilos, sin contenedores y nombres libres`, async () => {
    await setup(async ({ runner, store, launcher }) => {
      const pool = ["Nova", "Lía", "Bruno"];
      const activity = store.activity.length;
      const roots = () => store.get().then((d) => d.pages.find((p) => p.id === store.activePage())!.children.length);
      runner.failOn = failOn;
      await assert.rejects(launcher.launch(split(["Cabecera", "Precios", "Pie"], { agentNames: pool }), "editor"), (err: Error) => {
        assert.match(err.message, /^No se pudo lanzar el grupo: el adjunto ya no existe\./);
        assert.equal(/Se detuvo a los que ya habían empezado/.test(err.message), failOn > 0);
        assert.doesNotMatch(err.message, /bórralos a mano/);
        return true;
      });
      assert.equal(await roots(), 0);
      // Reservar y quitar: dos lotes, los dos firmados como «Tú».
      assert.equal(store.activity.length, activity + 2);
      assert.deepEqual(store.activity.slice(-2).map((a) => a.agent), ["Tú", "Tú"]);
      assert.match(store.activity.at(-1)!.summary, /^Quitar contenedores reservados · /);
      assert.equal(runner.threads.size, 0);
      assert.deepEqual(runner.stops.length, failOn);
      // Los tres nombres vuelven a estar libres.
      runner.failOn = -1;
      const ok = await launcher.launch(split(["Cabecera", "Precios", "Pie"], { agentNames: pool }), "editor");
      assert.deepEqual(ok.agents.map((a) => a.name).sort(), [...pool].sort());
      assert.equal(await roots(), 3);
    });
  });
}

test("adjunto caducado: error antes del lote de contenedores (ni frames ni hilos)", async () => {
  await setup(async ({ runner, store, launcher }) => {
    const activity = store.activity.length;
    await assert.rejects(
      launcher.launch(split(["A", "B"], { attachments: [{ id: "a".repeat(32) }] }), "editor"),
      /adjuntos no están disponibles|no existe/,
    );
    assert.equal(store.activity.length, activity);
    assert.equal(runner.threads.size, 0);
    assert.equal(runner.launched.length, 0);
  });
});

test("zoneName: fijo al lanzar; cambiar de modelo en Lado a lado no cambia la zona", async () => {
  await setup(async ({ runner, store, launcher }) => {
    const result = await launcher.launch({ mode: "compare", task: "x", agents: [{ provider: "claude", settings: { model: "claude-opus-5-5" } }] }, "editor");
    const a = result.agents[0]!;
    const thread = runner.threads.get(a.threadId)!;
    assert.equal(thread.group?.zoneName, a.zoneName);
    thread.model = "claude-sonnet-5-5";
    assert.equal(runner.zoneOf(`${a.name} · Diseñador`, store.active)?.name, `${a.name} · Opus 5.5`);
  });
});

test("MCP: el reloj se arma tras cada sendGrouped y no para los que ya no trabajan", async () => {
  await setup(async ({ runner, timers, launcher }) => {
    const armed: number[] = [];
    runner.beforeGrouped = () => armed.push(timers.list.length);
    await launcher.launch(split(["A", "B", "C"]), "mcp", { by: "X" });
    assert.deepEqual(armed, [0, 1, 2]);
    runner.beforeGrouped = undefined;
    for (const t of runner.threads.values()) t.status = "idle";
    timers.list.length = 0;
    runner.keepRunning = false;
    await launcher.launch(split(["A", "B"]), "mcp", { by: "X" });
    assert.equal(timers.list.length, 0);
  });
});

test("modelo desconocido o proveedor sin instalar: error antes de reservar contenedores", async () => {
  await setup(async ({ runner, store, launcher }) => {
    const activity = store.activity.length;
    await assert.rejects(
      launcher.launch({ mode: "compare", task: "x", agents: [{ provider: "claude", settings: { model: "gpt-9" } }] }, "editor"),
      /modelo desconocido/,
    );
    await assert.rejects(
      launcher.launch({ mode: "compare", task: "x", agents: [{ provider: "claude", settings: { permissions: { level: "read" } } }] }, "editor"),
      /Solo lectura/,
    );
    assert.equal(store.activity.length, activity);
    assert.equal(runner.threads.size, 0);
  });
});

test("tope de 6 trabajando: 4 + 3 → error con el texto", async () => {
  await setup(async ({ launcher }) => {
    await launcher.launch(split(["A", "B", "C", "D"]), "editor");
    await assert.rejects(launcher.launch(split(["E", "F", "G"]), "editor"), {
      message: "Ya hay 4 agentes trabajando en paralelo; puedes lanzar 2 más o detener alguno.",
    });
    await launcher.launch(split(["E", "F"]), "editor");
    await assert.rejects(launcher.launch(split(["G"]), "editor"), /Ya hay 6 agentes trabajando en paralelo; detén alguno/);
  });
});

test("lanzamientos simultáneos no se saltan el tope", async () => {
  await setup(async ({ launcher }) => {
    const results = await Promise.allSettled([launcher.launch(split(["A", "B", "C", "D"]), "editor"), launcher.launch(split(["E", "F", "G"]), "editor")]);
    assert.deepEqual(results.map((r) => r.status), ["fulfilled", "rejected"]);
  });
});

test("un solo grupo MCP vivo a la vez", async () => {
  await setup(async ({ launcher }) => {
    const first = await launcher.launch(split(["A"]), "mcp", { by: "Claude Code" });
    await assert.rejects(launcher.launch(split(["B"]), "mcp", { by: "Claude Code" }), new RegExp(`\\(${first.groupId}\\); espera o detenlo con jav_stop_agents`));
    // Los del editor no cuentan como grupo MCP.
    await launcher.launch(split(["C"]), "editor");
  });
});

test("MCP: presupuesto 1 por defecto (máx. 5), permisos fijos, sin crítica y firma del agente externo", async () => {
  await setup(async ({ runner, store, launcher }) => {
    const result = await launcher.launch(
      {
        ...split(["A", "B"]),
        review: 3,
        agents: [
          { provider: "claude", part: "A", settings: { permissions: { level: "documents", export: true, remoteImages: true }, plan: true } },
          { provider: "claude", part: "B", settings: { budgetUsd: 50 } },
        ],
      },
      "mcp",
      { by: "Claude Code" },
    );
    const [a, b] = result.agents.map((x) => runner.threads.get(x.threadId)!);
    assert.equal(a!.settings?.budgetUsd, 1);
    assert.equal(b!.settings?.budgetUsd, 5);
    assert.deepEqual(a!.settings?.permissions, { level: "design", export: false, remoteImages: false });
    assert.equal(a!.settings?.plan, false);
    assert.equal(a!.reviewLeft, undefined);
    assert.equal(a!.group?.by, "Claude Code");
    assert.equal(store.activity.at(-1)?.agent, "Claude Code");
    // Claude recibe el presupuesto como bandera; nunca herramientas de exportar ni de lanzar agentes.
    const args = runner.launched[0]!.args.join(" ");
    assert.match(args, /--max-budget-usd 1\b/);
    assert.doesNotMatch(args, /jav_export|jav_spawn_agents|jav_undo/);
  });
});

test("MCP: deadline a 20 min → stop y estado «Tiempo agotado (20 min)»", async () => {
  await setup(async ({ runner, timers, launcher }) => {
    const result = await launcher.launch(split(["A", "B"]), "mcp", { by: "Claude Code" });
    const threads = result.agents.map((a) => runner.threads.get(a.threadId)!);
    assert.equal(threads[0]!.group?.deadline, new Date(1_000_000 + 20 * 60_000).toISOString());
    assert.deepEqual(timers.list.map((t) => t.ms), [20 * 60_000, 20 * 60_000]);
    // El segundo terminó a tiempo: no se le toca.
    threads[1]!.status = "idle";
    timers.fire();
    assert.deepEqual(runner.stops, [threads[0]!.id]);
    assert.equal(threads[0]!.items.at(-1)?.text, TIMEOUT_STATUS);
    assert.equal(threads[1]!.items.some((i) => i.text === TIMEOUT_STATUS), false);
  });
});

test("el editor no tiene límite de reloj", async () => {
  await setup(async ({ timers, launcher, runner }) => {
    const result = await launcher.launch(split(["A"]), "editor");
    assert.equal(timers.list.length, 0);
    assert.equal(runner.threads.get(result.agents[0]!.threadId)!.group?.deadline, undefined);
  });
});

test("stopGroup detiene a los que trabajan y limpia sus temporizadores; dispose limpia todos", async () => {
  await setup(async ({ runner, timers, launcher }) => {
    const g1 = await launcher.launch(split(["A", "B"]), "mcp", { by: "X" });
    runner.threads.get(g1.agents[1]!.threadId)!.status = "idle";
    const stopped = launcher.stopGroup(g1.groupId);
    assert.deepEqual(stopped, [g1.agents[0]!.threadId]);
    assert.deepEqual(runner.stops, [g1.agents[0]!.threadId]);
    assert.ok(timers.list.every((t) => t.cleared));

    // Lo «detiene» de verdad para que pueda lanzarse otro grupo MCP.
    runner.threads.get(g1.agents[0]!.threadId)!.status = "idle";
    await launcher.launch(split(["C"]), "mcp", { by: "X" });
    assert.equal(timers.list.filter((t) => !t.cleared).length, 1);
    launcher.dispose();
    assert.ok(timers.list.every((t) => t.cleared));
  });
});

test("stopGroup con threadIds y origen: solo esos, y los grupos del editor no se ven desde el MCP", async () => {
  await setup(async ({ runner, launcher }) => {
    const ed = await launcher.launch(split(["A"]), "editor");
    assert.throws(() => launcher.stopGroup(ed.groupId, { origin: "mcp" }), /Ese grupo no existe/);
    await assert.rejects(launcher.status(ed.groupId, 0, "mcp"), /Ese grupo no existe/);
    const g = await launcher.launch(split(["B", "C"]), "mcp", { by: "X" });
    assert.deepEqual(launcher.stopGroup(g.groupId, { origin: "mcp", threadIds: [g.agents[1]!.threadId] }), [g.agents[1]!.threadId]);
    assert.deepEqual(runner.stops, [g.agents[1]!.threadId]);
  });
});

test("status: estados, resumen recortado y espera hasta que terminen", async () => {
  await setup(async ({ runner, timers, launcher }) => {
    const g = await launcher.launch(split(["A", "B", "C"]), "mcp", { by: "X" });
    const [a, b, c] = g.agents.map((x) => runner.threads.get(x.threadId)!);
    a!.status = "idle";
    a!.items.push({ id: 99, kind: "assistant", role: "designer", text: "x".repeat(1500), at: "" });
    b!.status = "error";
    b!.items.push({ id: 99, kind: "error", role: "designer", text: "se cayó", at: "" });

    // Con c trabajando, la espera termina cuando el runner emite que ya no trabaja.
    const pending = launcher.status(g.groupId, 30);
    const waitTimer = timers.list.at(-1)!;
    assert.equal(waitTimer.ms, 30_000);
    c!.status = "idle";
    c!.items.push({ id: 99, kind: "status", role: "designer", text: "Detenido", at: "" });
    runner.emit("thread", c);
    const status = await pending;
    assert.ok(waitTimer.cleared);
    assert.equal(status.running, 0);
    assert.deepEqual(status.agents.map((x) => x.status), ["done", "error", "stopped"]);
    assert.equal(status.agents[0]!.summary.length, 1000);
    assert.equal(status.agents[1]!.summary, "se cayó");
  });
});

test("status: espera recortada a 50 s y vence por tiempo", async () => {
  await setup(async ({ timers, launcher }) => {
    const g = await launcher.launch(split(["A"]), "mcp", { by: "X" });
    const pending = launcher.status(g.groupId, 500);
    const waitTimer = timers.list.at(-1)!;
    assert.equal(waitTimer.ms, 50_000);
    waitTimer.fn();
    assert.equal((await pending).running, 1);
  });
});

test("proveedor sin instalar: error sin contenedores", async () => {
  await setup(async ({ runner, store, rpc }) => {
    const noCodex = Object.assign(Object.create(runner) as TestRunner, { providers: () => runner.providers().map((p) => ({ ...p, available: p.id !== "codex" })) });
    const launcher = createLauncher({ runner: noCodex, rpc, store, timers: fakeTimers() });
    const activity = store.activity.length;
    await assert.rejects(launcher.launch({ mode: "compare", task: "x", agents: [{ provider: "codex" }] }, "editor"), { message: "Codex no está instalado" });
    assert.equal(store.activity.length, activity);
    launcher.dispose();
  });
});

test("MCP: solo en el documento activo y nunca firmado como «Tú»", async () => {
  await setup(async ({ runner, store, launcher }) => {
    const other = await store.create("Otro", "blank");
    await assert.rejects(launcher.launch(split(["A"]), "mcp", { by: "X", docId: other }), { message: NOT_ACTIVE });
    assert.equal(runner.threads.size, 0);
    const g = await launcher.launch(split(["A"]), "mcp", { by: "tú · Diseñador", docId: store.active });
    assert.equal(runner.threads.get(g.agents[0]!.threadId)!.group?.by, "Jav Agent");
    assert.equal(store.activity.at(-1)?.agent, "Jav Agent");
  });
});

test("MCP: el reloj se suelta cuando el agente termina (no corta lo que la persona siga después)", async () => {
  await setup(async ({ runner, timers, launcher }) => {
    const g = await launcher.launch(split(["A"]), "mcp", { by: "X" });
    const thread = runner.threads.get(g.agents[0]!.threadId)!;
    thread.status = "idle";
    runner.emit("thread", thread);
    assert.equal(timers.list[0]!.cleared, true);
    thread.status = "running";
    timers.fire();
    assert.deepEqual(runner.stops, []);
  });
});

// ── Variantes (spec 019) ──────────────────────────────────────────────

const hero = {
  op: "insert",
  parent: null,
  node: {
    type: "frame",
    id: "h1",
    name: "Hero",
    x: 0,
    y: 40,
    width: 800,
    height: 400,
    children: [
      { type: "text", id: "h1-title", text: "Título" },
      { type: "text", id: "h1-sub", text: "Subtítulo" },
    ],
  },
};

const variantsSpec = (extra: Record<string, unknown> = {}, n = 3) => ({
  mode: "variants",
  task: "",
  agents: Array.from({ length: n }, () => ({ provider: "claude" })),
  variant: { sourceId: "h1", axis: "layout", judge: true },
  ...extra,
});

/** Termina el turno de un hilo (como el runner al cerrar el proceso): `idle` y emite. */
function finish(runner: TestRunner, threadId: string, said = "Listo", stopped = false) {
  const t = runner.threads.get(threadId)!;
  t.items.push({ id: t.items.length + 100, kind: "assistant", role: t.judge ? "critic" : "designer", text: said, at: "" });
  if (stopped) t.items.push({ id: t.items.length + 100, kind: "status", role: "designer", text: "Detenido", at: "" });
  t.status = "idle";
  runner.emit("thread", t);
}

const judgeThreads = (runner: TestRunner) => [...runner.threads.values()].filter((t) => t.judge);
/** Deja correr la cola del lanzador (el juez automático va encolado). */
const settle = () => new Promise((r) => setTimeout(r, 20));

test("variantes: 3 copias del origen en un lote (un ⌘Z las quita), zonas por bindings, grupo con variant y direction", async () => {
  await setup(async ({ runner, store, rpc, launcher, events }) => {
    await rpc.batch({ ops: [hero] });
    const before = store.activity.length;
    const result = await launcher.launch(variantsSpec(), "editor");
    assert.equal(result.sourceId, "h1");
    assert.equal(store.activity.length, before + 1);
    assert.equal(store.activity.at(-1)?.agent, "Tú");
    assert.match(store.activity.at(-1)?.summary ?? "", /Preparar 3 variantes de «Hero»/);

    const doc = await store.get();
    const page = doc.pages.find((p) => p.id === store.activePage())!;
    assert.equal(page.children.length, 4);
    const directions = ["Columna centrada", "Dos columnas", "Tarjetas en rejilla"];
    for (const [i, a] of result.agents.entries()) {
      const copy = locate(doc, a.zoneId)!;
      assert.equal(copy.parent, null);
      assert.equal(copy.node.name, `${a.name} · ${directions[i]}`);
      assert.equal(copy.node.children?.length, 2);
      assert.equal(copy.node.y, 40);
      assert.notEqual(a.zoneId, "h1");
      const g = runner.threads.get(a.threadId)!.group!;
      assert.equal(g.mode, "variants");
      assert.equal(g.direction, directions[i]);
      assert.deepEqual(g.variant, { sourceId: "h1", sourceName: "Hero", pageId: page.id, axis: "layout", judge: true });
      assert.equal(a.direction, directions[i]);
      assert.equal(runner.zoneOf(`${a.name} · Diseñador`, store.active)?.zoneId, a.zoneId);
    }
    assert.deepEqual(page.children.map((n) => n.x), [0, 920, 1840, 2760]);
    // Encargo vacío → `variantTask` como primer mensaje y en el turno, con el bloque de variantes.
    const first = runner.threads.get(result.agents[0]!.threadId)!;
    assert.equal(first.items[0]!.text, "Propón una variante de «Hero» siguiendo tu dirección.");
    assert.match(runner.launched[0]!.stdin, /\[Variantes · 3 agentes · cambia el layout de «Hero»\]/);
    assert.match(runner.launched[0]!.stdin, /Propón una variante de «Hero»/);
    assert.equal(events.length, 1);

    // Un ⌘Z (de la persona) quita las tres copias.
    await rpc.undo({ agent: "Tú" });
    assert.equal((await store.get()).pages.find((p) => p.id === store.activePage())!.children.length, 1);
  });
});

test("variantes de estilo: estilos por defecto sin repetir y etiqueta del estilo; con dirección, su texto", async () => {
  await setup(async ({ runner, rpc, launcher }) => {
    await rpc.batch({ ops: [hero] });
    const result = await launcher.launch(
      variantsSpec({ variant: { sourceId: "h1", axis: "style", judge: false }, agents: [{ provider: "claude" }, { provider: "claude", style: "editorial" }, { provider: "claude", direction: "Más cálida" }] }),
      "mcp",
      { by: "Claude Code" },
    );
    const [a, b, c] = result.agents.map((x) => runner.threads.get(x.threadId)!.group!);
    assert.ok(a!.style && a!.style !== "editorial");
    assert.equal(b!.style, "editorial");
    assert.equal(c!.style, undefined);
    assert.equal(c!.direction, "Más cálida");
    assert.equal(result.agents[1]!.style, "editorial");
    assert.match(runner.launched[1]!.stdin, /jav_get_style\("editorial"\)/);
  });
});

test("variantes: origen inexistente, instancia o en otro documento → error y ningún hilo ni frame", async () => {
  await setup(async ({ runner, store, rpc, launcher }) => {
    await rpc.batch({
      ops: [
        { op: "insert", parent: null, node: { type: "frame", id: "comp", name: "Botón", reusable: true, width: 100, height: 40 } },
        { op: "insert", parent: null, node: { type: "instance", id: "inst", ref: "comp", x: 400 } },
      ],
    });
    const activity = store.activity.length;
    await assert.rejects(launcher.launch(variantsSpec({ variant: { sourceId: "nope", axis: "layout", judge: true } }), "editor"), /La selección ya no existe/);
    await assert.rejects(launcher.launch(variantsSpec({ variant: { sourceId: "inst", axis: "layout", judge: true } }), "editor"), /salen de un frame/);
    await assert.rejects(launcher.launch(variantsSpec({ variant: { sourceId: "comp", axis: "layout", judge: true } }), "editor"), /componente principal/);
    // Otro documento: el origen no está en el activo; y lanzar en otro documento sigue siendo NOT_ACTIVE.
    const other = await store.create("Otro", "blank");
    await assert.rejects(launcher.launch(variantsSpec(), "editor", { docId: other }), { message: NOT_ACTIVE });
    await assert.rejects(launcher.launch(variantsSpec(), "editor"), /La selección ya no existe/);
    assert.equal(runner.threads.size, 0);
    assert.equal(store.activity.length, activity);
  });
});

test("juez automático: con 3 terminadas se lanza una vez, rol Crítico de solo lectura, cuenta en el tope", async () => {
  await setup(async ({ runner, rpc, launcher }) => {
    await rpc.batch({ ops: [hero] });
    const g = await launcher.launch(variantsSpec({ task: "Más clara en móvil" }), "editor");
    finish(runner, g.agents[0]!.threadId);
    finish(runner, g.agents[1]!.threadId);
    await settle();
    assert.equal(judgeThreads(runner).length, 0);
    // El estado espera también al juez automático que va a arrancar.
    finish(runner, g.agents[2]!.threadId);
    await settle();
    const judges = judgeThreads(runner);
    assert.equal(judges.length, 1);
    const judge = judges[0]!;
    assert.deepEqual(judge.judge, { groupId: g.groupId, origin: "editor" });
    assert.equal(judge.group, undefined);
    assert.equal(judge.status, "running");
    assert.equal(runner.runningGrouped(), 1);
    const turn = runner.launched.at(-1)!;
    assert.equal(turn.role, "critic");
    assert.match(turn.stdin, /\[Variantes · puntúa y recomienda · 3 variantes de «Hero» \(h1\)\]/);
    assert.match(turn.stdin, /Encargo de la persona: «Más clara en móvil»/);
    assert.doesNotMatch(turn.args.join(" "), /jav_batch_design|jav_set_variables|jav_spawn_agents|jav_pick_variant/);
    assert.equal(runner.readOnlyOf(`${judge.agentName} · Crítico`), true);

    // Al terminar el juez no se lanza otro (una vez).
    finish(runner, judge.id, "PUNTUACIÓN x: 1/10 — y");
    runner.emit("thread", runner.threads.get(g.agents[0]!.threadId)!);
    await settle();
    assert.equal(judgeThreads(runner).length, 1);
  });
});

test("juez automático: también salta si todas terminan antes de que se arme (durante el propio lanzamiento)", async () => {
  await setup(async ({ runner, rpc, launcher }) => {
    await rpc.batch({ ops: [hero] });
    // Cada turno acaba al instante: cuando el lanzador arma el juez ya no queda ningún evento por llegar.
    runner.keepRunning = false;
    const g = await launcher.launch(variantsSpec(), "editor");
    assert.ok(g.agents.every((a) => runner.threads.get(a.threadId)!.status !== "running"));
    await settle();
    const judges = judgeThreads(runner);
    assert.equal(judges.length, 1);
    assert.equal(judges[0]!.judge?.groupId, g.groupId);
    // Y solo una vez: otro evento del grupo no lanza otro.
    runner.emit("thread", runner.threads.get(g.agents[0]!.threadId)!);
    await settle();
    assert.equal(judgeThreads(runner).length, 1);
  });
});

test("pick: si alguien vuelve a trabajar mientras se lee el documento, no se aplica el lote", async () => {
  await setup(async (ctx) => {
    const { runner, store, launcher } = ctx;
    const g = await doneVariants(ctx);
    const realGet = store.get.bind(store);
    const before = store.activity.length;
    // Una variante recibe un mensaje nuevo justo durante el `await store.get`.
    let flip: (() => void) | null = () => {
      runner.threads.get(g.agents[2]!.threadId)!.status = "running";
    };
    store.get = async (...args: Parameters<DocStore["get"]>) => {
      const doc = await realGet(...args);
      flip?.();
      flip = null;
      return doc;
    };
    await assert.rejects(launcher.pick(g.groupId, g.agents[0]!.zoneId, "archive", "editor"), /Espera a que terminen o detenlos/);
    assert.equal(store.activity.length, before);
    assert.equal(runner.threads.get(g.agents[0]!.threadId)!.group!.variant!.picked, undefined);

    // Lo mismo con el Crítico, que arranca a mano en ese hueco.
    runner.threads.get(g.agents[2]!.threadId)!.status = "idle";
    const { threadId } = await launcher.judge(g.groupId, "editor");
    finish(runner, threadId, "PUNTUACIÓN a: 5/10 — b");
    flip = () => {
      runner.threads.get(threadId)!.status = "running";
    };
    await assert.rejects(launcher.pick(g.groupId, g.agents[0]!.zoneId, "archive", "editor"), /El Crítico está puntuando; espera o detenlo/);
    assert.equal(store.activity.length, before);
  });
});

test("juez automático: no con 1 terminada y 2 detenidas, ni con judge: false, ni con el tope lleno", async () => {
  await setup(async ({ runner, rpc, launcher }) => {
    await rpc.batch({ ops: [hero] });
    const a = await launcher.launch(variantsSpec(), "editor");
    finish(runner, a.agents[0]!.threadId);
    finish(runner, a.agents[1]!.threadId, "", true);
    finish(runner, a.agents[2]!.threadId, "", true);
    await settle();
    assert.equal(judgeThreads(runner).length, 0);
    await assert.rejects(launcher.judge(a.groupId, "editor"), /al menos 2 variantes terminadas/);

    const b = await launcher.launch(variantsSpec({ variant: { sourceId: "h1", axis: "layout", judge: false } }, 2), "editor");
    for (const x of b.agents) finish(runner, x.threadId);
    await settle();
    assert.equal(judgeThreads(runner).length, 0);

    // Tope lleno al terminar: cada variante termina (sin emitir) mientras otro lanzamiento ocupa su sitio.
    const c = await launcher.launch(variantsSpec({}, 2), "editor");
    await launcher.launch(split(["A", "B", "C", "D"]), "editor");
    const [t0, t1] = c.agents.map((x) => runner.threads.get(x.threadId)!);
    for (const t of [t0!, t1!]) {
      t.items.push({ id: 900, kind: "assistant", role: "designer", text: "ok", at: "" });
      t.status = "idle";
      await launcher.launch(split(["E"]), "editor");
    }
    assert.equal(runner.runningGrouped(), 6);
    runner.emit("thread", t1!);
    await settle();
    assert.equal(judgeThreads(runner).length, 0);
    // A mano tampoco cabe, con el texto del tope.
    await assert.rejects(launcher.judge(c.groupId, "editor"), /Ya hay 6 agentes trabajando en paralelo/);
  });
});

/** Lanza 3 variantes de «Hero» y las termina todas (sin juez automático salvo `judge`). */
async function doneVariants(ctx: { runner: TestRunner; rpc: ReturnType<typeof createRpc>; launcher: ReturnType<typeof createLauncher> }, origin: "editor" | "mcp" = "editor", judge = false) {
  await ctx.rpc.batch({ ops: [hero] });
  const g = await ctx.launcher.launch(variantsSpec({ variant: { sourceId: "h1", axis: "layout", judge } }), origin, origin === "mcp" ? { by: "Claude Code" } : {});
  for (const a of g.agents) finish(ctx.runner, a.threadId, `Hecho por ${a.name}`);
  await settle();
  return g;
}

test("judge a mano: con alguien trabajando → error; luego un hilo juez; otra vez mientras puntúa → error; después reutiliza el hilo", async () => {
  await setup(async ({ runner, rpc, launcher }) => {
    await rpc.batch({ ops: [hero] });
    const g = await launcher.launch(variantsSpec({ variant: { sourceId: "h1", axis: "layout", judge: false } }), "editor");
    await assert.rejects(launcher.judge(g.groupId, "editor"), /Espera a que terminen o detenlos/);
    for (const a of g.agents) finish(runner, a.threadId);
    const { threadId } = await launcher.judge(g.groupId, "editor");
    const judge = runner.threads.get(threadId)!;
    assert.equal(judge.judge?.groupId, g.groupId);
    await assert.rejects(launcher.judge(g.groupId, "editor"), /El Crítico ya está puntuando/);
    // Mientras puntúa no se puede elegir.
    await assert.rejects(launcher.pick(g.groupId, g.agents[0]!.zoneId, "archive", "editor"), /El Crítico está puntuando; espera o detenlo/);
    finish(runner, threadId, "PUNTUACIÓN a: 5/10 — b");
    const again = await launcher.judge(g.groupId, "editor");
    assert.equal(again.threadId, threadId);
    assert.equal(judgeThreads(runner).length, 1);
    // Grupo de otro origen, no de variantes o inexistente.
    await assert.rejects(launcher.judge(g.groupId, "mcp"), /Ese grupo no existe/);
    const s = await launcher.launch(split(["A"]), "editor");
    await assert.rejects(launcher.judge(s.groupId, "editor"), /no es de variantes/);
  });
});

test("status().variants: juez con notas y recomendada; trabajando, sin notas; running cuenta al juez", async () => {
  await setup(async (ctx) => {
    const { runner, launcher } = ctx;
    const g = await doneVariants(ctx);
    assert.deepEqual((await launcher.status(g.groupId)).variants, { sourceId: "h1" });
    const { threadId } = await launcher.judge(g.groupId, "editor");
    const working = await launcher.status(g.groupId);
    assert.equal(working.running, 1);
    assert.deepEqual(working.variants?.judge, { threadId, status: "running", recommended: null, scores: [] });
    const [a, b, c] = g.agents.map((x) => x.name);
    finish(runner, threadId, [`PUNTUACIÓN ${a}: 8/10 — clara`, `PUNTUACIÓN ${b}: 6,5/10 — densa`, `PUNTUACIÓN ${c}: 7/10 — bien`, `RECOMENDADA: ${a}`].join("\n"));
    const status = await launcher.status(g.groupId);
    assert.equal(status.running, 0);
    assert.equal(status.variants?.judge?.status, "done");
    assert.equal(status.variants?.judge?.recommended, a);
    assert.deepEqual(status.variants?.judge?.scores.map((s) => s.score), [8, 6.5, 7]);
  });
});

test("pick archive: la elegida en el sitio del original, el resto en «Variantes», un commit, markPicked y un ⌘Z real lo deshace", async () => {
  await setup(async (ctx) => {
    const { runner, store, rpc, launcher } = ctx;
    const g = await doneVariants(ctx);
    const chosen = g.agents[1]!;
    const page = store.activePage();
    const before = store.activity.length;
    const out = await launcher.pick(g.groupId, chosen.zoneId, "archive", "editor");
    assert.deepEqual(out, { threadId: chosen.threadId, zoneId: chosen.zoneId, action: "archive", archived: 3, deleted: 0 });
    assert.equal(store.activity.length, before + 1);
    assert.equal(store.activity.at(-1)?.agent, "Tú");
    assert.match(store.activity.at(-1)?.summary ?? "", new RegExp(`Usar la variante «${chosen.zoneName}»`));

    const doc = await store.get();
    const main = doc.pages.find((p) => p.id === page)!;
    assert.deepEqual(main.children.map((n) => n.id), [chosen.zoneId]);
    assert.equal(main.children[0]!.name, "Hero");
    assert.equal(main.children[0]!.y, 40);
    const archive = doc.pages.find((p) => p.name === "Variantes")!;
    assert.deepEqual(archive.children.map((n) => n.id), ["h1", g.agents[0]!.zoneId, g.agents[2]!.zoneId]);
    assert.equal(archive.children[0]!.name, "Hero · original");
    for (const a of g.agents) assert.deepEqual(runner.threads.get(a.threadId)!.group!.variant!.picked?.zoneId, chosen.zoneId);
    assert.equal(runner.threads.get(chosen.threadId)!.group!.variant!.picked?.action, "archive");
    // La conversación de la elegida sigue con su zona.
    assert.equal(runner.zoneOf(`${chosen.name} · Diseñador`, store.active)?.zoneId, chosen.zoneId);

    // Un solo ⌘Z vuelve al documento de antes del pick (página «Variantes» incluida).
    await rpc.undo({ agent: "Tú" });
    const undone = await store.get();
    assert.equal(undone.pages.some((p) => p.name === "Variantes"), false);
    assert.deepEqual(undone.pages.find((p) => p.id === page)!.children.map((n) => n.id), ["h1", ...g.agents.map((a) => a.zoneId)]);
    // `picked` se queda (es solo la etiqueta) y se puede volver a elegir otra.
    assert.equal(runner.threads.get(chosen.threadId)!.group!.variant!.picked?.zoneId, chosen.zoneId);
    const other = await launcher.pick(g.groupId, g.agents[0]!.zoneId, "delete", "editor");
    assert.equal(other.deleted, 3);
    assert.equal(runner.threads.get(chosen.threadId)!.group!.variant!.picked?.zoneId, g.agents[0]!.zoneId);
  });
});

test("pick delete: borra el original y las demás en un lote", async () => {
  await setup(async (ctx) => {
    const { store, launcher } = ctx;
    const g = await doneVariants(ctx);
    const out = await launcher.pick(g.groupId, g.agents[2]!.zoneId, "delete", "editor");
    assert.equal(out.deleted, 3);
    assert.equal(out.archived, 0);
    const doc = await store.get();
    assert.deepEqual(doc.pages.find((p) => p.id === store.activePage())!.children.map((n) => [n.id, n.name]), [[g.agents[2]!.zoneId, "Hero"]]);
    assert.equal(doc.pages.length, 1);
  });
});

test("pick: alguien trabajando, zoneId ajeno, acción rara, grupo de otro origen o documento cerrado → error sin tocar nada", async () => {
  await setup(async ({ runner, store, rpc, launcher }) => {
    await rpc.batch({ ops: [hero] });
    const g = await launcher.launch(variantsSpec({ variant: { sourceId: "h1", axis: "layout", judge: false } }), "editor");
    const activity = store.activity.length;
    await assert.rejects(launcher.pick(g.groupId, g.agents[0]!.zoneId, "archive", "editor"), /Espera a que terminen o detenlos/);
    for (const a of g.agents) finish(runner, a.threadId);
    await assert.rejects(launcher.pick(g.groupId, "h1", "archive", "editor"), /Esa variante no es de este grupo/);
    await assert.rejects(launcher.pick(g.groupId, "otro", "archive", "editor"), /Esa variante no es de este grupo/);
    await assert.rejects(launcher.pick(g.groupId, g.agents[0]!.zoneId, "move" as never, "editor"), /Acción desconocida/);
    await assert.rejects(launcher.pick(g.groupId, g.agents[0]!.zoneId, "archive", "mcp"), /Ese grupo no existe/);
    await assert.rejects(launcher.pick("gnope", g.agents[0]!.zoneId, "archive", "editor"), /Ese grupo no existe/);
    // La copia elegida se borró → el texto de V7.
    await rpc.batch({ ops: [{ op: "delete", id: g.agents[0]!.zoneId }] });
    await assert.rejects(launcher.pick(g.groupId, g.agents[0]!.zoneId, "archive", "editor"), /El frame de esa variante ya no existe/);
    // Con otro documento abierto.
    await store.activate(await store.create("Otro", "blank"));
    await assert.rejects(launcher.pick(g.groupId, g.agents[1]!.zoneId, "archive", "editor"), /Abre en Jav Design el documento de las variantes/);
    assert.equal(store.activity.length, activity + 1);
    for (const a of g.agents) assert.equal(runner.threads.get(a.threadId)!.group!.variant!.picked, undefined);
  });
});

test("juez MCP: presupuesto 1, reloj de 20 min, cuenta como grupo MCP vivo; stopGroup lo detiene; dispose suelta su reloj", async () => {
  await setup(async (ctx) => {
    const { runner, store, launcher, timers } = ctx;
    await ctx.rpc.batch({ ops: [hero] });
    const g = await launcher.launch(
      variantsSpec({ agents: Array.from({ length: 3 }, () => ({ provider: "claude", settings: { budgetUsd: 4 } })) }),
      "mcp",
      { by: "Claude Code" },
    );
    for (const a of g.agents) finish(runner, a.threadId);
    await settle();
    const judge = judgeThreads(runner)[0]!;
    assert.equal(judge.settings?.budgetUsd, 1);
    assert.equal(judge.settings?.permissions.level, "read");
    assert.equal(judge.judge?.origin, "mcp");
    assert.equal(judge.judge?.by, "Claude Code");
    assert.equal(judge.judge?.deadline, new Date(1_000_000 + 20 * 60_000).toISOString());
    const clock = timers.list.filter((t) => !t.cleared && t.ms === 20 * 60_000);
    assert.equal(clock.length, 1);

    // Con el juez MCP trabajando, otro lanzamiento MCP choca con «un grupo MCP vivo».
    await assert.rejects(launcher.launch(split(["X"]), "mcp", { by: "Claude Code" }), new RegExp(`\\(${g.groupId}\\)`));
    // El reloj vence → se detiene con «Tiempo agotado».
    clock[0]!.fn();
    assert.ok(runner.stops.includes(judge.id));
    assert.equal(judge.items.at(-1)?.text, TIMEOUT_STATUS);

    // stopGroup detiene también al juez.
    judge.status = "running";
    assert.deepEqual(launcher.stopGroup(g.groupId, { origin: "mcp" }), [judge.id]);
    // El juez no es miembro del grupo: no se puede elegir su id.
    judge.status = "idle";
    await assert.rejects(launcher.pick(g.groupId, judge.id, "archive", "mcp", { by: "Claude Code" }), /no es de este grupo/);
    const picked = await launcher.pick(g.groupId, g.agents[0]!.zoneId, "archive", "mcp", { by: "Tú" });
    assert.equal(picked.archived, 3);
    // Una firma «Tú» desde el MCP nunca firma el lote.
    assert.equal(store.activity.at(-1)?.agent, "Jav Agent");
  });
});

test("dispose: suelta el juez automático pendiente y su oyente", async () => {
  await setup(async ({ runner, rpc, launcher, timers }) => {
    await rpc.batch({ ops: [hero] });
    const g = await launcher.launch(variantsSpec(), "mcp", { by: "Claude Code" });
    const listeners = runner.listenerCount("thread");
    launcher.dispose();
    // Lanzador, variantes y orquestador (spec 065).
    assert.equal(runner.listenerCount("thread"), listeners - 3);
    assert.ok(timers.list.every((t) => t.cleared));
    for (const a of g.agents) finish(runner, a.threadId);
    await settle();
    assert.equal(judgeThreads(runner).length, 0);
  });
});

test("RPC de agentes con el lanzador real: pickVariant de un grupo del editor no existe y el juez no puede elegir", async () => {
  await setup(async (ctx) => {
    const { runner, launcher } = ctx;
    const g = await doneVariants(ctx, "editor");
    const { threadId } = await launcher.judge(g.groupId, "editor");
    const rpc = createAgentsRpc({ launcher, runner, bridge, enabled: true });
    await assert.rejects(rpc.pickVariant!({ groupId: g.groupId, zoneId: g.agents[0]!.zoneId, agent: "Claude Code" }), /Ese grupo no existe/);
    const judgeName = runner.threads.get(threadId)!.agentName!;
    await assert.rejects(rpc.pickVariant!({ groupId: g.groupId, zoneId: g.agents[0]!.zoneId, agent: `${judgeName} · Crítico` }), { message: RECURSION_MESSAGE });
    await assert.rejects(rpc.agentsStatus!({ groupId: g.groupId, agent: `${judgeName} · Crítico` }), { message: RECURSION_MESSAGE });
    assert.equal(runner.threads.get(g.agents[0]!.threadId)!.group!.variant!.picked, undefined);
  });
});

test("status con espera: espera también al juez automático (en cola y trabajando)", async () => {
  await setup(async ({ runner, rpc, launcher }) => {
    await rpc.batch({ ops: [hero] });
    const g = await launcher.launch(variantsSpec(), "editor");
    for (const a of g.agents.slice(0, 2)) finish(runner, a.threadId);
    let resolved = false;
    const pending = launcher.status(g.groupId, 30).then((s) => {
      resolved = true;
      return s;
    });
    finish(runner, g.agents[2]!.threadId);
    await settle();
    assert.equal(resolved, false);
    const judge = judgeThreads(runner)[0]!;
    finish(runner, judge.id, "RECOMENDADA: nadie");
    const status = await pending;
    assert.equal(status.running, 0);
    assert.equal(status.variants?.judge?.status, "done");
  });
});
