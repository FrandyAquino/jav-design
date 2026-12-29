import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentRole, ChatThread } from "../../../src/core/agents/chat.ts";
import { AgentRunner, type AgentRunnerOptions } from "../../../src/server/agents/runner.ts";
import { readRecoveryFile, writeRecoveryFile } from "../../../src/server/agents/chatRecoveryStorage.ts";

class RecoveryRunner extends AgentRunner {
  launches = 0;
  protected override launch(thread: ChatThread, _role: AgentRole) { this.launches++; thread.status = "running"; }
}
const make = (dir: string, options: Partial<AgentRunnerOptions> = {}) => new RecoveryRunner(dir, {
  port: 1, mcp: { command: "node", args: [] }, bins: { claude: "/bin/test" },
  context: async () => ({ docId: "doc", docName: "Doc", page: { id: "page-1", name: "Página" }, selection: [] }),
  ...options,
});

test("un mensaje sigue recuperable y cancelable durante una carga de skill pendiente", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-chat-preparing-"));
  let block = false;
  let release!: () => void;
  let entered!: () => void;
  const loading = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const first = make(dir, { skills: { read: async () => { if (block) { entered(); await gate; } return { body: "Guía local" }; } } });
  let second: RecoveryRunner | undefined;
  let pending: Promise<ChatThread> | undefined;
  try {
    const thread = await first.send({ provider: "claude", prompt: "primero" });
    const queued = await first.submit({ provider: "claude", threadId: thread.id, prompt: "conservar durante carga", skill: "custom-slow" });
    thread.status = "idle"; thread.queuePaused = true;
    block = true;
    pending = first.queueAction(thread.id, "resume");
    await loading;
    await first.save();
    second = make(dir); await second.init();
    assert.equal(second.threads.get(thread.id)?.queue?.[0]?.text, "conservar durante carga");
    assert.equal(second.threads.get(thread.id)?.queuePaused, true);
    assert.equal(second.launches, 0);
    await first.queueAction(thread.id, "remove", queued.queueId);
    release(); await pending;
    assert.equal(first.launches, 1, "quitar el mensaje durante la preparación evita su lanzamiento");
  } finally {
    release(); await pending?.catch(() => {});
    await first.save(); if (second) await second.save();
    await rm(dir, { recursive: true, force: true });
  }
});

test("cola: reinicio pausa, reanudar consume una vez y quitar persiste", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-chat-recovery-"));
  const runners: RecoveryRunner[] = [];
  try {
    const first = make(dir); runners.push(first);
    const t = await first.send({ provider: "claude", prompt: "primero" });
    await first.submit({ provider: "claude", threadId: t.id, prompt: "pendiente" });
    // #56: la confirmación durable vive en el diario de la cola, no en el historial completo.
    const disk = JSON.parse(await readFile(join(dir, ".agents-queue.json"), "utf8")) as { threads: ChatThread[] };
    assert.equal(disk.threads[0]!.queue?.[0]?.text, "pendiente", "confirmación de encolar incluye guardado");
    const second = make(dir); runners.push(second); await second.init();
    assert.equal(second.launches, 0);
    assert.equal(second.threads.get(t.id)?.queuePaused, true);
    assert.equal(second.threads.get(t.id)?.queue?.[0]?.context?.docId, "doc");
    await second.queueAction(t.id, "resume");
    assert.equal(second.launches, 1);
    await second.queueAction(t.id, "resume");
    assert.equal(second.launches, 1);
    const queued = await second.submit({ provider: "claude", threadId: t.id, prompt: "cancelar" });
    await second.queueAction(t.id, "remove", queued.queueId);
    const third = make(dir); runners.push(third); await third.init();
    assert.equal(third.threads.get(t.id)?.queue?.length ?? 0, 0);
    assert.equal(third.launches, 0);
  } finally {
    for (const runner of runners) await runner.save();
    await rm(dir, { recursive: true, force: true });
  }
});

test("intención de envío incierta conserva el mensaje y nunca lo vuelve a encolar", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-chat-unknown-"));
  const first = make(dir);
  let second: RecoveryRunner | undefined;
  try {
    const t = await first.send({ provider: "claude", prompt: "primero" });
    await first.submit({ provider: "claude", threadId: t.id, prompt: "quizá aplicado" });
    t.queueInFlight = t.queue!.shift()!;
    delete t.queue;
    await first.save();
    second = make(dir); await second.init();
    assert.match(second.threads.get(t.id)!.items.at(-1)!.text, /resultado puede ser desconocido.*quizá aplicado/);
    await second.queueAction(t.id, "resume");
    assert.equal(second.launches, 0);
    assert.equal(second.threads.get(t.id)?.queue, undefined);
  } finally {
    await first.save(); if (second) await second.save();
    await rm(dir, { recursive: true, force: true });
  }
});

test("archivos privados: 0600, JSON acotado, versión del consumidor y rechazo de enlaces", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-chat-files-"));
  try {
    const file = join(dir, "state.json");
    writeRecoveryFile(file, { version: 1 });
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.deepEqual(readRecoveryFile(file), { version: 1 });
    const link = join(dir, "link.json");
    await symlink(file, link);
    assert.throws(() => readRecoveryFile(link));
    await writeFile(file, '{"__proto__":{}}');
    assert.throws(() => readRecoveryFile(file));
    await writeFile(file, '{"a":{"constructor":{"prototype":{"x":1}}}}');
    assert.throws(() => readRecoveryFile(file));
    // `prototype` es una propiedad de los nodos (enlaces de prototipo): un punto de control con un nodo enlazado
    // tiene que poder leerse al arrancar, o el servidor no arranca.
    const node = { id: "btn", props: { prototype: [{ trigger: "click", action: "navigate", targetId: "pantalla-2" }] } };
    writeRecoveryFile(file, { points: [{ rec: { nodes: [["btn", { base: node, last: node }]] } }] });
    const read = readRecoveryFile(file) as { points: { rec: { nodes: [string, { last: typeof node }][] } }[] };
    assert.deepEqual(read.points[0]!.rec.nodes[0]![1].last.props.prototype, node.props.prototype);
    assert.equal(Object.getPrototypeOf(read), Object.prototype);
    assert.equal(({} as Record<string, unknown>).x, undefined);
    await writeFile(join(dir, ".agents.json"), '{');
    await assert.rejects(make(dir).init());
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("un guardado periódico antiguo no pisa una intención síncrona más nueva", async () => {
  const { writeRecoveryFileAsync } = await import("../../../src/server/agents/chatRecoveryStorage.ts");
  const dir = await mkdtemp(join(tmpdir(), "jav-chat-generation-"));
  try {
    const file = join(dir, "state.json");
    const periodic = writeRecoveryFileAsync(file, { revision: "anterior", text: "x".repeat(1_000_000) });
    writeRecoveryFile(file, { revision: "intención" });
    await periodic;
    assert.deepEqual(readRecoveryFile(file), { revision: "intención" });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("#33: un mensaje quitado durante su preparación no reaparece si la skill falla", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-chat-removed-fail-"));
  let block = false;
  let fail!: (err: Error) => void;
  let entered!: () => void;
  const loading = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>((_, reject) => { fail = reject; });
  gate.catch(() => {});
  const first = make(dir, { skills: { read: async () => { if (block) { entered(); await gate; } return { body: "Guía" }; } } });
  let second: RecoveryRunner | undefined;
  let pending: Promise<ChatThread> | undefined;
  try {
    const thread = await first.send({ provider: "claude", prompt: "primero" });
    const queued = await first.submit({ provider: "claude", threadId: thread.id, prompt: "quitar", skill: "custom-slow" });
    thread.status = "idle"; thread.queuePaused = true;
    block = true;
    pending = first.queueAction(thread.id, "resume");
    await loading;
    await first.queueAction(thread.id, "remove", queued.queueId);
    const errorsBefore = thread.items.filter(i => i.kind === "error").length;
    fail(new Error("la skill ya no está disponible"));
    await pending;
    assert.equal(thread.queue?.some(m => m.id === queued.queueId) ?? false, false, "no reaparece en memoria");
    assert.equal(thread.items.filter(i => i.kind === "error").length, errorsBefore, "sin error del elemento quitado");
    assert.equal(first.launches, 1);
    await first.save();
    second = make(dir); await second.init();
    assert.equal(second.threads.get(thread.id)?.queue?.length ?? 0, 0, "no reaparece tras recargar");
    assert.equal(second.launches, 0);
  } finally {
    fail(new Error("fin")); await pending?.catch(() => {});
    await first.save(); if (second) await second.save();
    await rm(dir, { recursive: true, force: true });
  }
});

test("#33: un fallo de preparación de un mensaje que sigue en cola lo conserva y pausa", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-chat-keep-fail-"));
  let broken = false;
  const first = make(dir, { skills: { read: async () => { if (broken) throw new Error("la skill ya no está disponible"); return { body: "Guía" }; } } });
  try {
    const thread = await first.send({ provider: "claude", prompt: "primero" });
    const queued = await first.submit({ provider: "claude", threadId: thread.id, prompt: "conservar", skill: "custom-slow" });
    thread.status = "idle"; thread.queuePaused = true;
    broken = true;
    await first.queueAction(thread.id, "resume");
    assert.equal(thread.queue?.[0]?.id, queued.queueId);
    assert.equal(thread.queuePaused, true);
    assert.equal(thread.items.at(-1)?.kind, "error");
  } finally {
    await first.save();
    await rm(dir, { recursive: true, force: true });
  }
});

/** Runner con el diario de cola lento o fallido a voluntad. */
class SlowQueueRunner extends RecoveryRunner {
  gate: Promise<void> | null = null;
  failNext = false;
  onLaunch?: () => void;
  protected override commitQueue(): Promise<void> {
    if (this.failNext) { this.failNext = false; return Promise.reject(new Error("disco lleno")); }
    const gate = this.gate;
    return gate ? gate.then(() => super.commitQueue()) : super.commitQueue();
  }
  protected override launch(thread: ChatThread, role: AgentRole) { this.onLaunch?.(); super.launch(thread, role); }
}
const makeSlow = (dir: string) => new SlowQueueRunner(dir, {
  port: 1, mcp: { command: "node", args: [] }, bins: { claude: "/bin/test" },
  context: async () => ({ docId: "doc", docName: "Doc", page: { id: "page-1", name: "Página" }, selection: [] }),
});

test("#56: encolar no reescribe el historial; con disco lento el ACK espera sin bloquear otro RPC", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-chat-slow-queue-"));
  const runner = makeSlow(dir);
  try {
    const t = await runner.send({ provider: "claude", prompt: "primero" });
    // Historial ajeno grande: 30 hilos × 200 entradas de 4096 caracteres.
    const big = "x".repeat(4096);
    const history = Array.from({ length: 30 }, (_, n) => ({ ...t, id: `tbig${n}`, items: Array.from({ length: 200 }, (_, i) => ({ id: i + 1, kind: "assistant" as const, at: t.createdAt, text: big })) }));
    await writeFile(join(dir, ".agents.json"), JSON.stringify(history));
    const before = (await stat(join(dir, ".agents.json"))).mtimeMs;
    let release!: () => void;
    runner.gate = new Promise<void>(r => { release = r; });
    let acked = false;
    const pending = runner.submit({ provider: "claude", threadId: t.id, prompt: "pendiente" }).then(r => { acked = true; return r; });
    await new Promise(r => setTimeout(r, 30));
    assert.equal(acked, false, "el ACK espera la durabilidad");
    assert.ok(runner.list().length >= 1 && runner.providers().length > 0, "otro RPC sigue atendido");
    release();
    const { queueId } = await pending;
    assert.ok(queueId);
    assert.equal((await stat(join(dir, ".agents.json"))).mtimeMs, before, "sin escritura del historial completo");
    const journal = await readFile(join(dir, ".agents-queue.json"), "utf8");
    assert.ok(journal.length < 10_000, `diario acotado a la cola (${journal.length} bytes)`);
    assert.equal(JSON.parse(journal).threads[0].queue[0].id, queueId);
  } finally {
    runner.gate = null;
    await runner.save();
    await rm(dir, { recursive: true, force: true });
  }
});

test("#56: un fallo al confirmar la cola rechaza el envío sin dejar el mensaje", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-chat-queue-fail-"));
  const runner = makeSlow(dir);
  try {
    const t = await runner.send({ provider: "claude", prompt: "primero" });
    runner.failNext = true;
    await assert.rejects(runner.submit({ provider: "claude", threadId: t.id, prompt: "no confirmado" }), /disco lleno/);
    assert.equal(t.queue?.length ?? 0, 0);
    await runner.save();
    const again = make(dir); await again.init();
    assert.equal(again.threads.get(t.id)?.queue?.length ?? 0, 0);
    await again.save();
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("#56: caída antes del spawn deja la intención incierta y nunca se reenvía", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-chat-crash-"));
  const crash = await mkdtemp(join(tmpdir(), "jav-chat-crash-copy-"));
  const runner = makeSlow(dir);
  try {
    const t = await runner.send({ provider: "claude", prompt: "primero" });
    await runner.submit({ provider: "claude", threadId: t.id, prompt: "quizá aplicado" });
    // Copia los archivos tal como están justo al lanzar (la intención ya confirmada): equivale a caer ahí.
    const { copyFileSync, existsSync } = await import("node:fs");
    runner.onLaunch = () => {
      for (const name of [".agents.json", ".agents-queue.json"]) if (existsSync(join(dir, name))) copyFileSync(join(dir, name), join(crash, name));
    };
    t.status = "idle"; t.queuePaused = true;
    await runner.queueAction(t.id, "resume");
    const after = make(crash); await after.init();
    const thread = after.threads.get(t.id)!;
    assert.match(thread.items.at(-1)!.text, /resultado puede ser desconocido.*quizá aplicado/);
    assert.equal(thread.queue?.length ?? 0, 0);
    await after.queueAction(t.id, "resume");
    assert.equal(after.launches, 0, "no se reenvía");
    await after.save();
  } finally {
    await runner.save();
    await rm(dir, { recursive: true, force: true }); await rm(crash, { recursive: true, force: true });
  }
});

test("#56: guardados periódicos intercalados no resucitan ni pierden la cola; historial antiguo sigue cargando", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-chat-interleave-"));
  const runner = make(dir);
  try {
    const t = await runner.send({ provider: "claude", prompt: "primero" });
    const a = await runner.submit({ provider: "claude", threadId: t.id, prompt: "a" });
    // Periódico con «a» en vuelo mientras se quita y se encola otro.
    const periodic = runner.save();
    const removing = runner.queueAction(t.id, "remove", a.queueId);
    const b = await runner.submit({ provider: "claude", threadId: t.id, prompt: "b" });
    await Promise.all([periodic, removing]);
    // Un historial con la cola antigua no gana al diario.
    const stale = JSON.parse(await readFile(join(dir, ".agents.json"), "utf8")) as ChatThread[];
    stale[0]!.queue = [{ ...t.queue![0]!, id: a.queueId!, text: "a" }];
    stale[0]!.queueVersion = 1;
    await writeFile(join(dir, ".agents.json"), JSON.stringify(stale));
    const second = make(dir); await second.init();
    assert.deepEqual(second.threads.get(t.id)?.queue?.map(m => m.id), [b.queueId]);
    assert.equal(second.threads.get(t.id)?.queuePaused, true);
    assert.equal(second.launches, 0);
    await second.save();

    // Historial anterior al diario: sin `.agents-queue.json`, la cola del historial vuelve pausada.
    await rm(join(dir, ".agents-queue.json"));
    await writeFile(join(dir, ".agents.json"), JSON.stringify(stale));
    const third = make(dir); await third.init();
    assert.deepEqual(third.threads.get(t.id)?.queue?.map(m => m.text), ["a"]);
    assert.equal(third.threads.get(t.id)?.queuePaused, true);
    assert.equal(third.launches, 0);
  } finally {
    await runner.save();
    await rm(dir, { recursive: true, force: true });
  }
});

test("#56: un hilo nuevo con cola que aún no llegó al historial vuelve tras reiniciar", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-chat-new-thread-"));
  const runner = make(dir);
  try {
    const t = await runner.send({ provider: "claude", prompt: "primero" });
    const q = await runner.submit({ provider: "claude", threadId: t.id, prompt: "pendiente" });
    await rm(join(dir, ".agents.json"), { force: true });
    const again = make(dir); await again.init();
    assert.equal(again.threads.get(t.id)?.queue?.[0]?.id, q.queueId);
    assert.equal(again.threads.get(t.id)?.queuePaused, true);
    assert.equal(again.launches, 0);
    await again.save();
  } finally { await runner.save(); await rm(dir, { recursive: true, force: true }); }
});
