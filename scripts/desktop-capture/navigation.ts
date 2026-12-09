// QA con el socket del renderer nativo y la vista Electron. El servidor de fixtures controla cuándo termina la carga.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { parseCaptureReadiness, type CaptureReadiness } from "../../src/core/editorProtocol.ts";

type Message = Record<string, unknown>;
interface NavigationCheck {
  fixture: string;
  send(message: Message): Promise<{ ref: string }>;
  reply(type: string, ref: string): Promise<{ m: Message }>;
  lastState(): Promise<Message | undefined>;
  openPage(url: string): Promise<{ eval<T>(expression: string): Promise<T>; close(): void }>;
  releaseNavigation(): void;
  reconnect(): Promise<void>;
  armCommit(): Promise<void>;
  waitCommit(): Promise<unknown>;
  releaseCommit(): Promise<void>;
  roots(): Promise<number>;
}

export async function checkNavigation({ fixture, send, reply, lastState, openPage, releaseNavigation, reconnect, armCommit, waitCommit, releaseCommit, roots }: NavigationCheck) {
  let last: CaptureReadiness | null = null;
  async function waitFor(description: string, predicate: (r: CaptureReadiness) => boolean) {
    for (const end = Date.now() + 12_000; Date.now() < end; ) {
      last = parseCaptureReadiness((await lastState())?.readiness);
      if (last && predicate(last)) return last;
      await delay(30);
    }
    throw new Error(`Sin ${description}: ${JSON.stringify(last)}`);
  }
  async function command(body: Message, response: string) {
    const { ref } = await send(body);
    return (await reply(response, ref)).m;
  }
  const nav = async (path: string) => {
    const result = await command({ type: "capture:navigate", url: fixture + path }, "capture:navigated");
    assert.ok(result.ok, JSON.stringify(result));
  };
  let operationSeq = 0;
  const take = (extra: Message = {}) => command({ type: "capture:take", operationId: randomUUID(), operationSeq: ++operationSeq, region: "page", delayMs: 0, ...extra }, "capture:done");

  const acceptPartial = async (ref: string) => {
    const result = (await reply("capture:done", ref)).m;
    const proposal = result.proposal as {id:string;coverage:{reasons:string[]}} | undefined;
    assert.ok(proposal, JSON.stringify(result));
    assert.ok(result.ok && !result.id && proposal.coverage.reasons.includes("images"), JSON.stringify(result));
    return send({type:"capture:decide", id:proposal.id, accept:true});
  };

  assert.ok((await command({ type: "capture:open" }, "capture:opened")).ok);
  await send({ type: "capture:viewRect", x: 100, y: 100, w: 800, h: 600 });
  const baseline = await roots();
  await nav("/m2-slow.html");
  await waitFor("navegación pendiente", r => r.phase === "loading");
  assert.equal((await take()).ok, false);
  assert.ok((await command({ type: "capture:nav", op: "stop" }, "capture:navigated")).ok);
  await waitFor("carga detenida", r => r.phase === "stopped");
  releaseNavigation();
  assert.ok((await command({ type: "capture:nav", op: "reload" }, "capture:navigated")).ok);
  await waitFor("reintento de la dirección detenida", r => r.phase === "ready");
  await nav("/m2-entry");
  await waitFor("shell vacío tras la redirección", r => r.phase === "empty" && !r.usable);
  assert.equal((await take()).ok, false);
  const shell = await openPage(fixture + "/m2-shell.html");
  try {
    assert.equal(await shell.eval("document.body.getBoundingClientRect().width"), 0);
    await shell.eval("document.querySelector('main').textContent = 'Ruta preparada'; true");
    await waitFor("contenido después de hidratar, con SSE abierto", r => r.phase === "ready");
    assert.equal(await shell.eval("window.feed.readyState"), 1);
  } finally { shell.close(); }

  const shellGeneration = parseCaptureReadiness((await lastState())?.readiness)!.generation;
  await nav("/m2-vector.html");
  await waitFor("SVG inline sin texto", r => r.generation > shellGeneration && r.phase === "ready" && r.usable);
  await nav("/m2-missing.html");
  await waitFor("fallo HTTP del documento", r => r.phase === "failed" && r.status === 404);
  assert.equal((await take()).ok, false);
  await nav("/m2-app.html");
  const partial = await waitFor("página con recurso ausente", r => r.phase === "partial" && r.usable && r.failed > 0);
  const page = await openPage(fixture + "/m2-app.html");
  try {
    assert.equal(await page.eval("document.body.getBoundingClientRect().width"), 0);
    assert.ok(await page.eval("document.querySelector('h1').getBoundingClientRect().width > 0"));
    const delayed = await send({ type: "capture:take", operationId: randomUUID(), operationSeq: ++operationSeq, region: "page", delayMs: 3000, expectedGeneration: partial.generation });
    await reply("capture:countdown", delayed.ref);
    await page.eval("history.pushState({}, '', '#segunda')");
    const next = await waitFor("nueva ruta", r => r.generation > partial.generation && r.usable && r.phase === "partial");
    assert.equal((await reply("capture:done", delayed.ref)).m.ok, false);
    assert.equal(await roots(), baseline);
    assert.equal((await take({ expectedGeneration: partial.generation })).ok, false);

    const cancel = await send({ type: "capture:take", operationId: randomUUID(), operationSeq: ++operationSeq, region: "page", delayMs: 3000 });
    await reply("capture:countdown", cancel.ref);
    await send({ type: "capture:cancel", ref: cancel.ref });
    assert.equal((await reply("capture:done", cancel.ref)).m.code, "canceled");
    assert.equal(await roots(), baseline);
    await armCommit();
    const atCommitTake = await send({ type: "capture:take", operationId: randomUUID(), operationSeq: ++operationSeq, region: "page", delayMs: 0, expectedGeneration: next.generation });
    const atCommit = await acceptPartial(atCommitTake.ref);
    await waitCommit();
    await page.eval("history.pushState({}, '', '#tercera')");
    const current = await waitFor("generación nueva antes de confirmar", r => r.generation > next.generation && r.phase === "partial");
    await releaseCommit();
    assert.equal((await reply("capture:done", atCommit.ref)).m.code, "stale");
    assert.equal(await roots(), baseline);
    await armCommit();
    const atCancelTake = await send({ type: "capture:take", operationId: randomUUID(), operationSeq: ++operationSeq, region: "page", delayMs: 0, expectedGeneration: current.generation });
    const atCancel = await acceptPartial(atCancelTake.ref);
    await waitCommit();
    await send({ type: "capture:cancel", ref: atCancel.ref });
    await releaseCommit();
    assert.equal((await reply("capture:done", atCancel.ref)).m.code, "canceled");
    assert.equal(await roots(), baseline);
    await armCommit();
    const reloadTake = await send({ type: "capture:take", operationId: randomUUID(), operationSeq: ++operationSeq, region: "page", delayMs: 0, expectedGeneration: current.generation });
    const reloadCommit = await acceptPartial(reloadTake.ref);
    await waitCommit();
    const sameAddress = await page.eval<string>("location.href");
    assert.ok((await command({ type: "capture:nav", op: "reload" }, "capture:navigated")).ok);
    const reloaded = await waitFor("recarga de la misma dirección", r => r.generation > current.generation && r.phase === "partial");
    assert.equal(await page.eval("location.href"), sameAddress);
    await releaseCommit();
    assert.equal((await reply("capture:done", reloadCommit.ref)).m.code, "stale");
    assert.equal(await roots(), baseline);

    const retryId = randomUUID();
    const seq = ++operationSeq;
    const first = await send({ type: "capture:take", operationId: retryId, operationSeq: seq, region: "page", delayMs: 0, expectedGeneration: reloaded.generation });
    const receipt = (await reply("capture:receipt", first.ref)).m.receipt;
    const accepted = await acceptPartial(first.ref);
    const inserted = (await reply("capture:done", accepted.ref)).m;
    assert.ok(inserted.ok && inserted.id, JSON.stringify(inserted));
    assert.equal((await take({ operationId: retryId, operationSeq: seq })).id, inserted.id);
    await reconnect();
    assert.equal((await command({ type: "capture:recover", operationId: retryId, receipt }, "capture:done")).id, inserted.id);
    assert.equal(await roots(), baseline + 1);
    return { precommitSameUrlReload: true, precommitRouteChange: true, precommitCancel: true, stopped: true, retried: true, hydratedWithOpenStream: true, svgOnly: true, canceled: true, mainStatus: 404, partialFailures: partial.failed, staleInsertions: 0, insertedRoots: 1, receiptRecoveredAfterReconnect: true };
  } finally { page.close(); }
}
