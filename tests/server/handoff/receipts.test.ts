import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { createDesignContext, DESIGN_CLI } from "../../../src/server/api/designContext.ts";
import { createGuards } from "../../../src/server/api/guards.ts";
import { createDocLocks } from "../../../src/server/api/docLocks.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { createReceiptStore } from "../../../src/server/handoff/receiptStore.ts";
import { createHandoffMessages } from "../../../src/server/editor/handoffMessages.ts";
import { receiptOf } from "../../../src/server/cli/handoff.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import type { HandoffStatus } from "../../../src/core/handoff/receipts.ts";
import type { DesignComparison } from "../../../src/server/cli/compareDesign.ts";

function png(width: number, height: number) {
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
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 4 + 1) * height);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

const IMAGE = png(40, 20).toString("base64");
const REF_SHA = createHash("sha256").update(Buffer.from(IMAGE, "base64")).digest("hex");
const ACTUAL = "b".repeat(64);

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "jav-receipts-")));
  const store = new DocStore(join(dir, "docs"));
  t.after(async () => { await store.flush(); await rm(dir, { recursive: true, force: true }); });
  await store.init();
  await store.activate(await store.create("Recibos", "blank"));
  const view = { windowId: "w", generation: 1, docId: store.active, pageId: store.activePage(), selection: [] as string[], home: false };
  let windows = [view];
  let consent = true;
  let now = 1_000_000;
  const bridge: EditorBridge = {
    connected: () => true,
    views: () => windows,
    request: async (type, payload) => {
      if (type === "handoff:consent") return consent;
      if (type === "screenshot")
        return { data: IMAGE, mimeType: "image/png", width: 40, height: 20, scale: 1, revision: payload.revision, documentHash: payload.documentHash };
      throw Error("inesperado");
    },
  };
  const rpc = createRpc(store, bridge, new AttachmentStore(dir));
  await rpc.batch!({ ops: [{ op: "insert", node: { id: "card", type: "frame", name: "Ficha", width: 40, height: 20 } }] });
  const notices: string[] = [];
  const receipts = createReceiptStore({ dir: join(dir, "private", "handoff-receipts"), now: () => now });
  const get = createDesignContext({
    store, bridge, guards: createGuards(store), options: { isChatAgent: (a) => a === "Chat" }, exclusive: createDocLocks(),
    icons: async () => undefined, receipts, onHandoff: (id) => notices.push(id),
    clock: { now: () => now, setTimeout: () => 0, clearTimeout: () => {} },
  });
  t.after(async () => get.dispose());
  const replies: Record<string, unknown>[] = [];
  const ws = { OPEN: 1, readyState: 1, send: (data: string) => replies.push(JSON.parse(data)) } as never;
  const messages = createHandoffMessages({ store, receipts, contexts: get.contextsFor, changed: (id) => notices.push(id) });
  const editor = async (msg: Record<string, unknown>) => {
    await messages(ws, { ref: "r", docId: store.active, frameId: "card", ...msg });
    return replies.pop() as { ok: boolean; error?: string; result?: HandoffStatus };
  };
  const cli = (p: Record<string, unknown>) => get({ ...p, [DESIGN_CLI]: true });
  const receipt = (extra: Record<string, unknown> = {}) => ({
    status: "match", viewportWidth: 40, referenceSha256: REF_SHA, actualSha256: ACTUAL, score: 1, ...extra,
  });
  return {
    dir, store, rpc, get, cli, editor, receipt, notices, receipts,
    setConsent: (v: boolean) => { consent = v; }, setWindows: (w: typeof windows) => { windows = w; }, view,
    advance: (ms: number) => { now += ms; },
  };
}

async function context(s: Awaited<ReturnType<typeof setup>>) {
  return ((await s.get({ id: "card", capture: false })) as { contextId: string }).contextId;
}

test("recibo: solo la utilidad local con referencia autorizada registra una comparación", async (t) => {
  const s = await setup(t);
  const contextId = await context(s);
  await assert.rejects(s.get({ contextId, receipt: s.receipt() }), /utilidad de exportación local/);
  await assert.rejects(s.cli({ contextId: "00000000-0000-4000-8000-000000000000", receipt: s.receipt() }), /contexto/);
  await assert.rejects(s.cli({ contextId, receipt: s.receipt() }), /referencia autorizada/);
  s.setConsent(false);
  await assert.rejects(s.cli({ contextId, reference: true, viewportWidth: 40 }), /no autorizó/);
  s.setConsent(true);
  await s.cli({ contextId, reference: true, viewportWidth: 40 });
  await assert.rejects(s.cli({ contextId, receipt: s.receipt({ referenceSha256: "c".repeat(64) }) }), /referencia autorizada/);
  await assert.rejects(s.cli({ contextId, receipt: s.receipt({ viewportWidth: 41 }) }), /referencia autorizada/);
  await assert.rejects(s.cli({ contextId, receipt: s.receipt({ failedRegions: ["otra"] }) }), /no se midieron/);
  await assert.rejects(s.cli({ contextId, receipt: { ...s.receipt(), path: "/tmp/x" } }), /inválidos/);
  await assert.rejects(s.cli({ contextId, agent: "Chat", receipt: s.receipt() }), /contexto|local/);
  const saved = (await s.cli({ contextId, receipt: s.receipt() })) as { status: string; receiptId: string };
  assert.equal(saved.status, "recorded");
  // Contexto, referencia y recibo avisan sin contenido: solo el id del documento.
  assert.deepEqual(s.notices, [s.store.active, s.store.active, s.store.active]);
  const status = (await s.editor({ type: "handoff:status" })).result!;
  assert.equal(status.receipts.length, 1);
  assert.equal(status.receipts[0]!.current, true);
  assert.equal(status.receipts[0]!.artifact, ACTUAL);
  assert.equal(status.contexts[0]!.referenceGranted, true);
  assert.equal("contextId" in status.contexts[0]!, false);
  // El archivo privado no guarda rutas ni contenido y no es legible por otros.
  const folder = join(s.dir, "private", "handoff-receipts");
  const [file] = await readdir(folder);
  assert.equal((await stat(join(folder, file!))).mode & 0o777, 0o600);
  assert.equal((await stat(folder)).mode & 0o777, 0o700);
  assert.doesNotMatch(await readFile(join(folder, file!), "utf8"), /\/tmp|Ficha|png/);
});

test("recibo: caducidad y ventana cerrada impiden registrar", async (t) => {
  const s = await setup(t);
  const contextId = await context(s);
  await s.cli({ contextId, reference: true, viewportWidth: 40 });
  s.setWindows([]);
  await assert.rejects(s.cli({ contextId, receipt: s.receipt() }), /cambió|caducó/);
  s.setWindows([s.view]);
  s.advance(16 * 60_000);
  await assert.rejects(s.cli({ contextId, receipt: s.receipt() }), /cambió|caducó/);
  assert.equal((await s.editor({ type: "handoff:status" })).result!.receipts.length, 0);
});

test("aceptación: solo el recibo vigente y comparado; un cambio posterior lo vuelve histórico", async (t) => {
  const s = await setup(t);
  const contextId = await context(s);
  await s.cli({ contextId, reference: true, viewportWidth: 40 });
  const { receiptId, revision } = (await s.cli({ contextId, receipt: s.receipt() })) as { receiptId: string; revision: string };
  const unverified = (await s.cli({ contextId, receipt: s.receipt({ status: "unverified", score: undefined }) })) as { receiptId: string };
  assert.match((await s.editor({ type: "handoff:accept", revision, receiptId: unverified.receiptId })).error!, /no acredita/);
  assert.match((await s.editor({ type: "handoff:accept", revision: "x-1", receiptId })).error!, /cambió/);
  assert.match((await s.editor({ type: "handoff:accept", frameId: "otro", revision, receiptId })).error!, /no existe/);
  const accepted = await s.editor({ type: "handoff:accept", revision, receiptId });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.result!.receipts.find((r) => r.id === receiptId)!.accepted?.withDifferences, false);
  assert.match((await s.editor({ type: "handoff:accept", revision, receiptId })).error!, /ya está aceptado/);

  // Renombrar y deshacer producen revisiones nuevas: nada vuelve a ser vigente.
  await s.rpc.batch!({ ops: [{ op: "update", id: "card", props: { name: "Otra" } }] });
  let status = (await s.editor({ type: "handoff:status" })).result!;
  assert.ok(status.receipts.every((r) => !r.current));
  await s.rpc.undo!({});
  status = (await s.editor({ type: "handoff:status" })).result!;
  assert.ok(status.receipts.every((r) => !r.current));
  assert.equal(status.receipts.find((r) => r.id === receiptId)!.accepted !== undefined, true);
  assert.match((await s.editor({ type: "handoff:accept", revision: status.revision, receiptId: unverified.receiptId })).error!, /cambió|no acredita/);
  // Un contexto antiguo tampoco registra recibos nuevos tras el cambio.
  await assert.rejects(s.cli({ contextId, receipt: s.receipt() }), /cambió|caducó/);
});

test("aceptación: reinicio del servidor no recupera vigencia; otro documento no ve los recibos", async (t) => {
  const s = await setup(t);
  const contextId = await context(s);
  await s.cli({ contextId, reference: true, viewportWidth: 40 });
  await s.cli({ contextId, receipt: s.receipt({ status: "different", score: 0.5, failedRegions: [] }) });
  await s.store.flush();
  const restarted = new DocStore(s.store.dir);
  await restarted.init();
  await restarted.activate(s.store.active);
  const messages = createHandoffMessages({ store: restarted, receipts: s.receipts, changed: () => {} });
  const replies: { result?: HandoffStatus }[] = [];
  const ws = { OPEN: 1, readyState: 1, send: (d: string) => replies.push(JSON.parse(d)) } as never;
  await messages(ws, { type: "handoff:status", ref: "r", docId: restarted.active, frameId: "card" });
  assert.equal(replies[0]!.result!.receipts.length, 1);
  assert.equal(replies[0]!.result!.receipts[0]!.current, false);
  assert.equal((await s.receipts.list("otro-documento")).length, 0);
  await restarted.flush();
});

test("CLI: el resumen del recibo solo lleva cifras, huellas e ids de capa", () => {
  const report = {
    status: "different", reason: "texto libre de la CLI", contextId: "c", revision: "r", frameId: "f", viewportWidth: 820, scale: 1,
    theme: {}, referenceSize: { width: 1, height: 1 }, thresholds: {} as never, actualSha256: ACTUAL, score: 0.9,
    different: 3, pixels: 100, regions: [{ name: "a", failed: true }, { name: "b", failed: false }] as never,
  } as DesignComparison;
  const input = receiptOf(report, REF_SHA);
  assert.deepEqual(input, {
    status: "different", viewportWidth: 820, referenceSha256: REF_SHA, actualSha256: ACTUAL, score: 0.9, different: 3, pixels: 100,
    regions: { checked: 2, failed: 1 }, failedRegions: ["a"],
  });
});
