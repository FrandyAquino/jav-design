import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { MAX_SLIDES } from "../../../src/core/model/slides.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

// RPC `exportPresentation` (spec 029): una página de PDF por diapositiva, capturadas en serie como JPEG.

/** JPEG mínimo: SOI, APP0 vacío, SOF0 de 3 componentes con alto × ancho, EOI. */
function jpeg(width: number, height: number): Buffer {
  return Buffer.from([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x02,
    0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00,
    0xff, 0xd9,
  ]);
}

interface FakeBridge extends EditorBridge {
  calls: { type: string; payload: Record<string, unknown>; timeoutMs?: number }[];
  reply: (payload: Record<string, unknown>) => Promise<Record<string, unknown>> | Record<string, unknown>;
}

function fakeBridge(): FakeBridge {
  const bridge: FakeBridge = {
    calls: [],
    connected: () => true,
    reply: (payload) => {
      const scale = typeof payload.scale === "number" ? payload.scale : 1;
      const width = Math.round(160 * scale);
      const height = Math.round(90 * scale);
      return { data: jpeg(width, height).toString("base64"), width, height, scale, mimeType: "image/jpeg" };
    },
    async request(type, payload, timeoutMs) {
      bridge.calls.push({ type, payload, timeoutMs });
      return bridge.reply(payload);
    },
  };
  return bridge;
}

let dir = "";
let store: DocStore;
let bridge: FakeBridge;
let rpc: ReturnType<typeof createRpc>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-export-presentation-"));
  store = new DocStore(dir);
  await store.init();
  await store.activate(await store.create("Deck", "blank"));
  bridge = fakeBridge();
  rpc = createRpc(store, bridge, new AttachmentStore(dir));
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

const slide = (id: string, x: number, extra: Record<string, unknown> = {}) => ({ type: "frame", id, name: id, x, y: 0, width: 160, height: 90, ...extra });
const pdfOf = (out: unknown) => Buffer.from(String((out as { pdf: string }).pdf), "base64").toString("latin1");
const pageCount = (pdf: string) => pdf.split("/Type /Page ").length - 1;

async function deck() {
  await rpc.batch({
    ops: [
      { op: "insert", node: slide("s1", 0) },
      { op: "insert", node: { type: "rect", id: "suelto", x: 0, y: 400, width: 10, height: 10 } },
      { op: "insert", node: slide("oculta", 400, { visible: false }) },
      { op: "insert", node: slide("s2", 800) },
      { op: "insert", node: slide("s3", 1200) },
    ],
  });
}

test("exportPresentation: una página de PDF por diapositiva, en el orden de capas, JPEG a 2× por defecto", async () => {
  await deck();
  const out = (await rpc.exportPresentation({})) as { pages: number; scale: number; format: string };
  assert.equal(out.format, "pdf");
  assert.equal(out.pages, 3);
  assert.equal(out.scale, 2);
  const pdf = pdfOf(out);
  assert.equal(pageCount(pdf), 3);
  // Página en px CSS × 0.75: 160×90 → 120×67.5, aunque la imagen vaya a 2×.
  assert.match(pdf, /\/MediaBox \[0 0 120 67\.5\]/);
  assert.deepEqual(bridge.calls.map((c) => c.payload.id), ["s1", "s2", "s3"]);
  for (const c of bridge.calls) {
    assert.equal(c.type, "screenshot");
    assert.equal(c.payload.format, "jpeg");
    assert.equal(c.payload.scale, 2);
    assert.equal(c.payload.context, 0);
    // Cada captura con su propio tiempo, no uno global.
    assert.equal(c.timeoutMs, 20_000);
  }
});

test("exportPresentation: la escala se acota a 1–3", async () => {
  await deck();
  assert.equal(((await rpc.exportPresentation({ scale: 9 })) as { scale: number }).scale, 3);
  assert.equal(((await rpc.exportPresentation({ scale: 0.25 })) as { scale: number }).scale, 1);
  assert.equal(((await rpc.exportPresentation({ scale: "x" })) as { scale: number }).scale, 2);
});

test("exportPresentation: página por nombre; sin diapositivas, error claro sin llamar al editor", async () => {
  await deck();
  await rpc.batch({ ops: [{ op: "addPage", name: "Vacía" }] });
  await rpc.batch({ ops: [{ op: "insert", node: { type: "rect", id: "r", width: 10, height: 10 } }], page: "Vacía" });
  bridge.calls.length = 0;
  await assert.rejects(rpc.exportPresentation({ page: "Vacía" }), /no tiene diapositivas: son los frames de primer nivel visibles/);
  assert.equal(bridge.calls.length, 0);
  await assert.rejects(rpc.exportPresentation({ page: "No existe" }), /no existe/);
});

test(`exportPresentation: más de ${MAX_SLIDES} diapositivas se rechaza antes de capturar`, async () => {
  const ops = Array.from({ length: MAX_SLIDES + 1 }, (_, i) => ({ op: "insert", node: slide(`d${i}`, i * 200) }));
  for (let i = 0; i < ops.length; i += 40) await rpc.batch({ ops: ops.slice(i, i + 40) });
  await assert.rejects(rpc.exportPresentation({}), new RegExp(`como mucho ${MAX_SLIDES}`));
  assert.equal(bridge.calls.length, 0);
});

test("exportPresentation: un agente de solo lectura no exporta, sin llegar al editor", async () => {
  await deck();
  const ro = createRpc(store, bridge, new AttachmentStore(dir), { readOnlyOf: (agent) => agent.startsWith("Iris") });
  await assert.rejects(ro.exportPresentation({ agent: "Iris · Crítico" }), /solo puede mirar/);
  assert.equal(bridge.calls.length, 0);
});

test("exportPresentation: cambiar de documento entre capturas aborta el PDF", async () => {
  await deck();
  const other = await store.create("Otro", "blank");
  const base = bridge.reply;
  bridge.reply = async (payload) => {
    // Mientras se captura la segunda diapositiva, la persona abre otro documento.
    if (bridge.calls.length === 2) await store.activate(other);
    return base(payload);
  };
  await assert.rejects(rpc.exportPresentation({}), /se cambió de documento/);
  assert.equal(bridge.calls.length, 2);
});

test("exportPresentation: un editor antiguo sin mimeType (PNG) falla con «recarga el editor»", async () => {
  await deck();
  bridge.reply = () => ({ data: "aW1n", width: 160, height: 90, scale: 2 });
  await assert.rejects(rpc.exportPresentation({}), /recarga el editor/);
});
