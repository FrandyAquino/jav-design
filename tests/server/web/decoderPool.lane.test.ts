import assert from "node:assert/strict";
import { test } from "node:test";
import { Worker, type WorkerOptions } from "node:worker_threads";
import { SNAPSHOT_LIMITS, SNAPSHOT_LIMITS_LANE, snapshotTreeChars, type SnapshotView } from "../../../src/core/web/snapshot/snapshotTypes.ts";
import { WEB_LIMITS, WEB_LIMITS_LANE } from "../../../src/core/web/webTree.ts";
import { createDecoderPool, DecoderError, type DecoderPoolOptions, type SnapshotDecodeOptions } from "../../../src/server/web/decoderPool.ts";
import { createDecoderSession, type SnapshotDecoder } from "../../../src/server/web/snapshotWorker.ts";

// Spec 066 · D7, F3-T6 (C4): la salida del worker admite 16 MiB solo con el carril (`lane: true`); sin él, 4 MiB
// como siempre. Hilos falsos (`eval`) y sesión pura: sin Chrome.

const OPTS: SnapshotDecodeOptions = { viewport: { w: 1440, h: 900 }, maxPageHeight: 20_000 };
const LANE: SnapshotDecodeOptions = { ...OPTS, lane: true };
const snapshotBytes = () => new TextEncoder().encode('{"documents":[],"strings":[]}');

/** Hilo falso: responde al ayudante con un árbol de tantos caracteres como diga el JSON del ayudante. */
const SIZED = `const { parentPort } = require("node:worker_threads");
  parentPort.on("message", (m) => {
    if (m.type === "decode") parentPort.postMessage({ type: "plan", targets: { svg: [], topLayer: [] } });
    else parentPort.postMessage({ type: "tree", json: "x".repeat(Number(m.json)) });
  });`;

function fakePool(): DecoderPoolOptions & { exited: Promise<number>[] } {
  const exited: Promise<number>[] = [];
  return {
    exited,
    spawn(options: WorkerOptions) {
      const w = new Worker(SIZED, { ...options, eval: true });
      exited.push(new Promise((r) => w.once("exit", r)));
      return w;
    },
  };
}

async function treeOf(opts: SnapshotDecodeOptions, size: number): Promise<string> {
  const f = fakePool();
  const job = createDecoderPool(f).start();
  try {
    await job.plan(snapshotBytes(), opts);
    try {
      return (await job.tree(String(size))).length === size ? "ok" : "corto";
    } catch (e) {
      return e instanceof DecoderError ? e.reason : "otro";
    }
  } finally {
    await job.close();
    await Promise.all(f.exited);
  }
}

test("topes: los de siempre fuera del carril (C4, 4 MB), 16 MiB con él", () => {
  assert.equal(SNAPSHOT_LIMITS.maxTreeChars, WEB_LIMITS.maxJsonChars);
  assert.equal(SNAPSHOT_LIMITS_LANE.maxTreeChars, 16 * 1024 * 1024);
  assert.equal(SNAPSHOT_LIMITS_LANE.maxVisited, WEB_LIMITS_LANE.maxVisited);
  assert.equal(snapshotTreeChars(undefined), SNAPSHOT_LIMITS.maxTreeChars);
  assert.equal(snapshotTreeChars(false), SNAPSHOT_LIMITS.maxTreeChars);
  assert.equal(snapshotTreeChars(true), SNAPSHOT_LIMITS_LANE.maxTreeChars);
});

test("pool: > 4 MiB sin carril → tooBig; con carril pasa; > 16 MiB con carril → tooBig", async () => {
  assert.equal(await treeOf(OPTS, SNAPSHOT_LIMITS.maxTreeChars + 1), "tooBig");
  assert.equal(await treeOf(LANE, SNAPSHOT_LIMITS.maxTreeChars + 1), "ok");
  assert.equal(await treeOf(LANE, SNAPSHOT_LIMITS_LANE.maxTreeChars + 1), "tooBig");
});

const FAKE_VIEW = { documents: [], stats: { strings: 0, nodes: 0, layouts: 0, textBoxes: 0, dropped: 0 } } as SnapshotView;
const bytes = () => new TextEncoder().encode("{}").buffer as ArrayBuffer;

function session(size: number) {
  const seen: SnapshotDecodeOptions[] = [];
  const decoder: SnapshotDecoder = (_view, opts) => {
    seen.push(opts);
    return { plan: { svg: [], topLayer: [] }, finish: () => "x".repeat(size) };
  };
  return { s: createDecoderSession({ decoder, read: () => FAKE_VIEW }), seen };
}

test("hilo: lane solo `true` (otra cosa → contract); el tope de salida sigue a lo pedido en `decode`", () => {
  const off = session(SNAPSHOT_LIMITS.maxTreeChars + 1);
  off.s.handle({ type: "decode", bytes: bytes(), opts: OPTS });
  assert.equal(off.seen[0]!.lane, undefined);
  assert.deepEqual(off.s.handle({ type: "helper", json: "{}" }), { type: "error", code: "tooBig" });

  const on = session(SNAPSHOT_LIMITS.maxTreeChars + 1);
  on.s.handle({ type: "decode", bytes: bytes(), opts: LANE });
  assert.equal(on.seen[0]!.lane, true);
  assert.equal(on.s.handle({ type: "helper", json: "{}" }).type, "tree");

  const big = session(SNAPSHOT_LIMITS_LANE.maxTreeChars + 1);
  big.s.handle({ type: "decode", bytes: bytes(), opts: LANE });
  assert.deepEqual(big.s.handle({ type: "helper", json: "{}" }), { type: "error", code: "tooBig" });

  for (const bad of [false, "true", 1, null]) {
    const x = session(10);
    assert.deepEqual(x.s.handle({ type: "decode", bytes: bytes(), opts: { ...OPTS, lane: bad } }), { type: "error", code: "contract" }, String(bad));
  }
});
