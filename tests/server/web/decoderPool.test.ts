import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { Worker, type WorkerOptions } from "node:worker_threads";
import { SNAPSHOT_LIMITS } from "../../../src/core/web/snapshot/snapshotTypes.ts";
import { parseWebTree } from "../../../src/core/web/webTree.ts";
import {
  createDecoderPool,
  DECODER_RESOURCE_LIMITS,
  DecoderError,
  type DecoderPoolOptions,
  decoderWorkerUrl,
  type SnapshotDecodeOptions,
} from "../../../src/server/web/decoderPool.ts";
import { SNAPSHOT_WORKER_TAG } from "../../../src/server/web/snapshotWorker.ts";

const ROOT = resolve(import.meta.dirname, "../../..");
const OPTS: SnapshotDecodeOptions = { viewport: { w: 1440, h: 900 }, maxPageHeight: 20_000 };
const snapshotBytes = () => new TextEncoder().encode('{"documents":[],"strings":[]}');

/**
 * Hilos falsos (`eval`, CommonJS): misma forma de protocolo que `snapshotWorker.ts` con el comportamiento que pide
 * cada prueba. El pool les pone sus opciones de siempre (`env`, `resourceLimits`, `workerData`).
 */
const FAKE = {
  /** Responde como el hilo real con un decodificador trivial. */
  echo: `const { parentPort } = require("node:worker_threads");
    parentPort.on("message", (m) => {
      if (m.type === "decode") parentPort.postMessage({ type: "plan", targets: { svg: [5, 5, 6], topLayer: [] }, size: m.bytes.byteLength });
      else parentPort.postMessage({ type: "tree", json: JSON.stringify({ v: 2, helper: m.json }) });
    });`,
  /** Trabajo que no acaba nunca. */
  slow: `const { parentPort } = require("node:worker_threads");
    parentPort.on("message", () => { for (;;) {} });`,
  /** Revienta la memoria al recibir el snapshot. */
  oom: `const { parentPort } = require("node:worker_threads");
    parentPort.on("message", () => { const a = []; for (;;) a.push(new Array(1e5).fill({ x: a.length })); });`,
  /** Falla al cargar (como el hilo real sin decodificador). */
  broken: `throw new Error("no arranca");`,
  /** Responde con un código del catálogo. */
  empty: `const { parentPort } = require("node:worker_threads");
    parentPort.on("message", () => parentPort.postMessage({ type: "error", code: "empty" }));`,
  /** Responde con algo fuera del protocolo. */
  garbage: `const { parentPort } = require("node:worker_threads");
    parentPort.on("message", () => parentPort.postMessage({ type: "plan", targets: "CANARIO-066" }.targets));`,
  /** Escribe en consola (debe descartarse) y devuelve un árbol demasiado grande. */
  huge: `const { parentPort } = require("node:worker_threads");
    parentPort.on("message", (m) => {
      console.log("CANARIO-066");
      if (m.type === "decode") parentPort.postMessage({ type: "plan", targets: { svg: [], topLayer: [] } });
      else parentPort.postMessage({ type: "tree", json: "x".repeat(${SNAPSHOT_LIMITS.maxTreeChars + 1}) });
    });`,
};

interface Spawned {
  options: WorkerOptions[];
  workers: Worker[];
  exited: Promise<number>[];
}

/** Pool con un hilo falso; registra opciones, hilos y su salida. */
function fakePool(source: string, over: DecoderPoolOptions = {}): DecoderPoolOptions & Spawned {
  const spawned: Spawned = { options: [], workers: [], exited: [] };
  return {
    ...spawned,
    ...over,
    spawn(options) {
      spawned.options.push(options);
      const w = new Worker(source, { ...options, eval: true });
      spawned.workers.push(w);
      spawned.exited.push(new Promise((r) => w.once("exit", r)));
      return w;
    },
  };
}

async function reasonOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    assert.ok(err instanceof DecoderError, `se esperaba DecoderError: ${String(err)}`);
    assert.doesNotMatch(err.message, /CANARIO/);
    return err.reason;
  }
  assert.fail("debía fallar");
}

test("camino feliz: plan con objetivos limpios, árbol y el hilo termina siempre", async () => {
  const f = fakePool(FAKE.echo);
  const job = createDecoderPool(f).start();
  assert.equal(await job.ready, true);
  assert.ok(job.startupMs !== null && job.startupMs >= 0);
  assert.deepEqual(await job.plan(snapshotBytes(), OPTS), { svg: [5, 6], topLayer: [], select: [] });
  assert.equal(await job.tree('{"v":1}'), JSON.stringify({ v: 2, helper: '{"v":1}' }));
  assert.equal(job.closed, true);
  await f.exited[0];
  // Fuera de orden después de terminar: no hay hilo que lo reciba.
  await assert.rejects(job.tree("{}"));
});

test("el hilo arranca con env vacío, resourceLimits de la spec, la marca y la salida estándar capturada", async () => {
  // Empaquetado (`.mjs`): entorno vacío del todo.
  const packed = fakePool(FAKE.echo);
  const packedJob = createDecoderPool({ ...packed, workerUrl: new URL("file:///app/server/webSnapshotWorker.mjs") }).start();
  await packedJob.ready;
  assert.deepEqual(packed.options[0]!.env, {});
  await packedJob.close();
  await packed.exited[0];
  // Desde el código fuente (tsx): solo TSX_DISABLE_CACHE, para que tsx no escriba en /tmp (sandbox de la fábrica).
  const f = fakePool(FAKE.echo);
  const job = createDecoderPool(f).start();
  await job.ready;
  const o = f.options[0]!;
  assert.deepEqual(o.env, { TSX_DISABLE_CACHE: "1" });
  assert.deepEqual(o.resourceLimits, { maxOldGenerationSizeMb: 512, maxYoungGenerationSizeMb: 64, stackSizeMb: 4 });
  assert.deepEqual(o.resourceLimits, { ...DECODER_RESOURCE_LIMITS });
  assert.equal(o.workerData, SNAPSHOT_WORKER_TAG);
  assert.equal(o.stdout, true);
  assert.equal(o.stderr, true);
  await job.close();
  await f.exited[0];
});

test("bytes transferidos: el ArrayBuffer del llamador queda desprendido; una vista parcial se copia", async () => {
  const job = createDecoderPool(fakePool(FAKE.echo)).start();
  const bytes = snapshotBytes();
  const buffer = bytes.buffer;
  assert.ok(buffer.byteLength > 0);
  await job.plan(bytes, OPTS);
  assert.equal(buffer.byteLength, 0, "transferido sin copia");
  await job.close();

  // Vista parcial de un búfer mayor (p. ej. el pool de Buffer): se copia solo la vista y el original sigue intacto.
  const job2 = createDecoderPool(fakePool(FAKE.echo)).start();
  const big = new Uint8Array(64);
  const view = big.subarray(8, 16);
  await job2.plan(view, OPTS);
  assert.equal(big.buffer.byteLength, 64);
  await job2.close();
});

test("trabajo lento → workerTimeout y terminate", async () => {
  const f = fakePool(FAKE.slow, { timeoutMs: 200 });
  const job = createDecoderPool(f).start();
  const t0 = performance.now();
  assert.equal(await reasonOf(job.plan(snapshotBytes(), OPTS)), "workerTimeout");
  const ms = performance.now() - t0;
  assert.ok(ms >= 190 && ms < 3000, `tardó ${ms} ms`);
  assert.equal(typeof (await f.exited[0]), "number");
  assert.equal(job.closed, true);
});

test("el reloj suma el trabajo de plan y de tree (5 s por captura, no por mensaje)", async () => {
  // Plan inmediato; el árbol se cuelga: el resto del presupuesto lo corta.
  const src = `const { parentPort } = require("node:worker_threads");
    parentPort.on("message", (m) => {
      if (m.type === "decode") { const t = Date.now(); while (Date.now() - t < 150) {} parentPort.postMessage({ type: "plan", targets: { svg: [], topLayer: [] } }); }
      else for (;;) {}
    });`;
  const f = fakePool(src, { timeoutMs: 300 });
  const job = createDecoderPool(f).start();
  await job.plan(snapshotBytes(), OPTS);
  // La espera del ayudante (fuera del hilo) no gasta presupuesto.
  await new Promise((r) => setTimeout(r, 400));
  const t0 = performance.now();
  assert.equal(await reasonOf(job.tree("{}")), "workerTimeout");
  const ms = performance.now() - t0;
  assert.ok(ms < 290, `el árbol tuvo solo el presupuesto restante (${ms} ms)`);
  await f.exited[0];
});

test("revienta la memoria → workerMemory", async () => {
  const f = fakePool(FAKE.oom, { resourceLimits: { maxOldGenerationSizeMb: 16, maxYoungGenerationSizeMb: 4, stackSizeMb: 4 } });
  const job = createDecoderPool(f).start();
  assert.equal(await reasonOf(job.plan(snapshotBytes(), OPTS)), "workerMemory");
  await f.exited[0];
});

test("no arranca → workerUnavailable (falla al cargar, spawn lanza, archivo ausente, arranque colgado)", async () => {
  const f = fakePool(FAKE.broken);
  const job = createDecoderPool(f).start();
  assert.equal(await reasonOf(job.plan(snapshotBytes(), OPTS)), "workerUnavailable");
  await f.exited[0];

  const throwing = createDecoderPool({ spawn: () => { throw new Error("sin hilos"); } }).start();
  assert.equal(await throwing.ready, false);
  assert.equal(await reasonOf(throwing.plan(snapshotBytes(), OPTS)), "workerUnavailable");

  const missing = createDecoderPool({ workerUrl: pathToFileURL(join(ROOT, "build", "no-existe", "webSnapshotWorker.mjs")) }).start();
  assert.equal(await reasonOf(missing.plan(snapshotBytes(), OPTS)), "workerUnavailable");

  // Un hilo que nunca anuncia `online`: a los `startMs`, `workerUnavailable` y terminado.
  let silent: Worker | null = null;
  const muted = (o: WorkerOptions): Worker => {
    const w = new Worker(FAKE.echo, { ...o, eval: true });
    const on = w.on.bind(w) as (event: string, listener: (...args: unknown[]) => void) => Worker;
    w.on = ((event: string, listener: (...args: unknown[]) => void) => (event === "online" ? w : on(event, listener))) as Worker["on"];
    return (silent = w);
  };
  const hung = createDecoderPool({ startMs: 50, spawn: muted }).start();
  const exited = new Promise((r) => silent!.once("exit", r));
  assert.equal(await hung.ready, false);
  assert.equal(await reasonOf(hung.plan(snapshotBytes(), OPTS)), "workerUnavailable");
  await exited;
});

test("cancelar con AbortSignal mata el hilo y rechaza con el motivo de la cancelación", async () => {
  const f = fakePool(FAKE.slow);
  const ctrl = new AbortController();
  const job = createDecoderPool(f).start(ctrl.signal);
  const pending = job.plan(snapshotBytes(), OPTS);
  await job.ready;
  ctrl.abort(new Error("cancelado por la persona"));
  await assert.rejects(pending, /cancelado por la persona/);
  assert.equal(typeof (await f.exited[0]), "number");
  assert.equal(job.closed, true);

  // Ya cancelado antes de empezar: ni siquiera se crea el hilo.
  const g = fakePool(FAKE.echo);
  const done = new AbortController();
  done.abort();
  const job2 = createDecoderPool(g).start(done.signal);
  assert.equal(g.workers.length, 0);
  await assert.rejects(job2.plan(snapshotBytes(), OPTS), { name: "AbortError" });
});

test("códigos del hilo → motivos de reserva; respuestas fuera de protocolo → contract; árbol > 4 MB → tooBig", async () => {
  assert.equal(await reasonOf(createDecoderPool(fakePool(FAKE.empty)).start().plan(snapshotBytes(), OPTS)), "treeInvalid");
  assert.equal(await reasonOf(createDecoderPool(fakePool(FAKE.garbage)).start().plan(snapshotBytes(), OPTS)), "contract");
  const f = fakePool(FAKE.huge);
  const job = createDecoderPool(f).start();
  await job.plan(snapshotBytes(), OPTS);
  assert.equal(await reasonOf(job.tree("{}")), "tooBig");
  await f.exited[0];
});

test("topes antes de enviar: snapshot > 32 MB y ayudante > 4 MB no llegan al hilo", async () => {
  const job = createDecoderPool(fakePool(FAKE.echo)).start();
  assert.equal(await reasonOf(job.plan(new Uint8Array(SNAPSHOT_LIMITS.maxBytes + 1), OPTS)), "tooBig");
  assert.equal(job.closed, true);
  const job2 = createDecoderPool(fakePool(FAKE.echo)).start();
  await job2.plan(snapshotBytes(), OPTS);
  assert.equal(await reasonOf(job2.tree("x".repeat(SNAPSHOT_LIMITS.maxHelperChars + 1))), "tooBig");
});

test("ruta del hilo: snapshotWorker.ts en código fuente, webSnapshotWorker.mjs junto a server.mjs empaquetado", () => {
  assert.equal(decoderWorkerUrl("file:///repo/src/server/web/decoderPool.ts").href, "file:///repo/src/server/web/snapshotWorker.ts");
  assert.equal(decoderWorkerUrl("file:///app/server/server.mjs").href, "file:///app/server/webSnapshotWorker.mjs");
  assert.ok(existsSync(decoderWorkerUrl()), "el archivo del hilo existe en el código fuente");
});

test("el hilo real arranca con tsx (arranque en frío medido) y responde con códigos", async (t) => {
  const samples: number[] = [];
  const evalMs: number[] = [];
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    const job = createDecoderPool().start();
    assert.equal(await job.ready, true);
    samples.push(job.startupMs!);
    // Hasta que el módulo terminó de evaluarse y respondió: un snapshot sin documentos es `contract` del lector.
    assert.equal(await reasonOf(job.plan(snapshotBytes(), OPTS)), "contract");
    evalMs.push(performance.now() - t0);
    assert.equal(job.closed, true);
  }
  const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
  t.diagnostic(`arranque en frío (tsx): online mediana ${med(samples).toFixed(1)} ms; hasta respuesta mediana ${med(evalMs).toFixed(1)} ms (n=5)`);
});

test("el hilo real decodifica un snapshot grabado: plan, ayudante y WebTree v2 que pasa parseWebTree", async () => {
  const rec = JSON.parse(readFileSync(join(ROOT, "tests/fixtures/web-capture/snapshots/dialogo.json"), "utf8")) as {
    meta: { viewport: { w: number; h: number } };
    snapshot: unknown;
    helper: unknown;
  };
  const job = createDecoderPool().start();
  const bytes = new TextEncoder().encode(JSON.stringify(rec.snapshot));
  const plan = await job.plan(bytes, { viewport: rec.meta.viewport, maxPageHeight: 20_000 });
  assert.equal(bytes.buffer.byteLength, 0, "bytes transferidos");
  assert.ok(Array.isArray(plan.svg) && Array.isArray(plan.topLayer));
  const helper = typeof rec.helper === "string" ? rec.helper : JSON.stringify(rec.helper);
  const json = await job.tree(helper);
  assert.ok(json.length <= SNAPSHOT_LIMITS.maxTreeChars);
  const tree = parseWebTree(json);
  assert.equal(tree.v, 2);
  assert.equal(job.closed, true);
});

test("close() espera a que el hilo haya parado (también tras un fallo), no solo a pedir terminate", async () => {
  // Hilo ocupado en un bucle: tras `workerTimeout`, `close()` no resuelve hasta su `exit`.
  const f = fakePool(FAKE.slow, { timeoutMs: 100 });
  const job = createDecoderPool(f).start();
  let exitedAt = 0;
  f.workers[0]!.once("exit", () => (exitedAt = performance.now()));
  assert.equal(await reasonOf(job.plan(snapshotBytes(), OPTS)), "workerTimeout");
  await job.close();
  const closedAt = performance.now();
  assert.ok(exitedAt > 0 && exitedAt <= closedAt, "el hilo ya salió cuando close() resuelve");

  // Cerrar a mitad de trabajo: lo pendiente rechaza y close() resuelve con el hilo ya parado.
  const g = fakePool(FAKE.slow);
  const busy = createDecoderPool(g).start();
  const reason = reasonOf(busy.plan(snapshotBytes(), OPTS));
  await busy.ready;
  let gone = false;
  g.workers[0]!.once("exit", () => (gone = true));
  await busy.close();
  assert.equal(gone, true);
  assert.equal(await reason, "workerUnavailable");
});
