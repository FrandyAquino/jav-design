import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentRole, ChatThread } from "../../../src/core/agents/chat.ts";
import { locate } from "../../../src/core/model/tree.ts";
import { createLauncher, NOT_ACTIVE, TIMEOUT_STATUS, type LauncherTimers } from "../../../src/server/agents/launcher.ts";
import { AgentRunner } from "../../../src/server/agents/runner.ts";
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
