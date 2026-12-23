import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatAttachment } from "../../../src/core/agents/chat.ts";
import type { CaptureBlob } from "../../../src/editor/services/screenshot.ts";
import { selectionCaptureTask } from "../../../src/editor/services/selectionCaptureTask.ts";
import { uploadAttachment } from "../../../src/editor/services/net.ts";

const shot: CaptureBlob = { blob: new Blob(["png"], { type: "image/png" }), width: 10, height: 10 };
const attachment: ChatAttachment = { id: "0123456789abcdef0123456789abcdef", name: "seleccion.png", type: "png", width: 10, height: 10, bytes: 3, source: "selection" };

test("una captura que termina después del plazo no inicia una subida tardía", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let finish!: (value: CaptureBlob) => void;
  let observed: AbortSignal | undefined;
  const capture = new Promise<CaptureBlob>(resolve => { finish = resolve; });
  let uploads = 0;
  const result = selectionCaptureTask(signal => { observed = signal; return capture; }, async () => { uploads++; return attachment; }, 4000);
  t.mock.timers.tick(4000);
  assert.equal(await result, null);
  finish(shot);
  await capture;
  await Promise.resolve();
  assert.equal(uploads, 0, "no se sube una captura descartada aunque su implementación no responda al aborto");
  assert.equal(observed?.aborted, true);
});

test("el plazo aborta una subida en curso y no la reintenta", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  let observed: AbortSignal | undefined;
  let started!: () => void;
  const began = new Promise<void>(resolve => { started = resolve; });
  t.mock.method(globalThis, "fetch", ((_input: RequestInfo | URL, init?: RequestInit) => {
    calls++;
    const signal = init?.signal;
    assert.ok(signal);
    observed = signal;
    started();
    return new Promise<Response>((_, reject) => { signal.addEventListener("abort", () => reject(signal.reason), { once: true }); });
  }) as typeof fetch);
  const result = selectionCaptureTask(async () => shot, (value, signal) => uploadAttachment(value.blob, attachment.name, "selection", "png", signal), 4000);
  await began;
  t.mock.timers.tick(4000);
  assert.equal(await result, null);
  assert.equal(observed?.aborted, true);
  t.mock.timers.tick(10000);
  assert.equal(calls, 1);
});

test("una captura que bloquea el hilo no sube al vencer el plazo aunque el timer aún no corra", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let now = 0;
  t.mock.method(performance, "now", () => now);
  let uploads = 0;
  const result = await selectionCaptureTask(async () => { now = 5000; return shot; }, async () => { uploads++; return attachment; }, 4000);
  assert.equal(result, null);
  assert.equal(uploads, 0);
});

test("una captura correcta sube una sola vez y libera su temporizador", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let observed: AbortSignal | undefined;
  let calls = 0;
  const result = await selectionCaptureTask(async signal => { observed = signal; return shot; }, async (value, signal) => {
    calls++;
    assert.equal(value, shot);
    assert.equal(signal, observed);
    return attachment;
  }, 4000);
  assert.equal(result, attachment);
  t.mock.timers.tick(10000);
  assert.equal(calls, 1);
  assert.equal(observed?.aborted, false);
});

test("los errores de captura o subida se propagan y liberan el plazo", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const stage of ["capture", "upload"]) {
    const expected = new Error(stage);
    let observed: AbortSignal | undefined;
    let calls = 0;
    await assert.rejects(selectionCaptureTask(async signal => {
      observed = signal;
      if (stage === "capture") throw expected;
      return shot;
    }, async () => { calls++; throw expected; }, 4000), error => error === expected);
    t.mock.timers.tick(10000);
    assert.equal(observed?.aborted, false);
    assert.equal(calls, stage === "upload" ? 1 : 0);
  }
});

test("abortar por cambio de contexto corta el trabajo antes, durante y después del raster sin reintento", async () => {
  for (const stage of ["before", "capture", "encode", "upload"]) {
    const context = new AbortController();
    if (stage === "before") context.abort();
    let captures = 0, uploads = 0;
    const result = await selectionCaptureTask(async signal => {
      captures++;
      if (stage === "capture") {
        context.abort();
        assert.ok(signal.aborted);
        return new Promise(() => {});
      }
      if (stage === "encode") context.abort();
      return shot;
    }, async (_, signal) => {
      uploads++;
      context.abort();
      assert.ok(signal.aborted);
      return attachment;
    }, 4000, context.signal);
    assert.equal(result, null);
    assert.equal(captures, stage === "before" ? 0 : 1);
    assert.equal(uploads, stage === "upload" ? 1 : 0);
  }
});
