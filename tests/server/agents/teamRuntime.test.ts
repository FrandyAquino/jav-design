import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { cpSync } from "node:fs";
import { cp, mkdtemp, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { createRpc } from "../../../src/server/api/rpc.ts";
import { createDocLocks } from "../../../src/server/api/docLocks.ts";
import { TeamRuntime, type TeamRuntimeDeps } from "../../../src/server/agents/teamRuntime.ts";
import { TeamStorage } from "../../../src/server/agents/teamStorage.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { TeamPresence } from "../../../src/core/agents/team.ts";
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
async function fixture(onState?: TeamRuntimeDeps["onState"]) {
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
    ...(onState && { onState }),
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
test("cinco turnos simultáneos se ubican por asignación, sin leer ni editar antes de tiempo", async () => {
  const events: TeamPresence[][] = [];
  const f = await fixture((_, presence) => events.push(presence));
  const ids = [..."abcde"];
  const { docId } = f.target;
  const revisions: string[] = [];
  try {
    await f.store.commit(docId, applyOps(await f.store.get(docId), ids.slice(2).map(id => ({
      op: "insert" as const, parent: "f", node: { id, type: "frame" as const, children: [] },
    }))).doc, { agent: "Tú", summary: "Secciones", nodeIds: ids.slice(2) });
    f.store.on("committed", () => revisions.push(f.store.headRevision(docId)));
    let release!: () => void;
    const barrier = new Promise<void>(resolve => { release = resolve; });
    let entered = 0;
    f.runner.reply = async (prompt, t) => {
      if (prompt.includes("Actúas como coordinador.")) return { tasks: ids.map(id => task(id, id)), decisions: [] };
      if (prompt.includes("Actúas como revisor/")) return {
        approved: true, summary: "Revisado", corrections: [],
        checks: ids.map(taskId => ({ taskId, criterion: "Texto integrado", passed: true, evidence: "Comprobado" })),
      };
      const id = f.runtime.status(t.team!.id).participants.find(p => p.id === t.team!.participantId)!.taskId!;
      if (++entered === 5) release();
      await barrier;
      return { status: "result", summary: id, evidence: ["Texto integrado"],
        ops: [{ op: "update", id, props: { name: "Hecho " + t.id } }] };
    };
    const start = await f.runtime.launch({ objective: "Cinco secciones", target: f.target,
      options: { maxWorkers: 5, maxRounds: 1, maxRetries: 0, timeoutMs: 5000 } });
    const end = await f.runtime.settled(start.id);
    assert.equal(end.phase, "completed", JSON.stringify(end.tasks));
    assert.equal(f.runner.overlaps, 5);
    const together = events.find(group => group.length === 5)!;
    assert.deepEqual(together.map(p => [p.taskId, p.scopeRoots, p.target.frameId]), ids.map(id => [id, [id], "f"]));
    assert.equal(new Set(together.map(p => p.participantId)).size, 5);
    assert.ok(events.flat().every(p => !p.read && p.activity !== "reading"));
    assert.ok(together.every(p => p.activity === "working" && !p.commit));
    const committed = events.flat().filter(p => p.commit);
    assert.deepEqual([...new Set(committed.map(p => p.commit!.revision))], revisions);
    assert.equal(revisions.length, 5);
    assert.ok(committed.every(p => p.activity === "editing" && p.commit!.nodeIds.join() === p.taskId));
    assert.deepEqual(events.at(-1), []);
  } finally { await f.cleanup(); }
});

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
      return { reply: "  Conserva las dimensiones existentes. ", decisions: [" Conservar dimensiones  "] };
    }
    if (prompt.includes("Ejecuta la tarea")) {
      const received = await f.runtime.message(thread.team!.participantId + " · Diseñador", {
        kind: "request", text: "¿Debo conservar las dimensiones?",
      });
      assert.equal(f.runtime.presence(f.runtime.status(thread.team!.id)).find(p => p.participantId === thread.team!.participantId)?.activity, "working");
      assert.ok(received.decisions.includes("Conservar dimensiones"));
      assert.ok(received.messages.some(message => message.to === thread.team!.participantId && message.text === "Conserva las dimensiones existentes."));
    }
    return original(prompt, thread);
  };
  try {
    const state = await f.runtime.launch({ objective: "Coordinar las secciones", target: f.target });
    const result = await f.runtime.settled(state.id);
    assert.equal(result.phase, "completed", result.error ?? "");
    assert.equal(answers, 2);
    const [record] = await f.storage.load();
    assert.deepEqual(record.state.messages, result.messages);
    assert.deepEqual(record.state.decisions, result.decisions);
    assert.equal(f.runner.threads.filter(t => t.status === "running").length, 0);
  } finally {
    await f.cleanup();
  }
});

test("RPC simultáneos, espera y reintento no heredan lecturas de otra tarea ni confirman un ACK", async () => {
  const events: TeamPresence[][] = [];
  const f = await fixture((_, presence) => events.push(presence));
  const original = f.runner.reply;
  const { docId } = f.target;
  let late: ((ids?: readonly string[]) => void) | undefined;
  const turns: string[] = [];
  f.runner.reply = async (prompt, thread) => {
    if (prompt.includes("Atiende la solicitud")) return { reply: "Continúa", decisions: [] };
    if (!prompt.includes("Ejecuta la tarea")) return original(prompt, thread);
    const id = thread.team!.participantId;
    const who = id + " · Diseñador";
    const current = () => f.runtime.presence(f.runtime.status(thread.team!.id)).find(p => p.participantId === id)!;
    const key = current().taskId!;
    turns.push(key);
    assert.equal(current().activity, "working");
    assert.equal(current().read, undefined);
    assert.ok(thread.agentName);
    assert.equal(f.runtime.beginRead(thread.agentName, "getNodes", docId, [key]), undefined);
    assert.equal(f.runtime.beginRead(who, "getNodes", "otro", [key]), undefined);
    assert.equal(f.runtime.beginRead(who, "batch", docId, [key]), undefined);
    if (turns.length === 1) {
      late = f.runtime.beginRead(who, "getNodes", docId, ["a", "copy/label"]);
      assert.deepEqual(current().read?.nodeIds, ["a", "copy/label"]);
      assert.equal(current().activity, "reading");
      return { status: "result", summary: "Reintentar", evidence: [], ops: [] };
    }
    const shot = f.runtime.beginRead(who, "screenshot", docId, ["f"]);
    late?.(["a"]);
    assert.deepEqual(current().read, { method: "screenshot", nodeIds: ["f"], active: true });
    const find = f.runtime.beginRead(who, "searchNodes", docId);
    assert.equal(current().read?.method, "searchNodes");
    shot?.();
    assert.equal(current().read?.method, "searchNodes");
    find?.([key]);
    assert.deepEqual(current().read, { method: "searchNodes", nodeIds: [key], active: false });
    await f.runtime.message(who, { kind: "blocker", text: "¿Continúo?" });
    assert.equal(current().activity, "working");
    return { status: "result", summary: "Sin cambios", evidence: ["Texto integrado"],
      ops: [{ op: "update", id: key, props: { name: "Sin cambios" } }] };
  };
  try {
    await f.store.commit(docId, applyOps(await f.store.get(docId), ["a", "b"].map(id => ({
      op: "update" as const, id, props: { name: "Sin cambios" },
    }))).doc, { agent: "Tú", summary: "Preparar ACK", nodeIds: ["a", "b"] });
    const start = await f.runtime.launch({ objective: "Coordinar", target: f.target,
      options: { maxWorkers: 1, maxRounds: 1, maxRetries: 1 } });
    const result = await f.runtime.settled(start.id);
    assert.equal(result.phase, "completed", JSON.stringify(result.tasks));
    assert.deepEqual(turns, ["a", "a", "b"]);
    const worker = events.flat().filter(p => p.participantId === result.participants[1].id);
    assert.ok(worker.some(p => p.activity === "waiting"));
    assert.ok(worker.every(p => p.scopeRoots?.[0] === p.taskId && !p.commit && p.activity !== "editing"));
    assert.ok(worker.every(p => p.taskId !== "b" || !p.read?.nodeIds.includes("a")));
    assert.equal(f.runtime.beginRead(worker[0].participantId, "getNodes", docId), undefined);
    assert.equal(f.store.listenerCount("committed"), 0);
  } finally { await f.cleanup(); }
});

test("una respuesta o decisión en blanco rechaza todo el lote antes de publicarlo", async () => {
  for (const answer of [
    { reply: " ", decisions: ["Decisión parcial"] },
    { reply: "Respuesta parcial", decisions: ["Decisión parcial", "\t "] },
  ]) {
    let partialPublished = false;
    const f = await fixture(state => {
      if (state.messages.some(message => message.kind !== "request") || state.decisions.length) partialPublished = true;
    });
    const original = f.runner.reply;
    f.runner.reply = async (prompt, thread) => {
      if (prompt.includes("Actúas como coordinador.")) return { tasks: [task("a", "a")], decisions: [] };
      if (prompt.includes("Atiende la solicitud")) return answer;
      if (prompt.includes("Ejecuta la tarea"))
        await f.runtime.message(thread.team!.participantId, { kind: "request", text: "Consulta" });
      return original(prompt, thread);
    };
    try {
      const started = await f.runtime.launch({ objective: "Coordinar", target: f.target, options: { maxRounds: 1, maxRetries: 0 } });
      const end = await f.runtime.settled(started.id);
      assert.equal(end.phase, "blocked");
      assert.equal(partialPublished, false);
      assert.equal(end.tasks[0].attempts, 1);
      assert.match(end.tasks[0].error ?? "", /coordinación inválida/);
      assert.deepEqual(end.messages.map(m => m.text), ["Consulta"]);
      const [record] = await f.storage.load();
      assert.deepEqual(record.state, end);
      assert.equal(record.coordinationTurns, 1);
    } finally { await f.cleanup(); }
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

for (const boundary of ["intención", "antes del commit", "flush", "checkpoint"]) {
  test(`fallo transitorio (${boundary}) conserva una sola aplicación y permite recuperar sin relanzar`, async () => {
    const f = await fixture();
    const crash = await mkdtemp(join(tmpdir(), "jav-team-crash-"));
    const original = f.runner.reply;
    let proposals = 0, commits = 0, injected = false;
    const fail = (point: string) => {
      if (injected || boundary !== point) return;
      // Impedir que el temporizador de autoguardado publique el documento durante la copia.
      cpSync(f.dir, crash, { recursive: true });
      injected = true;
      throw new Error("Fallo transitorio en " + point);
    };
    await f.store.flush();
    f.store.on("committed", () => commits++);
    const save = f.storage.save.bind(f.storage);
    f.storage.save = async record => {
      if (record.intent) fail("intención");
      else if (record.checkpoint.nodes.size) fail("checkpoint");
      await save(record);
      if (record.intent) fail("antes del commit");
    };
    const flush = f.store.flush.bind(f.store);
    f.store.flush = async () => {
      fail("flush");
      await flush();
    };
    f.runner.reply = async (prompt, thread) => {
      if (prompt.includes("Actúas como coordinador.")) return { tasks: [task("a", "a")], decisions: [] };
      if (prompt.includes("Ejecuta la tarea")) return {
        status: "result", summary: "Texto insertado", evidence: ["Texto integrado"],
        ops: [{ op: "insert", parent: "a", node: { id: `generated-${++proposals}`, type: "text", text: "Una sola entrega" } }],
      };
      return original(prompt, thread);
    };
    const store = new DocStore(crash);
    const runner = new FixtureRunner(), exclusive = createDocLocks();
    const storage = new TeamStorage(join(crash, ".teams"));
    const rpc = createRpc(store, { connected: () => true, request: async () => null }, new AttachmentStore(crash), { exclusive });
    const restarted = new TeamRuntime({ store, runner, exclusive, batch: rpc.batch, storage });
    try {
      const state = await f.runtime.launch({ objective: "Añadir un texto", target: f.target, options: { maxRetries: 1 } });
      const result = await f.runtime.settled(state.id);
      assert.ok(injected);
      assert.equal(result.phase, "completed", result.error ?? "");
      assert.equal(locate(await f.store.get(f.target.docId), "a")!.node.children!.length, 1);
      assert.equal(commits, 1);
      assert.equal(proposals, boundary === "intención" || boundary === "antes del commit" ? 2 : 1);
      await store.init();
      assert.equal(Boolean((await storage.load())[0].intent), boundary !== "intención");
      await restarted.init();
      assert.equal(restarted.status(state.id).phase, "interrupted");
      assert.equal(runner.calls, 0);
      const [record] = await storage.load();
      assert.equal(record.intent, undefined);
      const children = locate(await store.get(f.target.docId), "a")!.node.children!;
      assert.equal(children.length, boundary === "checkpoint" ? 1 : 0);
      if (children.length) {
        const reverted = await restarted.revert(state.id, record.state.generation);
        assert.ok(reverted.reverted.includes(children[0].id));
        assert.equal(locate(await store.get(f.target.docId), "a")!.node.children!.length, 0);
      } else assert.equal(record.checkpoint.nodes.size, 0);
    } finally {
      await restarted.dispose();
      await store.flush();
      await rm(crash, { recursive: true, force: true });
      await f.cleanup();
    }
  });
}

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
  let emitted = 0;
  const f = await fixture(() => { emitted++; });
  let late: ((ids?: readonly string[]) => void) | undefined;
  const original = f.runner.reply;
  let signal!: () => void;
  const entered = new Promise<void>((r) => {
    signal = r;
  });
  f.runner.reply = async (prompt, t) => {
    if (prompt.includes("Ejecuta la tarea")) {
      late = f.runtime.beginRead(t.team!.participantId, "screenshot", f.target.docId, ["f"]);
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
    const beforeLate = emitted;
    assert.ok(late);
    late(["f"]);
    assert.equal(emitted, beforeLate);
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
      before: "0".repeat(64),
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
      before: "0".repeat(64),
      after: "1".repeat(64),
      checkpoint: unknown.checkpoint,
    };
    await f.storage.save(unknown);
    const file = join(f.storage.dir, s.id + ".json");
    const original = await readFile(file);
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
    await assert.rejects(blocked.stop(s.id), /desconocido/);
    await assert.rejects(blocked.correct(s.id, "Corrección", 0), /desconocido/);
    await assert.rejects(blocked.revert(s.id, 0), /disponible/);
    await assert.rejects(blocked.archive(s.id, 0), /pendiente/);
    assert.deepEqual(await readFile(file), original);
    assert.equal(f.runner.calls, calls);
    unknown.state.target.docId = "documento-ausente";
    await f.storage.save(unknown);
    const missingDoc = await readFile(file);
    const missing = new TeamRuntime({ store: f.store, runner: f.runner, exclusive: f.exclusive, batch: f.rpc.batch, storage: f.storage });
    await missing.init();
    assert.match(missing.status(s.id).error ?? "", /desconocido/);
    await assert.rejects(missing.resume(s.id, 0), /desconocido/);
    assert.deepEqual(await readFile(file), missingDoc);
    assert.equal(f.runner.calls, calls);
  } finally {
    await f.cleanup();
  }
});

test("aísla estados inválidos e ilegibles, conserva su cupo y avisa sin exponer su contenido", async t => {
  const f = await fixture();
  const storage = new TeamStorage(join(f.dir, "recuperacion"));
  const restarted = new TeamRuntime({ store: f.store, runner: f.runner, exclusive: f.exclusive, batch: f.rpc.batch, storage });
  try {
    const seed = await f.runtime.launch({ objective: "Contenido privado de prueba", target: f.target });
    await f.runtime.settled(seed.id);
    const [record] = await f.storage.load();
    await storage.init();
    const id = (n: number) => "team-00000000-0000-0000-0000-" + String(n).padStart(12, "0");
    const path = (n: number) => join(storage.dir, id(n) + ".json");
    for (let n = 0; n < 19; n++) {
      record.state.id = id(n);
      await storage.save(record);
    }
    const invalid = JSON.parse(await readFile(path(1), "utf8"));
    invalid.state.messages.push({ kind: "result", text: " ", from: "fixture", at: "", id: 1 });
    invalid.intent = { before: "0".repeat(64), after: "1".repeat(64), checkpoint: invalid.checkpoint };
    const original = JSON.stringify(invalid, null, 2);
    await writeFile(path(1), original);
    await symlink("destino-privado-ausente", path(19));
    const warnings = t.mock.method(console, "warn", () => {});
    const calls = f.runner.calls;
    await restarted.init();
    assert.deepEqual(restarted.list().map(r => r.id).sort(), Array.from({ length: 19 }, (_, n) => id(n)).filter(key => key !== id(1)));
    assert.equal(f.runner.calls, calls);
    assert.equal(storage.isolatedCount, 2);
    const messages = warnings.mock.calls.map(c => c.arguments.join(" "));
    assert.equal(messages.length, 2);
    assert.ok(messages.some(m => m.includes(id(1)) && m.includes("inválido")));
    assert.ok(messages.some(m => m.includes(id(19)) && m.includes("ilegible")));
    assert.doesNotMatch(messages.join(" "), /Contenido privado|destino-privado|teamMap|[01]{64}/);
    for (const n of [1, 19]) {
      record.state.id = id(n);
      await assert.rejects(storage.save(record), /aislado/);
      await assert.rejects(restarted.resume(id(n), 0), /aislado/);
      await assert.rejects(restarted.archive(id(n), 0), /aislado/);
    }
    await assert.rejects(restarted.launch({ objective: "Otro encargo", target: f.target }), /límite de 20/);
    assert.equal(f.runner.calls, calls);
    assert.equal(await readFile(path(1), "utf8"), original);
    assert.equal(await readlink(path(19)), "destino-privado-ausente");
  } finally { await restarted.dispose(); await f.cleanup(); }
});

test("un checkpoint legible que no se puede comparar o serializar se aísla antes de publicar el equipo", async t => {
  const f = await fixture();
  try {
    const seed = await f.runtime.launch({ objective: "Reinicio", target: f.target });
    await f.runtime.settled(seed.id);
    const file = join(f.storage.dir, seed.id + ".json");
    const rec = JSON.parse(await readFile(file, "utf8"));
    const page = { index: 0, props: { id: "p", name: "Página", extra: "profundo" } };
    rec.checkpoint.pages.teamMap = [["p", { base: page, last: page }]];
    const original = JSON.stringify(rec).replaceAll('"profundo"', "[".repeat(9000) + "0" + "]".repeat(9000));
    await writeFile(file, original);
    const warnings = t.mock.method(console, "warn", () => {});
    const onState = t.mock.fn();
    const runtime = new TeamRuntime({ store: f.store, runner: f.runner, exclusive: f.exclusive, batch: f.rpc.batch, storage: f.storage, onState });
    await runtime.init();
    assert.equal(onState.mock.callCount(), 0);
    assert.deepEqual(runtime.list(), []);
    assert.equal(warnings.mock.callCount(), 1);
    assert.ok(f.storage.isIsolated(seed.id));
    assert.equal(await readFile(file, "utf8"), original);
  } finally { await f.cleanup(); }
});

test("guardar valida el estado, los límites y ambos checkpoints sin sustituir el último registro válido", async () => {
  const f = await fixture();
  try {
    const seed = await f.runtime.launch({ objective: "Persistencia", target: f.target });
    await f.runtime.settled(seed.id);
    const [record] = await f.storage.load();
    const file = join(f.storage.dir, seed.id + ".json");
    const original = await readFile(file);
    const message = { id: 1, kind: "progress" as const, text: " ", from: "fixture", at: "" };
    const overLimit = Array.from({ length: 201 }, (_, i) => ({ ...message, text: "Texto", id: i + 1 }));
    const broken = { ...record.checkpoint, orders: new Map([["node:f", [1]]]) };
    for (const candidate of [
      { ...record, state: { ...record.state, messages: [message] } },
      { ...record, state: { ...record.state, messages: overLimit } },
      { ...record, state: { ...record.state, decisions: Array<string>(281).fill("Decisión") } },
      { ...record, coordinationTurns: 21 },
      { ...record, checkpoint: broken },
      { ...record, intent: { before: "0".repeat(64), after: "1".repeat(64), checkpoint: broken } },
    ]) {
      await assert.rejects(f.storage.save(candidate as typeof record), /inválido para guardar/);
      assert.deepEqual(await readFile(file), original);
    }
    assert.deepEqual(await f.storage.load(), [record]);
  } finally { await f.cleanup(); }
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

test("una corrección sin plan válido conserva la ronda de las tareas anteriores sin heredar el resumen", async () => {
  const f = await fixture();
  try {
    const launch = await f.runtime.launch({ objective: "Original", target: f.target });
    const first = await f.runtime.settled(launch.id);
    assert.equal(first.phase, "completed");
    assert.ok(first.summary);
    assert.equal(first.planRound, 1);
    f.runner.reply = async () => ({ tasks: [], decisions: [] });
    await f.runtime.correct(first.id, "Corregido", first.generation);
    const end = await f.runtime.settled(first.id);
    assert.ok(end.round > 1);
    assert.equal(end.planRound, 1);
    assert.equal(end.summary, undefined);
    assert.deepEqual(end.tasks, first.tasks);
  } finally {
    await f.cleanup();
  }
});

test("C12: revertir un equipo no repone la dirección de un frame web salvo que lo pida la persona en el editor", async () => {
  const { createTeamsRpc } = await import("../../../src/server/api/teamsRpc.ts");
  const { EDITOR_ORIGIN } = await import("../../../src/server/api/editorOrigin.ts");
  const { WEB_FRAME_AGENT_MESSAGE } = await import("../../../src/core/model/webFrame.ts");
  const f = await fixture();
  const { docId } = f.target;
  const web = { url: "https://ejemplo.test/", device: "desktop" as const };
  const webOf = async () => locate(await f.store.get(docId), "a")!.node.web;
  const reply = f.runner.reply;
  f.runner.reply = async (prompt, t) => {
    const res = (await reply(prompt, t)) as { ops?: { id: string; props: Record<string, unknown> }[] };
    for (const op of res.ops ?? []) if (op.id === "a") op.props.web = null;
    return res;
  };
  try {
    await f.store.commit(docId, applyOps(await f.store.get(docId), [{ op: "update", id: "a", props: { web } }]).doc, { agent: "Tú", summary: "Web", nodeIds: ["a"] });
    const launched = await f.runtime.launch({ objective: "Quitar la web", target: f.target });
    const end = await f.runtime.settled(launched.id);
    assert.equal(end.phase, "completed", end.error ?? "");
    assert.equal(await webOf(), undefined);
    const api = createTeamsRpc({ teams: f.runtime, store: f.store, runner: { isChatAgent: () => false }, bridge: { connected: () => true }, enabled: true });
    const p = { teamId: end.id, expectedGeneration: end.generation };
    for (const agent of ["Codex", "Tú"]) await assert.rejects(api.teamRevert({ ...p, agent }), { message: WEB_FRAME_AGENT_MESSAGE });
    assert.equal(await webOf(), undefined, "sin commit");
    assert.equal((await f.storage.load())[0].intent, undefined, "sin intención pendiente");
    await api.teamRevert({ ...p, agent: "Tú", [EDITOR_ORIGIN]: true } as Parameters<typeof api.teamRevert>[0]);
    assert.deepEqual(await webOf(), web);
  } finally {
    await f.cleanup();
  }
});
