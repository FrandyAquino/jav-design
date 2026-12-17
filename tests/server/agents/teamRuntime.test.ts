import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { createRpc } from "../../../src/server/api/rpc.ts";
import { createDocLocks } from "../../../src/server/api/docLocks.ts";
import { TeamRuntime } from "../../../src/server/agents/teamRuntime.ts";
import { TeamStorage } from "../../../src/server/agents/teamStorage.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { AgentRunner } from "../../../src/server/agents/runner.ts";
import type {
  ChatThread,
  ProviderInfo,
} from "../../../src/core/agents/chat.ts";
const task = (id: string, root: string, dependencies: string[] = []) => ({
  id,
  title: id,
  brief: "Cambiar texto",
  criteria: ["Texto integrado"],
  dependencies,
  scope: { roots: [root], variables: [], components: [], themes: false },
});
class FixtureRunner extends EventEmitter {
  threads: ChatThread[] = [];
  overlaps = 0;
  calls = 0;
  reservedNames = 0;
  reply: (prompt: string, t: ChatThread) => Promise<unknown> = async (
    prompt,
  ) => {
    if (prompt.includes("Actúas como coordinador."))
      return {
        tasks: [task("a", "a"), task("b", "b")],
        decisions: ["Espaciado común 16"],
      };
    if (prompt.includes("Actúas como revisor/"))
      return {
        approved: true,
        summary: "Integración verificada en fixture",
        checks: ["a", "b"].map((taskId) => ({
          taskId,
          criterion: "Texto integrado",
          passed: true,
          evidence: "Texto guardado",
        })),
        corrections: [],
      };
    await new Promise((resolve) => setTimeout(resolve, 20));
    const id = JSON.parse(prompt.split("TAREA:\n")[1].split("\nDATOS:")[0])
      .id as string;
    return {
      status: "result",
      summary: id,
      evidence: ["Texto integrado"],
      ops: [{ op: "update", id, props: { name: "Hecho " + id } }],
    };
  };
  providers(): ProviderInfo[] {
    return [
      {
        id: "codex",
        name: "Codex",
        models: [],
        available: true,
      } as unknown as ProviderInfo,
    ];
  }
  reserveNames(n: number) {
    return Array.from({ length: n }, () => `Persona${++this.reservedNames}`);
  }
  releaseNames() {}
  holdTeamNames() {}
  list() {
    return this.threads;
  }
  isBusy(id: string) {
    return this.threads.some((t) => t.id === id && t.status === "running");
  }
  stop(id: string) {
    const t = this.threads.find((t) => t.id === id);
    if (t) {
      t.status = "idle";
      this.emit("settled", id);
    }
  }
  async sendTeam(input: Parameters<AgentRunner["sendTeam"]>[0]) {
    const t: ChatThread = {
      id: "t" + ++this.calls,
      provider: "codex",
      model: "",
      title: "fixture",
      agentName: input.name,
      team: {
        id: input.teamId,
        participantId: input.participantId,
        target: input.target,
      },
      status: "running",
      items: [],
      sessions: {},
      createdAt: "",
      updatedAt: "",
    };
    if (input.prompt.includes("Actúas como revisor/"))
      t.items.push(
        ...["jav_get_nodes", "jav_screenshot"].map((tool, id) => ({
          id,
          at: "",
          kind: "tool" as const,
          tool,
          status: "done" as const,
          text: "fixture",
          role: "designer" as const,
        })),
      );
    this.threads.push(t);
    this.overlaps = Math.max(
      this.overlaps,
      this.threads.filter((t) => t.status === "running").length,
    );
    this.emit("thread", t);
    void this.reply(input.prompt, t).then(
      (result) => {
        if (t.status !== "running") return;
        t.items.push({
          id: 1,
          at: "",
          kind: "assistant",
          text: JSON.stringify(result),
          role: "designer",
        });
        t.status = "idle";
        this.emit("thread", t);
        this.emit("settled", t.id);
      },
      (e) => {
        t.status = "error";
        t.items.push({
          id: 1,
          at: "",
          kind: "error",
          text: String(e),
          role: "designer",
        });
        this.emit("settled", t.id);
      },
    );
    return t;
  }
}
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "jav-team-"));
  const store = new DocStore(dir);
  await store.init();
  const docId = await store.create("Equipo");
  const before = await store.get(docId);
  await store.commit(
    docId,
    applyOps(before, [
      {
        op: "insert",
        node: {
          id: "f",
          type: "frame",
          width: 800,
          height: 600,
          children: [
            { id: "a", type: "frame", children: [] },
            { id: "b", type: "frame", children: [] },
          ],
        },
      },
    ]).doc,
    { agent: "Tú", summary: "base", nodeIds: [] },
  );
  const pageId = locate(await store.get(docId), "f")!.page.id;
  const runner = new FixtureRunner(),
    exclusive = createDocLocks();
  const rpc = createRpc(
    store,
    { connected: () => true, request: async () => null },
    new AttachmentStore(dir),
    {
      exclusive,
      readOnlyOf: (a) =>
        runner.threads.some(
          (t) =>
            a.split(" · ")[0] === t.agentName ||
            a.split(" · ")[0] === t.team?.participantId,
        ),
    },
  );
  const storage = new TeamStorage(join(dir, ".teams"));
  const runtime = new TeamRuntime({
    store,
    runner,
    exclusive,
    batch: rpc.batch,
    storage,
  });
  await runtime.init();
  return {
    dir,
    store,
    runner,
    runtime,
    storage,
    exclusive,
    rpc,
    target: { docId, pageId, frameId: "f" },
    async cleanup() {
      await runtime.dispose();
      await store.flush();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
test("el JSON final del equipo no se mezcla con comentarios de progreso del proveedor", async () => {
  const f = await fixture();
  const reply = f.runner.reply;
  f.runner.reply = async (prompt, thread) => {
    thread.items.push({ id: 0, at: "", kind: "assistant", role: "designer", text: "Verificaré el documento antes de responder." });
    return reply(prompt, thread);
  };
  try {
    const state = await f.runtime.launch({ objective: "Actualizar ambas secciones", target: f.target });
    const result = await f.runtime.settled(state.id);
    assert.equal(result.phase, "completed", result.error ?? "");
    assert.equal(result.tasks.filter(task => task.state === "completed").length, 2);
  } finally {
    await f.cleanup();
  }
});
test("equipo solapa trabajadores, integra el mismo frame y revierte sin perder edición humana", async () => {
  const f = await fixture();
  const reply = f.runner.reply;
  let arrivals = 0;
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.runner.reply = async (prompt, t) => {
    if (prompt.includes("Ejecuta la tarea")) {
      if (++arrivals === 2) release();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          barrier,
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(new Error("Los trabajadores no se solaparon")),
              5000,
            );
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    }
    return reply(prompt, t);
  };

  try {
    const launched = await f.runtime.launch({
      objective: "Mejora ambas secciones",
      target: f.target,
    });
    const state = await f.runtime.settled(launched.id);
    assert.equal(state.phase, "completed", state.error ?? "");
    assert.ok(f.runner.overlaps >= 2);
    assert.equal(
      locate(await f.store.get(f.target.docId), "a")!.node.name,
      "Hecho a",
    );
    assert.equal(
      locate(await f.store.get(f.target.docId), "b")!.node.name,
      "Hecho b",
    );
    assert.equal(
      (await f.store.get(f.target.docId)).pages
        .flatMap((p) => p.children)
        .filter((n) => n.id === "f").length,
      1,
    );
    await f.rpc.batch({
      docId: f.target.docId,
      agent: "Tú",
      ops: [{ op: "update", id: "a", props: { name: "Humano" } }],
    });
    const result = await f.runtime.revert(state.id, state.generation);
    assert.ok(result.conflicts.some((c) => c.id === "a"));
    assert.equal(
      locate(await f.store.get(f.target.docId), "a")!.node.name,
      "Humano",
    );
    assert.equal(
      locate(await f.store.get(f.target.docId), "b")!.node.name,
      undefined,
    );
  } finally {
    await f.cleanup();
  }
});

test("dependencias esperan resultados integrados y canal firma identidad interna", async () => {
  const f = await fixture();
  let firstDone = false,
    messages = 0;
  const original = f.runner.reply;
  f.runner.reply = async (prompt, t) => {
    if (prompt.includes("Actúas como coordinador."))
      return {
        tasks: [task("a", "a"), task("b", "b", ["a"])],
        decisions: ["Usar espaciado 16"],
      };
    if (prompt.includes("Actúas como revisor/")) return original(prompt, t);
    const id = JSON.parse(prompt.split("TAREA:\n")[1].split("\nDATOS:")[0])
      .id as string;
    if (id === "b") {
      assert.equal(firstDone, true);
      assert.equal(
        locate(await f.store.get(f.target.docId), "a")!.node.name,
        "Hecho a",
      );
    }
    const received = await f.runtime.message(
      t.team!.participantId + " · Diseñador",
      { kind: "progress", taskId: id, text: "Leí sección " + id },
    );
    assert.ok(received.decisions.includes("Usar espaciado 16"));
    messages++;
    await assert.rejects(
      f.runtime.message(t.agentName!, {
        kind: "progress",
        text: "Suplantación",
      }),
      /identidad/,
    );
    const result = await original(prompt, t);
    if (id === "a") firstDone = true;
    return result;
  };
  try {
    const s = await f.runtime.launch({
      objective: "Dependencias",
      target: f.target,
    });
    const end = await f.runtime.settled(s.id);
    assert.equal(
      end.phase,
      "completed",
      JSON.stringify({ error: end.error, tasks: end.tasks }),
    );
    assert.equal(f.runner.overlaps, 1);
    assert.equal(messages, 2);
  } finally {
    await f.cleanup();
  }
});

test("una solicitud recibe una decisión del coordinador antes de terminar el trabajador", async () => {
  const f = await fixture();
  const original = f.runner.reply;
  let answers = 0;
  f.runner.reply = async (prompt, thread) => {
    if (prompt.includes("Atiende la solicitud")) {
      answers++;
      return { reply: "Conserva las dimensiones existentes.", decisions: ["Conservar dimensiones"] };
    }
    if (prompt.includes("Ejecuta la tarea")) {
      const received = await f.runtime.message(thread.team!.participantId + " · Diseñador", {
        kind: "request", text: "¿Debo conservar las dimensiones?",
      });
      assert.ok(received.decisions.includes("Conservar dimensiones"));
      assert.ok(received.messages.some(message => message.to === thread.team!.participantId && message.text.includes("dimensiones")));
    }
    return original(prompt, thread);
  };
  try {
    const state = await f.runtime.launch({ objective: "Coordinar las secciones", target: f.target });
    const result = await f.runtime.settled(state.id);
    assert.equal(result.phase, "completed", result.error ?? "");
    assert.equal(answers, 2);
    assert.equal(f.runner.threads.filter(t => t.status === "running").length, 0);
  } finally {
    await f.cleanup();
  }
});

test("un encargo pequeño reserva solo coordinador y un trabajador aunque el máximo sea cinco", async () => {
  const f = await fixture();
  const original = f.runner.reply;
  f.runner.reply = (prompt, thread) => prompt.includes("Actúas como coordinador.")
    ? Promise.resolve({ tasks: [task("a", "a")], decisions: [] }) : original(prompt, thread);
  try {
    const launched = await f.runtime.launch({ objective: "Un solo cambio", target: f.target, options: { maxWorkers: 5 } });
    assert.equal(launched.participants.length, 1);
    const completed = await f.runtime.settled(launched.id);
    assert.equal(completed.phase, "completed");
    assert.equal(completed.participants.length, 2);
    assert.equal(f.runner.reservedNames, 2);
  } finally { await f.cleanup(); }
});

test("una corrección rechazada por límites no cambia el equipo terminado", async () => {
  const f = await fixture();
  try {
    const state = await f.runtime.launch({ objective: "Objetivo original", target: f.target, options: { maxRounds: 1 } });
    const completed = await f.runtime.settled(state.id);
    assert.equal(completed.phase, "completed");
    await assert.rejects(f.runtime.correct(state.id, "Otro objetivo", completed.generation), /agotó/);
    assert.deepEqual(f.runtime.status(state.id), completed);
  } finally { await f.cleanup(); }
});

test("si el tiempo vence durante la parada, confirma la corrección guardada sin reiniciar procesos", async () => {
  const f = await fixture();
  const original = f.runner.reply, stop = f.runner.stop.bind(f.runner);
  let started!: () => void, release!: () => void;
  const working = new Promise<void>(resolve => { started = resolve; });
  const blocked = new Promise<void>(resolve => { release = resolve; });
  f.runner.reply = async (prompt, thread) => {
    if (prompt.includes("Ejecuta la tarea")) { started(); await blocked; }
    return original(prompt, thread);
  };
  f.runner.stop = id => { if (f.runner.isBusy(id)) setTimeout(() => stop(id), 1100); else stop(id); };
  try {
    const launched = await f.runtime.launch({ objective: "Original", target: f.target, options: { timeoutMs: 1000, maxWorkers: 1 } });
    await working;
    const corrected = await f.runtime.correct(launched.id, "Objetivo corregido", launched.generation);
    assert.equal(corrected.phase, "stopped");
    assert.equal(corrected.objective, "Objetivo corregido");
    assert.equal(corrected.generation, launched.generation + 1);
    assert.match(corrected.error ?? "", /Corrección guardada/);
    assert.equal(f.runner.threads.filter(thread => thread.status === "running").length, 0);
  } finally { release(); await f.cleanup(); }
});

test("un fallo de persistencia posterior al commit no repite la tarea aplicada", async () => {
  const f = await fixture();
  const original = f.runner.reply;
  let proposals = 0, injected = false;
  const save = f.storage.save.bind(f.storage);
  f.storage.save = async record => {
    if (!injected && !record.intent && record.checkpoint.nodes.size > 0) {
      injected = true;
      throw new Error("Fallo transitorio después de confirmar");
    }
    await save(record);
  };
  f.runner.reply = async (prompt, thread) => {
    if (prompt.includes("Actúas como coordinador.")) return { tasks: [task("a", "a")], decisions: [] };
    if (prompt.includes("Ejecuta la tarea")) return {
      status: "result", summary: "Texto insertado", evidence: ["Texto integrado"],
      ops: [{ op: "insert", parent: "a", node: { id: `generated-${++proposals}`, type: "text", text: "Una sola entrega" } }],
    };
    return original(prompt, thread);
  };
  try {
    const state = await f.runtime.launch({ objective: "Añadir un texto", target: f.target });
    const result = await f.runtime.settled(state.id);
    assert.ok(injected);
    assert.equal(result.phase, "completed", result.error ?? "");
    assert.equal(locate(await f.store.get(f.target.docId), "a")!.node.children!.length, 1);
    assert.equal(proposals, 1);
  } finally { await f.cleanup(); }
});

test("archivar conserva el checkpoint y permite el encargo 21 sin modificar el diseño", async () => {
  const f = await fixture();
  try {
    const states = [];
    for (let i = 0; i < 20; i++) {
      const state = await f.runtime.launch({ objective: `Encargo ${i}`, target: f.target });
      states.push(await f.runtime.settled(state.id));
    }
    await assert.rejects(f.runtime.launch({ objective: "Encargo 21", target: f.target }), /Archiva/);
    const before = await f.store.get(f.target.docId);
    await assert.rejects(f.runtime.archive(states[0].id, -1), /cambió/);
    await f.runtime.archive(states[0].id, states[0].generation);
    assert.deepEqual(await f.store.get(f.target.docId), before);
    assert.equal((await f.storage.load()).length, 19);
    const archived = await new TeamStorage(join(f.dir, ".teams", "archive")).load();
    assert.equal(archived[0].state.id, states[0].id);
    assert.ok(archived[0].checkpoint.nodes.size > 0);
    const next = await f.runtime.launch({ objective: "Encargo 21", target: f.target });
    await assert.rejects(f.runtime.archive(next.id, next.generation), /Detén/);
    assert.equal((await f.runtime.settled(next.id)).phase, "completed");
    assert.equal(f.runtime.list().length, 20);
  } finally { await f.cleanup(); }
});

test("recupera un estado realmente persistido durante trabajo parcial sin repetir la tarea aplicada", async () => {
  const f = await fixture();
  const recovery = await mkdtemp(join(tmpdir(), "jav-team-recovery-"));
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  // El runner empieza a responder antes de que TeamExecution guarde su threadId.
  // Copiar en ese instante compite con el rename del archivo temporal de TeamStorage.
  let blockedThread: string | undefined;
  let saved!: () => void;
  const persisted = new Promise<void>(resolve => { saved = resolve; });
  const save = f.storage.save.bind(f.storage);
  f.storage.save = async record => {
    const includesBlockedTurn = blockedThread && record.threadIds.includes(blockedThread);
    await save(record);
    if (includesBlockedTurn) saved();
  };
  const original = f.runner.reply;
  f.runner.reply = async (prompt, thread) => {
    if (prompt.includes("Actúas como coordinador.")) return { tasks: [task("a", "a"), task("b", "b", ["a"])], decisions: [] };
    if (prompt.includes("Ejecuta la tarea")) {
      const id = JSON.parse(prompt.split("TAREA:\n")[1].split("\nDATOS:")[0]).id;
      if (id === "a") return { status: "result", summary: "Primera entrega", evidence: ["Texto integrado"], ops: [{ op: "insert", parent: "a", node: { id: "completed-once", type: "text", text: "Conservar" } }] };
      blockedThread = thread.id;
      await blocked;
    }
    return original(prompt, thread);
  };
  let recoveredRuntime: TeamRuntime | undefined, recoveredStore: DocStore | undefined;
  try {
    const launched = await f.runtime.launch({ objective: "Recuperar entrega parcial", target: f.target });
    const earlyEnd = await Promise.race([persisted, f.runtime.settled(launched.id)]);
    assert.equal(earlyEnd, undefined, "el equipo terminó antes de guardar el turno bloqueado");
    const beforeCrash = f.runtime.status(launched.id);
    assert.equal(beforeCrash.phase, "working");
    await f.store.flush();
    const copied = join(recovery, "documents");
    await cp(f.dir, copied, { recursive: true });
    await f.runtime.stop(launched.id);
    release();
    recoveredStore = new DocStore(copied);
    await recoveredStore.init();
    const runner = new FixtureRunner(), exclusive = createDocLocks();
    const rpc = createRpc(recoveredStore, { connected: () => true, request: async () => null }, new AttachmentStore(copied), { exclusive });
    const reply = runner.reply;
    runner.reply = async (prompt, thread) => {
      if (prompt.includes("Actúas como coordinador.")) {
        assert.equal(locate(await recoveredStore!.get(f.target.docId), "a")!.node.children!.length, 1);
        assert.match(prompt, /completed-once/);
        return { tasks: [task("b", "b")], decisions: ["Conservar primera entrega persistida"] };
      }
      return reply(prompt, thread);
    };
    recoveredRuntime = new TeamRuntime({ store: recoveredStore, runner, exclusive, batch: rpc.batch, storage: new TeamStorage(join(copied, ".teams")) });
    await recoveredRuntime.init();
    const interrupted = recoveredRuntime.status(launched.id);
    assert.equal(interrupted.phase, "interrupted");
    assert.equal(runner.calls, 0);
    assert.deepEqual(interrupted.participants.map(p => p.id), beforeCrash.participants.map(p => p.id));
    await recoveredRuntime.resume(launched.id, interrupted.generation);
    assert.equal((await recoveredRuntime.settled(launched.id)).phase, "completed");
    assert.deepEqual(locate(await recoveredStore.get(f.target.docId), "a")!.node.children!.map(node => node.id), ["completed-once"]);
    assert.equal(locate(await recoveredStore.get(f.target.docId), "b")!.node.name, "Hecho b");
  } finally {
    release();
    await recoveredRuntime?.dispose();
    await recoveredStore?.flush();
    await f.cleanup();
    await rm(recovery, { recursive: true, force: true });
  }
});

test("la guarda de orden relativo sobrevive al reinicio del checkpoint", async () => {
  const f = await fixture();
  const original = f.runner.reply;
  let restarted: TeamRuntime | undefined;
  f.runner.reply = (prompt, thread) => {
    if (prompt.includes("Actúas como coordinador.")) return Promise.resolve({ tasks: [task("a", "f")], decisions: [] });
    if (prompt.includes("Ejecuta la tarea")) return Promise.resolve({ status: "result", summary: "Reordenado", evidence: ["Texto integrado"], ops: [{ op: "move", id: "b", parent: "f", index: 2 }] });
    return original(prompt, thread);
  };
  try {
    await f.rpc.batch({ docId: f.target.docId, ops: [
      { op: "insert", parent: "f", node: { id: "c", type: "rect" } },
      { op: "insert", parent: "f", node: { id: "d", type: "rect" } },
    ] });
    const launched = await f.runtime.launch({ objective: "Reordenar sección", target: f.target });
    const completed = await f.runtime.settled(launched.id);
    assert.equal(completed.phase, "completed");
    const saved = (await f.storage.load())[0];
    assert.deepEqual(saved.checkpoint.orders?.get("node:f"), ["a", "c", "b", "d"]);
    restarted = new TeamRuntime({ store: f.store, runner: f.runner, exclusive: f.exclusive, batch: f.rpc.batch, storage: f.storage });
    await restarted.init();
    await f.rpc.batch({ docId: f.target.docId, agent: "Tú", ops: [
      { op: "move", id: "d", parent: "f", index: 0 },
      { op: "move", id: "a", parent: "f", index: 3 },
    ] });
    const reverted = await restarted.revert(launched.id, completed.generation);
    assert.ok(reverted.conflicts.length > 0);
    assert.deepEqual(locate(await f.store.get(f.target.docId), "f")!.node.children!.map(node => node.id), ["d", "c", "b", "a"]);
  } finally { await restarted?.dispose(); await f.cleanup(); }
});

test("conflicto humano rechaza el lote obsoleto y retry relee el documento", async () => {
  const f = await fixture();
  const original = f.runner.reply;
  let edits = 0;
  f.runner.reply = async (prompt, t) => {
    if (prompt.includes("Actúas como coordinador."))
      return { tasks: [task("a", "a")], decisions: [] };
    if (prompt.includes("Actúas como revisor/")) return original(prompt, t);
    if (edits++ === 0)
      await f.rpc.batch({
        docId: f.target.docId,
        agent: "Tú",
        ops: [{ op: "update", id: "a", props: { name: "Persona" } }],
      });
    else assert.ok(prompt.includes("Persona"));
    return {
      status: "result",
      summary: "Texto corregido",
      evidence: ["Criterio"],
      ops: [{ op: "update", id: "a", props: { width: 123 } }],
    };
  };
  try {
    const s = await f.runtime.launch({
      objective: "Corregir ancho",
      target: f.target,
    });
    const end = await f.runtime.settled(s.id);
    assert.equal(
      end.phase,
      "completed",
      JSON.stringify({ error: end.error, tasks: end.tasks }),
    );
    assert.equal(edits, 2);
    const a = locate(await f.store.get(f.target.docId), "a")!.node;
    assert.equal(a.name, "Persona");
    assert.equal(a.width, 123);
  } finally {
    await f.cleanup();
  }
});

test("stop cancela trabajadores y pendientes; corrección conserva identidad y checkpoint", async () => {
  const f = await fixture();
  const original = f.runner.reply;
  let signal!: () => void;
  const entered = new Promise<void>((r) => {
    signal = r;
  });
  f.runner.reply = async (prompt, t) => {
    if (prompt.includes("Ejecuta la tarea")) {
      signal();
      await new Promise(() => {});
    }
    return original(prompt, t);
  };
  try {
    const s = await f.runtime.launch({
      objective: "Original",
      target: f.target,
    });
    await entered;
    const stopped = await f.runtime.stop(s.id);
    assert.equal(stopped.phase, "stopped");
    assert.equal(
      f.runner.list().filter((t) => t.status === "running").length,
      0,
    );
    assert.deepEqual(f.runtime.presence(stopped), []);
    f.runner.reply = original;
    const next = await f.runtime.correct(
      s.id,
      "Corrección",
      stopped.generation,
    );
    const end = await f.runtime.settled(s.id);
    assert.equal(
      end.phase,
      "completed",
      JSON.stringify({ error: end.error, tasks: end.tasks }),
    );
    assert.equal(next.generation, 1);
    assert.deepEqual(
      end.participants.map((p) => [p.id, p.name, p.color]),
      stopped.participants.map((p) => [p.id, p.name, p.color]),
    );
    await assert.rejects(f.runtime.resume(s.id, 0), /cambió/);
  } finally {
    await f.cleanup();
  }
});

test("reinicio conserva checkpoint e identidades y exige reanudación explícita", async () => {
  const f = await fixture();
  try {
    const s = await f.runtime.launch({
      objective: "Persistencia",
      target: f.target,
    });
    const completed = await f.runtime.settled(s.id);
    const records = await f.storage.load();
    records[0].state.phase = "working";
    records[0].state.round = 1;
    await f.storage.save(records[0]);
    const restarted = new TeamRuntime({
      store: f.store,
      runner: f.runner,
      exclusive: f.exclusive,
      batch: f.rpc.batch,
      storage: f.storage,
    });
    const calls = f.runner.calls;
    await restarted.init();
    assert.equal(f.runner.calls, calls);
    assert.equal(restarted.status(s.id).phase, "interrupted");
    assert.deepEqual(
      restarted.status(s.id).participants.map((p) => p.id),
      completed.participants.map((p) => p.id),
    );
    await restarted.resume(s.id, 0);
    assert.equal((await restarted.settled(s.id)).phase, "completed");
    const reverted = await restarted.revert(s.id, 1);
    assert.ok(reverted.reverted.length >= 2, JSON.stringify(reverted));
    await restarted.dispose();
  } finally {
    await f.cleanup();
  }
});

test("proveedor ausente, coste no verificable y salida sin revisión no afirman éxito", async () => {
  const f = await fixture();
  try {
    await assert.rejects(
      f.runtime.launch({
        objective: "x",
        target: f.target,
        options: { providers: ["claude"] },
      }),
      /proveedor/,
    );
    await assert.rejects(
      f.runtime.launch({
        objective: "x",
        target: f.target,
        options: { budgetUsd: 1 },
      }),
      /coste/,
    );
    const original = f.runner.reply;
    f.runner.reply = async (prompt, t) => {
      if (prompt.includes("Actúas como revisor/"))
        return {
          approved: true,
          summary: "Sin comprobaciones",
          checks: [],
          corrections: [],
        };
      return original(prompt, t);
    };
    const s = await f.runtime.launch({
      objective: "Revisión obligatoria",
      target: f.target,
      options: { maxRounds: 1 },
    });
    assert.equal((await f.runtime.settled(s.id)).phase, "blocked");
    assert.equal(
      f.runner.list().filter((t) => t.status === "running").length,
      0,
    );
  } finally {
    await f.cleanup();
  }
});

test("dependencia bloqueada no lanza trabajo dependiente ni inventa revisión", async () => {
  const f = await fixture();
  const original = f.runner.reply;
  let workers = 0;
  f.runner.reply = async (prompt, t) => {
    if (prompt.includes("Actúas como coordinador."))
      return { tasks: [task("a", "a"), task("b", "b", ["a"])], decisions: [] };
    if (prompt.includes("Ejecuta la tarea")) {
      workers++;
      return {
        status: "blocked",
        summary: "Falta decisión de contenido",
        evidence: [],
        ops: [],
      };
    }
    return original(prompt, t);
  };
  try {
    const s = await f.runtime.launch({
      objective: "Bloqueo",
      target: f.target,
      options: { maxRounds: 1 },
    });
    const end = await f.runtime.settled(s.id);
    assert.equal(end.phase, "blocked");
    assert.equal(workers, 1);
    assert.equal(end.tasks[1].state, "blocked");
    assert.equal(end.checkpoint.changed, 0);
  } finally {
    await f.cleanup();
  }
});

test("fallo parcial de lanzamiento y límite global de uso no dejan procesos activos", async () => {
  const f = await fixture();
  const original = f.runner.sendTeam.bind(f.runner);
  f.runner.sendTeam = async (input) => {
    if (input.prompt.includes('TAREA:\n{"id":"b"'))
      throw new Error("Proveedor sin cuota");
    return original(input);
  };
  try {
    const s = await f.runtime.launch({
      objective: "Fallo parcial",
      target: f.target,
      options: { maxRounds: 1, maxRetries: 0 },
    });
    const end = await f.runtime.settled(s.id);
    assert.equal(end.phase, "blocked");
    assert.equal(
      f.runner.list().filter((t) => t.status === "running").length,
      0,
    );
    assert.equal(
      locate(await f.store.get(f.target.docId), "a")!.node.name,
      "Hecho a",
    );
  } finally {
    await f.cleanup();
  }
  const g = await fixture();
  const reply = g.runner.reply;
  g.runner.reply = async (prompt, t) => {
    t.usage = { inputTokens: 1001, outputTokens: 0, cachedTokens: 0 };
    return reply(prompt, t);
  };
  try {
    const s = await g.runtime.launch({
      objective: "Uso",
      target: g.target,
      options: { maxTokens: 1000 },
    });
    const end = await g.runtime.settled(s.id);
    assert.equal(end.phase, "blocked");
    assert.match(end.error ?? "", /tokens/);
    assert.equal(end.usage.inputTokens, 1001);
    assert.equal(g.runner.calls, 1);
  } finally {
    await g.cleanup();
  }
});

test("RPC tiene paridad de acciones y rechaza recursión, identidades visibles y parámetros obsoletos", async () => {
  const { createTeamsRpc } =
    await import("../../../src/server/api/teamsRpc.ts");
  const f = await fixture();
  const api = createTeamsRpc({
    teams: f.runtime,
    store: f.store,
    runner: { isChatAgent: (a) => a === "Chat" },
    bridge: { connected: () => true },
    enabled: true,
  });
  try {
    for (const method of [
      "teamLaunch",
      "teamStatus",
      "teamCorrect",
      "teamStop",
      "teamResume",
      "teamRevert",
    ])
      await assert.rejects(api[method]({ chat: true }), /no puede lanzar/);
    await assert.rejects(api.teamLaunch({ agent: "Chat" }), /no puede lanzar/);
    const launched = (await api.teamLaunch({
      objective: "RPC",
      target: f.target,
    })) as { id: string };
    const end = await f.runtime.settled(launched.id);
    assert.deepEqual(await api.teamStatus({ teamId: end.id }), end);
    assert.equal(
      ((await api.teamStatus({})) as { teams: unknown[] }).teams.length,
      1,
    );
    await assert.rejects(
      api.teamCorrect({
        teamId: end.id,
        objective: "x",
        expectedGeneration: 99,
      }),
      /cambió/,
    );
    await assert.rejects(
      api.teamMessage({
        agent: "Nova",
        message: { kind: "decision", text: "Falsa autoridad" },
      }),
      /identidad/,
    );
  } finally {
    await f.cleanup();
  }
});

test("reconciliación tras reinicio nunca repite una escritura de resultado desconocido", async () => {
  const { teamHash } =
    await import("../../../src/server/agents/teamStorage.ts");
  const f = await fixture();
  try {
    const s = await f.runtime.launch({
      objective: "Recuperación",
      target: f.target,
      options: { maxRounds: 2 },
    });
    await f.runtime.settled(s.id);
    const [r] = await f.storage.load();
    r.state.phase = "working";
    r.state.round = 1;
    r.intent = {
      before: "inexistente",
      after: teamHash(await f.store.get(f.target.docId)),
      checkpoint: r.checkpoint,
    };
    await f.storage.save(r);
    const reopened = new TeamRuntime({
      store: f.store,
      runner: f.runner,
      exclusive: f.exclusive,
      batch: f.rpc.batch,
      storage: f.storage,
    });
    await reopened.init();
    assert.equal(reopened.status(s.id).phase, "interrupted");
    assert.equal((await f.storage.load())[0].intent, undefined);
    const [unknown] = await f.storage.load();
    unknown.intent = {
      before: "otro",
      after: "desconocido",
      checkpoint: unknown.checkpoint,
    };
    await f.storage.save(unknown);
    const blocked = new TeamRuntime({
      store: f.store,
      runner: f.runner,
      exclusive: f.exclusive,
      batch: f.rpc.batch,
      storage: f.storage,
    });
    await blocked.init();
    const calls = f.runner.calls;
    await assert.rejects(blocked.resume(s.id, 0), /desconocido/);
    assert.equal(f.runner.calls, calls);
  } finally {
    await f.cleanup();
  }
});

test("checkpoint de equipo conserva una edición humana intercalada entre dos tareas propias", async () => {
  const f = await fixture();
  let second = 0;
  f.runner.reply = async (prompt) => {
    if (prompt.includes("Actúas como coordinador."))
      return {
        tasks: [task("first", "a"), task("second", "a", ["first"])],
        decisions: [],
      };
    if (prompt.includes("Actúas como revisor/"))
      return {
        approved: true,
        summary: "Revisión fixture",
        checks: ["first", "second"].map((taskId) => ({
          taskId,
          criterion: "Texto integrado",
          passed: true,
          evidence: "Valor comprobado",
        })),
        corrections: [],
      };
    const current = JSON.parse(
      prompt.split("TAREA:\n")[1].split("\nDATOS:")[0],
    ) as { id: string };
    if (current.id === "second" && second++ === 0)
      await f.rpc.batch({
        docId: f.target.docId,
        agent: "Tú",
        ops: [{ op: "update", id: "a", props: { name: "Edición humana" } }],
      });
    return {
      status: "result",
      summary: "Cambio",
      evidence: ["Criterio"],
      ops: [
        {
          op: "update",
          id: "a",
          props:
            current.id === "first" ? { name: "Primer agente" } : { width: 321 },
        },
      ],
    };
  };
  try {
    const s = await f.runtime.launch({
      objective: "Intercalación",
      target: f.target,
    });
    const end = await f.runtime.settled(s.id);
    assert.equal(end.phase, "completed", end.error ?? "");
    const reverted = await f.runtime.revert(s.id, end.generation);
    assert.ok(reverted.conflicts.some((c) => c.id === "a"));
    assert.equal(
      locate(await f.store.get(f.target.docId), "a")!.node.name,
      "Edición humana",
    );
  } finally {
    await f.cleanup();
  }
});

test('equipo atiende heartbeats sin dejar listeners tras terminar', async () => {
  const f = await fixture();
  const reply = f.runner.reply;
  let heartbeats = 0;
  f.runner.reply = async (prompt, thread) => {
    assert.ok(f.runner.listenerCount('heartbeat') > 0);
    for (let i = 0; i < 20; i++) { f.runner.emit('heartbeat', thread); heartbeats++; }
    return reply(prompt, thread);
  };
  try {
    const launched = await f.runtime.launch({ objective: 'Actualizar las secciones con actividad', target: f.target });
    const result = await f.runtime.settled(launched.id);
    assert.equal(result.phase, 'completed', result.error ?? '');
    assert.ok(heartbeats >= 80);
    assert.equal(f.runner.listenerCount('heartbeat'), 0);
    assert.equal(f.runner.listenerCount('thread'), 0);
  } finally { await f.cleanup(); }
});

test("el reintento incluye el error de validación del servidor y no reutiliza el mismo prompt", async () => {
  const f = await fixture();
  const original = f.runner.reply;
  const workerPrompts: string[] = [];
  f.runner.reply = async (prompt, t) => {
    if (prompt.includes("Actúas como coordinador."))
      return { tasks: [task("a", "a")], decisions: [] };
    if (prompt.includes("Actúas como revisor/")) return original(prompt, t);
    workerPrompts.push(prompt);
    return workerPrompts.length === 1
      ? { status: "result", summary: "Mal", evidence: ["Texto integrado"], ops: [{ op: "update", id: "no-existe", props: { name: "x" } }] }
      : { status: "result", summary: "Bien", evidence: ["Texto integrado"], ops: [{ op: "update", id: "a", props: { name: "Hecho" } }] };
  };
  try {
    const s = await f.runtime.launch({ objective: "Nombrar", target: f.target });
    const end = await f.runtime.settled(s.id);
    assert.equal(end.phase, "completed", JSON.stringify({ error: end.error, tasks: end.tasks }));
    assert.equal(workerPrompts.length, 2);
    assert.ok(!workerPrompts[0].includes("INTENTO ANTERIOR"));
    assert.match(workerPrompts[1], /INTENTO ANTERIOR RECHAZADO/);
    assert.match(workerPrompts[1], /no-existe/);
    assert.ok(!locate(await f.store.get(f.target.docId), "no-existe"));
  } finally {
    await f.cleanup();
  }
});

test("una respuesta con prosa alrededor del JSON se acepta", async () => {
  const f = await fixture();
  const original = f.runner.reply;
  f.runner.reply = async (prompt, t) => {
    if (prompt.includes("Ejecuta la tarea")) {
      const result = await original(prompt, t);
      return "Hecho. Resultado:\n```json\n" + JSON.stringify(result) + "\n```\nFin.";
    }
    return original(prompt, t);
  };
  // El fixture serializa con JSON.stringify: una cadena queda entre comillas, así que la
  // desenvolvemos en el propio fixture enviando el texto tal cual.
  const send = f.runner.sendTeam.bind(f.runner);
  f.runner.sendTeam = async (input) => {
    const t = await send(input);
    const settle = () => {
      const last = t.items.findLast((i) => i.kind === "assistant");
      if (last && last.text.startsWith('"')) last.text = JSON.parse(last.text) as string;
    };
    f.runner.prependListener("settled", (id: string) => { if (id === t.id) settle(); });
    return t;
  };
  try {
    const s = await f.runtime.launch({ objective: "Nombrar", target: f.target });
    const end = await f.runtime.settled(s.id);
    assert.equal(end.phase, "completed", JSON.stringify({ error: end.error, tasks: end.tasks }));
  } finally {
    await f.cleanup();
  }
});

test("previewIdentity solo admite el trabajador vigente y entrega una copia de su propiedad", async () => {
  const f = await fixture();
  const reply = f.runner.reply;
  let announce!: (id: string) => void;
  const workerReady = new Promise<string>(resolve => { announce = resolve; });
  let finish!: () => void;
  f.runner.reply = async (prompt, thread) => {
    if (!prompt.includes("TAREA:\n")) {
      assert.throws(() => f.runtime.previewIdentity(thread.team!.participantId), /trabajador/);
      return reply(prompt, thread);
    }
    await new Promise(resolve => setTimeout(resolve, 10));
    announce(thread.team!.participantId);
    await new Promise<void>(resolve => { finish = resolve; });
    return { status: "blocked", summary: "Detenido en fixture", evidence: [], ops: [] };
  };
  try {
    assert.throws(() => f.runtime.previewIdentity("externo"), /trabajador/);
    const state = await f.runtime.launch({ objective: "Preview", target: f.target, options: { maxWorkers: 1, maxRounds: 1 } });
    const id = await workerReady;
    const first = f.runtime.previewIdentity(id);
    assert.deepEqual(first.target, f.target); assert.equal(first.scope.roots[0], "a");
    first.scope.roots[0] = "ajeno";
    assert.equal(f.runtime.previewIdentity(id).scope.roots[0], "a");
    assert.equal(first.signal.aborted, false);
    await f.runtime.stop(state.id); finish();
    assert.equal(first.signal.aborted, true);
    assert.throws(() => f.runtime.previewIdentity(id), /trabajador/);
  } finally { finish?.(); await f.cleanup(); }
});
