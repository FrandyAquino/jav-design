import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { createDesignContext, DESIGN_CLI } from "../../../src/server/api/designContext.ts";
import { handoffSource } from "../../../src/server/api/designPayload.ts";
import { createGuards } from "../../../src/server/api/guards.ts";
import { createDocLocks } from "../../../src/server/api/docLocks.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { materializeAssets } from "../../../src/server/cli/handoffAssets.ts";
import { sha256 } from "../../../src/server/cli/files.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";

/** PNG 1×1 válido y distinto por índice. */
function png(i: number) {
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const b of buf) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  const pixel = deflateSync(Buffer.from([0, i & 255, (i >> 8) & 255, 7]));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", pixel),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

async function setup(t: { after: (fn: () => Promise<void>) => void }, count: number, clock?: Parameters<typeof createDesignContext>[0]["clock"]) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "jav-design-assets-")));
  const out = join(dir, "proyecto");
  const store = new DocStore(join(dir, "docs"));
  t.after(async () => {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  });
  await store.init();
  await store.activate(await store.create("Recursos", "blank"));
  const view = { windowId: "w", generation: 1, docId: store.active, pageId: store.activePage(), selection: [] as string[], home: false };
  let consents = 0;
  const bridge: EditorBridge = {
    connected: () => true,
    views: () => [view],
    request: async (type) => {
      if (type !== "handoff:consent") throw Error("sin captura");
      consents++;
      return true;
    },
  };
  const rpc = createRpc(store, bridge, new AttachmentStore(dir));
  const children = Array.from({ length: count }, (_, i) => ({
    id: "img" + i,
    type: "image" as const,
    width: 10,
    height: 10,
    src: "data:image/png;base64," + png(i).toString("base64"),
  }));
  await rpc.batch!({ ops: [{ op: "insert", node: { id: "screen", type: "frame", width: 320, height: 640, children } }] });
  let prepared = 0;
  const get = createDesignContext({
    store,
    bridge,
    guards: createGuards(store),
    options: {},
    exclusive: createDocLocks(),
    icons: async () => undefined,
    prepare: (...args) => {
      prepared++;
      return handoffSource(...args);
    },
    ...(clock ? { clock } : {}),
  });
  t.after(async () => get.dispose());
  await (await import("node:fs/promises")).mkdir(out);
  return { store, rpc, get, out, prepared: () => prepared, consents: () => consents };
}

for (const count of [6, 24, 48]) {
  test(`exportar ${count} recursos prepara el frame una sola vez y conserva nombres y huellas (#38)`, async (t) => {
    const { get, out, prepared, consents } = await setup(t, count);
    const context = (await get({ id: "screen", capture: false })) as { contextId: string; assets: { name: string; sha256: string }[] };
    assert.equal(context.assets.length, count);
    const before = prepared();
    const reader = { call: (_m: string, p: Record<string, unknown>) => get({ ...p, [DESIGN_CLI]: true }) };
    const report = await materializeAssets(reader, context.contextId, context.assets, out, "assets");
    assert.equal(prepared() - before, 1);
    assert.equal(consents(), 1);
    assert.deepEqual(report.files, context.assets);
    assert.deepEqual((await readdir(join(out, "assets"))).sort(), context.assets.map((a) => a.name).sort());
    for (const asset of context.assets) assert.equal(sha256(await readFile(join(out, "assets", asset.name))), asset.sha256);
  });
}

test("una edición durante la entrega de recursos la invalida (#38)", async (t) => {
  const { get, rpc, out } = await setup(t, 6);
  const context = (await get({ id: "screen", capture: false })) as { contextId: string; assets: unknown[] };
  let calls = 0;
  const reader = {
    call: async (_m: string, p: Record<string, unknown>) => {
      if (p.assetId && ++calls === 3) await rpc.batch!({ ops: [{ op: "update", id: "img0", props: { width: 12 } }] });
      return get({ ...p, [DESIGN_CLI]: true });
    },
  };
  await assert.rejects(materializeAssets(reader, context.contextId, context.assets, out, "assets"), /cambió|caducó/);
  assert.deepEqual(await readdir(out), []);
});

test("los recursos preparados caducan con un temporizador, sin esperar otra petición (#38)", async (t) => {
  let now = 1_000;
  const timers: { fn: () => void; at: number; unref: boolean; cleared: boolean }[] = [];
  const clock = {
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => {
      const timer = { fn, at: now + ms, unref: false, cleared: false };
      timers.push(timer);
      return { unref: () => { timer.unref = true; }, timer };
    },
    clearTimeout: (handle: unknown) => { (handle as { timer: { cleared: boolean } }).timer.cleared = true; },
  };
  const { get, out } = await setup(t, 6, clock);
  const context = (await get({ id: "screen", capture: false })) as { contextId: string; assets: { id: string }[] };
  await get({ contextId: context.contextId, assetId: context.assets[0]!.id, destination: join(out, "assets"), [DESIGN_CLI]: true });
  assert.deepEqual(get.held(), { tickets: 1, pages: get.held().pages, assets: true });
  const live = timers.filter(x => !x.cleared);
  assert.ok(live.length >= 1 && live.every(x => x.unref), "temporizador sin retener el proceso");
  now = Math.max(...live.map(x => x.at));
  for (const x of live) if (!x.cleared) x.fn();
  assert.deepEqual(get.held(), { tickets: 0, pages: 0, assets: false });
  assert.equal(timers.filter(x => !x.cleared && x.at > now).length, 0, "sin nada vivo no queda temporizador");
});

test("al cerrar, el contexto suelta los recursos y cancela su temporizador (#38)", async (t) => {
  const handles: { cleared: boolean }[] = [];
  const clock = {
    now: () => Date.now(),
    setTimeout: () => { const h = { cleared: false, unref: () => {} }; handles.push(h); return h; },
    clearTimeout: (h: unknown) => { (h as { cleared: boolean }).cleared = true; },
  };
  const { get } = await setup(t, 2, clock);
  await get({ id: "screen", capture: false });
  assert.ok(handles.some(h => !h.cleared));
  get.dispose();
  assert.ok(handles.every(h => h.cleared));
  assert.deepEqual(get.held(), { tickets: 0, pages: 0, assets: false });
});

test("disposeRpc suelta los contextos de diseño del RPC (#38)", async (t) => {
  const { rpc } = await setup(t, 1);
  const { disposeRpc } = await import("../../../src/server/api/rpc.ts");
  const held = (rpc.getDesignContext as unknown as { held: () => { tickets: number } }).held;
  await rpc.getDesignContext!({ id: "screen", capture: false });
  assert.equal(held().tickets, 1);
  disposeRpc(rpc);
  assert.equal(held().tickets, 0);
});

test("tras cerrar, una consulta nueva se rechaza y no retiene nada (#38)", async (t) => {
  const { get } = await setup(t, 1);
  get.dispose();
  await assert.rejects(get({ id: "screen", capture: false }), /cerr/i);
  assert.deepEqual(get.held(), { tickets: 0, pages: 0, assets: false });
});

test("una consulta en curso al cerrar no vuelve a guardar tickets ni programa temporizador (#38)", async (t) => {
  const handles: { cleared: boolean }[] = [];
  const clock = {
    now: () => Date.now(),
    setTimeout: () => { const h = { cleared: false, unref: () => {} }; handles.push(h); return h; },
    clearTimeout: (h: unknown) => { (h as { cleared: boolean }).cleared = true; },
  };
  const { get } = await setup(t, 1, clock);
  const pending = get({ id: "screen", capture: false });
  get.dispose();
  await assert.rejects(pending, /cerr/i);
  assert.deepEqual(get.held(), { tickets: 0, pages: 0, assets: false });
  assert.ok(handles.every(h => h.cleared), "sin temporizador vivo");
});
