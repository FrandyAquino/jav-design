import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { AssetError } from "../../../src/core/assets/assets.ts";
import { U2NETP } from "../../../src/core/assets/matte.ts";
import type { NodeInput } from "../../../src/core/model/schema.ts";
import type { AssetWorkerRequest, AssetWorkerResponse } from "../../../src/editor/services/assetWorker.ts";
import { createAssetClient, MODEL_PATH, type AssetClientDeps, type AssetWorkerLike } from "../../../src/editor/services/assetClient.ts";

/** PNG mínimo (solo cabecera IHDR: basta para `sniffImage`). */
function png(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  b.set([8, 6, 0, 0, 0], 24);
  return b;
}

class FakeWorker implements AssetWorkerLike {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  posted: AssetWorkerRequest[] = [];
  terminated = false;
  postMessage(msg: AssetWorkerRequest) {
    this.posted.push(msg);
  }
  terminate() {
    this.terminated = true;
  }
  reply(r: AssetWorkerResponse) {
    this.onmessage?.({ data: r });
  }
}

interface Timer { fn: () => void; ms: number; live: boolean }
function harness(o: { model?: Uint8Array | null; headOk?: boolean; fetch?: AssetClientDeps["fetch"] } = {}) {
  const workers: FakeWorker[] = [];
  const timers: Timer[] = [];
  const fetches: { url: string; method?: string }[] = [];
  const deps: AssetClientDeps = {
    makeWorker: () => {
      const w = new FakeWorker();
      workers.push(w);
      return w;
    },
    fetch: o.fetch ?? (async (url, init) => {
      fetches.push({ url, method: init.method });
      if (init.method === "HEAD") return new Response(null, { status: o.headOk === false ? 404 : 200 });
      if (o.model === null) return new Response("no", { status: 404 });
      return new Response((o.model ?? new Uint8Array(10)) as Uint8Array<ArrayBuffer>);
    }),
    setTimeout: (fn, ms) => {
      const t = { fn, ms, live: true };
      timers.push(t);
      return t;
    },
    clearTimeout: (h) => {
      if (h) (h as Timer).live = false;
    },
  };
  const fire = (ms: number) => {
    for (const t of timers.filter((x) => x.live && x.ms === ms)) {
      t.live = false;
      t.fn();
    }
  };
  return { client: createAssetClient(deps), workers, timers, fetches, fire };
}

const flush = () => new Promise((r) => setImmediate(r));
const vecReq = { kind: "vectorize", image: png(10, 10), colors: 4, detail: "medium", smooth: true, name: "Logo" } as const;
const node: NodeInput = { type: "frame", name: "Logo", width: 10, height: 10, children: [] };

test("vectorizar: un worker, ArrayBuffer transferido y resultado; segunda petición a la vez → busy", async () => {
  const h = harness();
  const steps: string[] = [];
  const p = h.client.runAsset(vecReq, { onStep: (s) => steps.push(s) });
  await assert.rejects(h.client.runAsset(vecReq), (e: unknown) => e instanceof AssetError && e.code === "busy");
  await flush();
  assert.equal(h.workers.length, 1);
  const [req] = h.workers[0].posted;
  assert.equal(req.kind, "vectorize");
  assert.ok(req.image instanceof ArrayBuffer);
  h.workers[0].reply({ id: req.id, step: "running" });
  h.workers[0].reply({ id: req.id, ok: true, kind: "vectorize", node: { ...node }, paths: 3, points: 120, trimmed: false });
  const res = await p;
  assert.deepEqual(steps, ["running"]);
  assert.equal(res.kind, "vectorize");
  if (res.kind === "vectorize") assert.equal(res.paths, 3);
  // El worker sigue vivo (60 s de inactividad) y se reutiliza.
  const p2 = h.client.runAsset(vecReq);
  await flush();
  assert.equal(h.workers.length, 1);
  const r2 = h.workers[0].posted[1];
  h.workers[0].reply({ id: r2.id, ok: true, kind: "vectorize", node: { ...node }, paths: 1, points: 4, trimmed: true });
  assert.equal((await p2).kind, "vectorize");
});

test("terminate a los 60 s de trabajo → timeout; el siguiente crea worker nuevo", async () => {
  const h = harness();
  const p = h.client.runAsset(vecReq);
  await flush();
  h.fire(60_000);
  await assert.rejects(p, (e: unknown) => e instanceof AssetError && e.code === "timeout");
  assert.equal(h.workers[0].terminated, true);
  const p2 = h.client.runAsset(vecReq);
  await flush();
  assert.equal(h.workers.length, 2);
  h.workers[1].reply({ id: h.workers[1].posted[0].id, ok: false, code: "badImage" });
  await assert.rejects(p2, (e: unknown) => e instanceof AssetError && e.code === "badImage");
});

test("terminate tras 60 s inactivo", async () => {
  const h = harness();
  const p = h.client.runAsset(vecReq);
  await flush();
  h.workers[0].reply({ id: h.workers[0].posted[0].id, ok: true, kind: "vectorize", node: { ...node }, paths: 1, points: 4, trimmed: false });
  await p;
  assert.equal(h.workers[0].terminated, false);
  assert.ok(h.timers.some((t) => t.live && t.ms === 60_000));
  h.fire(60_000);
  assert.equal(h.workers[0].terminated, true);
});

test("cancelar con la señal mata el worker; códigos desconocidos del worker → badImage", async () => {
  const h = harness();
  const ac = new AbortController();
  const p = h.client.runAsset(vecReq, { signal: ac.signal });
  await flush();
  ac.abort();
  await assert.rejects(p, (e: unknown) => e instanceof AssetError && e.code === "canceled");
  assert.equal(h.workers[0].terminated, true);
  const p2 = h.client.runAsset(vecReq);
  await flush();
  h.workers[1].reply({ id: h.workers[1].posted[0].id, ok: false, code: "auth" });
  await assert.rejects(p2, (e: unknown) => e instanceof AssetError && e.code === "badImage");
});

test("imagen: no imagen → badImage; demasiados píxeles o bytes → tooBig; nada llega al worker", async () => {
  const h = harness();
  await assert.rejects(h.client.runAsset({ ...vecReq, image: new Uint8Array([1, 2, 3]) }), (e: unknown) => e instanceof AssetError && e.code === "badImage");
  await assert.rejects(h.client.runAsset({ ...vecReq, image: png(5000, 5000) }), (e: unknown) => e instanceof AssetError && e.code === "tooBig");
  await assert.rejects(h.client.runAsset({ ...vecReq, image: new Uint8Array(6 * 1024 * 1024) }), (e: unknown) => e instanceof AssetError && e.code === "tooBig");
  assert.equal(h.workers.length, 0);
});

test("quitar fondo: hash del modelo distinto → error model, sin worker", async () => {
  const h = harness({ model: new Uint8Array(U2NETP.bytes) });
  const steps: string[] = [];
  await assert.rejects(
    h.client.runAsset({ kind: "removeBackground", image: png(8, 8) }, { onStep: (s) => steps.push(s) }),
    (e: unknown) => e instanceof AssetError && e.code === "model",
  );
  assert.deepEqual(steps, ["model"]);
  assert.equal(h.workers.length, 0);
  assert.deepEqual(h.fetches, [{ url: MODEL_PATH, method: "GET" }]);
  // Sin modelo en el servidor (404) → model; y se vuelve a intentar en la siguiente.
  const h2 = harness({ model: null });
  await assert.rejects(h2.client.runAsset({ kind: "removeBackground", image: png(8, 8) }), (e: unknown) => e instanceof AssetError && e.code === "model");
  await assert.rejects(h2.client.runAsset({ kind: "removeBackground", image: png(8, 8) }), (e: unknown) => e instanceof AssetError && e.code === "model");
  assert.equal(h2.fetches.length, 2);
});

test("quitar fondo con el modelo bueno: se manda al worker una vez; resultado PNG validado", async (t) => {
  // Bytes falsos con el hash fijado no existen: se sustituye la comprobación con un modelo cuyo hash sí cuadra.
  const fake = new Uint8Array(U2NETP.bytes);
  if (createHash("sha256").update(fake).digest("hex") === U2NETP.sha256) return;
  t.mock.method(crypto.subtle, "digest", async () => Uint8Array.from(U2NETP.sha256.match(/../g)!.map((x) => parseInt(x, 16))).buffer);
  const h = harness({ model: fake });
  const steps: string[] = [];
  const p = h.client.runAsset({ kind: "removeBackground", image: png(8, 8) }, { onStep: (s) => steps.push(s) });
  for (let i = 0; i < 5 && !h.workers.length; i++) await flush();
  const w = h.workers[0];
  const req = w.posted[0];
  assert.equal(req.kind, "removeBackground");
  if (req.kind === "removeBackground") assert.equal(req.model?.byteLength, U2NETP.bytes);
  w.reply({ id: req.id, step: "running" });
  w.reply({ id: req.id, ok: true, kind: "removeBackground", image: png(8, 8).buffer as ArrayBuffer, width: 8, height: 8 });
  const res = await p;
  assert.deepEqual(steps, ["model", "running"]);
  assert.equal(res.kind, "removeBackground");
  // Segunda vez: el worker ya tiene la sesión; ni se descarga ni se manda el modelo.
  const p2 = h.client.runAsset({ kind: "removeBackground", image: png(8, 8) });
  for (let i = 0; i < 5 && w.posted.length < 2; i++) await flush();
  const r2 = w.posted[1];
  if (r2.kind === "removeBackground") assert.equal(r2.model, null);
  w.reply({ id: r2.id, ok: true, kind: "removeBackground", image: new ArrayBuffer(4), width: 1, height: 1 });
  await assert.rejects(p2, (e: unknown) => e instanceof AssetError && e.code === "badImage");
  assert.equal(h.fetches.filter((f) => f.method === "GET").length, 1);
});

test("backgroundModelReady: HEAD al mismo origen, cacheado", async () => {
  const h = harness({ headOk: false });
  assert.equal(await h.client.backgroundModelReady(), false);
  assert.equal(await h.client.backgroundModelReady(), false);
  assert.deepEqual(h.fetches, [{ url: MODEL_PATH, method: "HEAD" }]);
  assert.equal(MODEL_PATH, "/api/models/u2netp.onnx");
  assert.equal(await harness().client.backgroundModelReady(), true);
});

for (const action of ["timeout", "cancel", "dispose"] as const) {
  test(`modelo pendiente: ${action} libera el cliente`, async () => {
    const h = harness({ fetch: () => new Promise(() => {}) });
    const controller = new AbortController();
    const p = h.client.runAsset({ kind: "removeBackground", image: png(10, 10) }, { signal: controller.signal });
    if (action === "timeout") h.fire(60_000);
    else if (action === "cancel") controller.abort();
    else h.client.dispose();
    await assert.rejects(p, (e: unknown) => e instanceof AssetError && e.code === (action === "timeout" ? "timeout" : "canceled"));
    const next = h.client.runAsset(vecReq);
    h.client.dispose();
    await assert.rejects(next, (e: unknown) => e instanceof AssetError && e.code === "canceled");
  });
}
test("modelo sin Content-Length: corta el stream al pasar el tamaño fijado", async () => {
  let canceled = false;
  const h = harness({ fetch: async () => new Response(new ReadableStream({
    start(c) { c.enqueue(new Uint8Array(U2NETP.bytes + 1)); },
    cancel() { canceled = true; },
  })) });
  await assert.rejects(h.client.runAsset({ kind: "removeBackground", image: png(10, 10) }), (e: unknown) => e instanceof AssetError && e.code === "model");
  assert.equal(canceled, true);
  assert.equal(h.workers.length, 0);
});
