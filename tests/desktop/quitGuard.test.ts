import assert from "node:assert/strict";
import { ChildProcess } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createQuitGuard, watchShutdown } from "../../desktop/quitGuard.ts";
import { createQuitFlush } from "../../src/server/quitIpc.ts";
import { DocStore } from "../../src/server/storage/documents.ts";
import { DocumentSerializer } from "../../src/server/storage/docSerializer.ts";

function channel(send: (message: unknown) => void) {
  // El proceso es solo un emisor de eventos, nunca se lanza ni se señala un PID.
  return Object.assign(new ChildProcess(), {
    pid: 123, connected: true, send(message: unknown) { send(message); return true; },
  });
}

function assertReleased(child: ChildProcess) {
  for (const name of ["message", "disconnect", "exit"]) assert.equal(child.listenerCount(name), 0, name);
}

test("un guardado fallido conserva la sesión y Reintentar confirma la misma revisión en disco", async t => {
  const dir = await mkdtemp(join(tmpdir(), "jav-quit-"));
  const store = new DocStore(dir);
  t.after(async () => { try { await store.flush(); } finally { await rm(dir, { recursive: true, force: true }); } });
  await store.init();
  const id = store.active;
  const doc = await store.get(id);
  const file = join(dir, id + ".jav");
  const original = await readFile(file, "utf8");
  const failure = t.mock.method(DocumentSerializer.prototype, "serialize", async () => { throw Error("disco lleno"); });
  await store.commit(id, { ...doc, name: "Revisión pendiente" }, { agent: "Tú", summary: "Edición", nodeIds: [] });
  const revision = store.headRevision(id);

  const child = channel(message => { void receive(message); });
  const receive = createQuitFlush(() => store.flushForQuit(), reply => { child.emit("message", reply); });
  let dialogs = 0;
  const stayed = t.mock.fn();
  const shutdown = t.mock.fn();
  const guard = createQuitGuard({
    async decide(problem) {
      assert.equal(problem, "failed");
      if (++dialogs === 1) return "stay";
      failure.mock.restore();
      return "retry";
    },
    keepOpen: stayed, shutdown,
  });
  const event = { preventDefault: t.mock.fn() };
  try {
    await guard(event, child, true);
    assert.equal(stayed.mock.callCount(), 1);
    assert.equal(shutdown.mock.callCount(), 0);
    assert.equal(store.saveStatus(id), "failed");
    assert.equal(await readFile(file, "utf8"), original);
    assertReleased(child);
    await guard(event, child, true);
    assert.equal(dialogs, 2);
    assert.equal(shutdown.mock.callCount(), 1);
    assert.equal(event.preventDefault.mock.callCount(), 2);
    assert.equal(store.headRevision(id), revision);
    assert.equal(store.saveStatus(id), "saved");
    assert.equal(JSON.parse(await readFile(file, "utf8")).name, "Revisión pendiente");
    assertReleased(child);
  } finally { failure.mock.restore(); }
});

test("un plazo vencido libera los oyentes, ignora éxitos tardíos y un segundo cierre no duplica el diálogo", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sent: unknown[] = [];
  const child = channel(message => sent.push(message));
  const event = { preventDefault: t.mock.fn() };
  let choose!: (decision: "stay") => void;
  const decision = new Promise<"stay">(resolve => { choose = resolve; });
  const decide = t.mock.fn(async () => decision);
  const keepOpen = t.mock.fn();
  const shutdown = t.mock.fn();
  const guard = createQuitGuard({ decide, keepOpen, shutdown }, 25);
  const first = guard(event, child, true);
  await guard(event, child, true);
  assert.equal(sent.length, 1);
  t.mock.timers.tick(25);
  await guard(event, child, true);
  assert.equal(decide.mock.callCount(), 1);
  assertReleased(child);
  choose("stay");
  await first;
  assert.equal(keepOpen.mock.callCount(), 1);
  const second = guard(event, child, true);
  const replyTo = (request: unknown, result: unknown) => {
    const { ref } = request as { ref: string };
    child.emit("message", { type: "jav:flush-documents-result", ref, result });
  };
  replyTo(sent[0], "saved");
  replyTo(sent[1], true);
  await Promise.resolve();
  assert.equal(shutdown.mock.callCount(), 0);
  replyTo(sent[1], "saved");
  await second;
  assert.equal(shutdown.mock.callCount(), 1);
  assert.equal(event.preventDefault.mock.callCount(), 4);
  assertReleased(child);
});

test("el servidor evita otro flush durante una escritura lenta y no atribuye su éxito al reintento", async t => {
  let finish!: () => void;
  const waiting = new Promise<void>(resolve => { finish = resolve; });
  let attempt = 0;
  const flush = t.mock.fn(async () => {
    if (++attempt === 1) { await waiting; return "saved" as const; }
    return "busy" as const;
  });
  const reply = t.mock.fn();
  const receive = createQuitFlush(flush, reply);
  const first = { type: "jav:flush-documents", ref: "4083f2a8-bf23-40ea-9ee7-a7ccafc4474c" };
  const next = { ...first, ref: "0890d153-5ef4-49d5-8cec-f82cb3ad78f3" };
  await receive({ ...first, ref: "malformada" });
  const saving = receive(first);
  const retry = receive(next);
  assert.equal(flush.mock.callCount(), 1);
  assert.equal(reply.mock.callCount(), 0);
  finish();
  await Promise.all([saving, retry]);
  assert.deepEqual(reply.mock.calls[0].arguments, [{ type: "jav:flush-documents-result", ref: first.ref, result: "saved" }]);
  assert.deepEqual(reply.mock.calls[1].arguments, [{ type: "jav:flush-documents-result", ref: next.ref, result: "busy" }]);
  assert.equal(flush.mock.callCount(), 2);
});

test("un cierre lento espera y descarta la decisión tardía si el hijo ya terminó", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const child = channel(() => {});
  const force = t.mock.fn(), done = t.mock.fn();
  let choose!: (value: boolean) => void;
  const confirm = t.mock.fn((_signal: AbortSignal) => new Promise<boolean>(resolve => { choose = resolve; }));
  watchShutdown(child, confirm, force, done, 50);
  t.mock.timers.tick(50);
  choose(false);
  await new Promise<void>(resolve => setImmediate(resolve));
  t.mock.timers.tick(50);
  assert.equal(confirm.mock.callCount(), 2);
  child.emit("exit");
  assert.equal(confirm.mock.calls[1].arguments[0].aborted, true);
  choose(true);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(force.mock.callCount(), 0);
  assert.equal(done.mock.callCount(), 1);
  assertReleased(child);
});

test("forzar el cierre definitivo necesita una confirmación explícita", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const child = channel(() => {});
  const force = t.mock.fn(), done = t.mock.fn();
  watchShutdown(child, async () => true, force, done);
  t.mock.timers.tick(14_999);
  assert.equal(force.mock.callCount(), 0);
  t.mock.timers.tick(1);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(force.mock.callCount(), 1);
  assert.equal(done.mock.callCount(), 1);
  assertReleased(child);
});

test("perder el canal o el diálogo conserva la aplicación; solo descartar explícitamente permite salir", async t => {
  const child = channel(() => {});
  const event = { preventDefault: t.mock.fn() };
  const keepOpen = t.mock.fn();
  const shutdown = t.mock.fn();
  let discard = false;
  const guard = createQuitGuard({
    async decide(problem) {
      assert.equal(problem, "disconnected");
      if (!discard) throw Error("diálogo cerrado");
      return "discard";
    },
    keepOpen, shutdown,
  });
  const first = guard(event, child, true);
  child.emit("disconnect");
  await first;
  assertReleased(child);
  assert.equal(keepOpen.mock.callCount(), 1);
  assert.equal(shutdown.mock.callCount(), 0);
  discard = true;
  child.connected = false;
  await guard(event, child, true);
  assert.equal(shutdown.mock.callCount(), 1);
  assertReleased(child);
});

test("un fallo de arranque o la reutilización de otro servidor omiten la comprobación IPC", async t => {
  const send = t.mock.fn();
  const child = channel(send);
  const event = { preventDefault: t.mock.fn() };
  const decide = t.mock.fn(async () => "stay" as const);
  const shutdown = t.mock.fn();
  const guard = createQuitGuard({ decide, keepOpen: t.mock.fn(), shutdown });
  await guard(event, null, true);
  assert.equal(event.preventDefault.mock.callCount(), 0);
  await guard(event, child, false);
  assert.equal(event.preventDefault.mock.callCount(), 1);
  assert.equal(send.mock.callCount(), 0);
  assert.equal(decide.mock.callCount(), 0);
  assert.equal(shutdown.mock.callCount(), 2);
  assertReleased(child);
});
