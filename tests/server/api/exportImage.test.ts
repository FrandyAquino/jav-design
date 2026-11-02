import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { jpegSize } from "../../../src/core/export/pdf.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

/** JPEG mínimo: SOI, APP0 vacío, SOF0 de 3 componentes con alto × ancho, EOI. */
function jpeg(width: number, height: number): Buffer {
  return Buffer.from([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x02,
    0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00,
    0xff, 0xd9,
  ]);
}

/** Lee una ruta dentro de un valor JSON sin `any`. */
const at = (v: unknown, ...path: (string | number)[]): unknown =>
  path.reduce<unknown>((acc, k) => (acc as Record<string | number, unknown>)[k], v);

interface FakeBridge extends EditorBridge {
  calls: { type: string; payload: Record<string, unknown> }[];
  reply: (payload: Record<string, unknown>) => Record<string, unknown>;
}

/** Editor falso: responde según el `format` pedido, como hará `services/screenshot.ts` (spec 027 · D3). */
function fakeBridge(): FakeBridge {
  const bridge: FakeBridge = {
    calls: [],
    connected: () => true,
    reply: (payload) => {
      const format = typeof payload.format === "string" ? payload.format : "png";
      const scale = typeof payload.scale === "number" ? payload.scale : 1;
      const width = Math.round(100 * scale);
      const height = Math.round(80 * scale);
      const data = format === "jpeg" ? jpeg(width, height).toString("base64") : "aW1n";
      return { data, width, height, scale, mimeType: `image/${format}` };
    },
    async request(type, payload) {
      bridge.calls.push({ type, payload });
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
  dir = await mkdtemp(join(tmpdir(), "jav-export-image-"));
  store = new DocStore(dir);
  await store.init();
  await store.activate(await store.create("Prueba", "blank"));
  bridge = fakeBridge();
  rpc = createRpc(store, bridge, new AttachmentStore(dir));
  await rpc.batch({
    ops: [
      { op: "insert", node: { type: "frame", id: "card", name: "Tarjeta", width: 100, height: 80, export: { format: "webp", scale: 2 } } },
      { op: "insert", node: { type: "frame", id: "plain", name: "Sin ajuste", x: 200, width: 100, height: 80 } },
    ],
  });
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

test("exportImage: sin format ni scale usa el export guardado en la capa", async () => {
  const shot = await rpc.exportImage({ id: "card" });
  assert.equal(bridge.calls.at(-1)?.type, "screenshot");
  assert.equal(bridge.calls.at(-1)?.payload.format, "webp");
  assert.equal(bridge.calls.at(-1)?.payload.scale, 2);
  assert.equal(at(shot, "format"), "webp");
  assert.equal(at(shot, "mimeType"), "image/webp");
  assert.equal(at(shot, "width"), 200);
  // Lo pedido manda sobre lo guardado.
  const png = await rpc.exportImage({ id: "card", format: "png", scale: 1 });
  assert.equal(bridge.calls.at(-1)?.payload.format, "png");
  assert.equal(bridge.calls.at(-1)?.payload.scale, 1);
  assert.equal(at(png, "mimeType"), "image/png");
});

test("exportImage: sin ajuste en la capa (o sin id) es PNG 1×; screenshot no pide format", async () => {
  await rpc.exportImage({ id: "plain" });
  assert.equal(bridge.calls.at(-1)?.payload.format, "png");
  assert.equal(bridge.calls.at(-1)?.payload.scale, 1);
  await rpc.exportImage({});
  assert.equal(bridge.calls.at(-1)?.payload.format, "png");
  assert.equal(bridge.calls.at(-1)?.payload.id, undefined);
  await rpc.screenshot({ id: "card" });
  assert.equal("format" in (bridge.calls.at(-1)?.payload ?? {}), false);
});

test("exportImage: la escala se acota a 0.25–3 como en screenshot", async () => {
  await rpc.exportImage({ id: "plain", scale: 9 });
  assert.equal(bridge.calls.at(-1)?.payload.scale, 3);
  await rpc.exportImage({ id: "plain", scale: 0 });
  assert.equal(bridge.calls.at(-1)?.payload.scale, 0.25);
});

test("exportImage: PDF pide JPEG al editor y lo envuelve con la página en px CSS", async () => {
  const out = await rpc.exportImage({ id: "plain", format: "pdf", scale: 2 });
  assert.equal(bridge.calls.at(-1)?.payload.format, "jpeg");
  assert.equal(at(out, "format"), "pdf");
  assert.equal(at(out, "data"), undefined);
  assert.equal(at(out, "width"), 200);
  assert.equal(at(out, "scale"), 2);
  const pdf = Buffer.from(String(at(out, "pdf")), "base64");
  const text = pdf.toString("latin1");
  assert.ok(text.startsWith("%PDF-1.4"));
  // 100×80 px CSS × 0.75 = 75×60 pt, con la imagen de 200×160 px dentro.
  assert.match(text, /\/MediaBox \[0 0 75 60\]/);
  assert.match(text, /\/Width 200 \/Height 160/);
  assert.deepEqual(jpegSize(new Uint8Array(jpeg(200, 160))), { width: 200, height: 160, components: 3 });
});

test("exportImage: PDF con la escala reducida por el editor usa la escala real", async () => {
  bridge.reply = () => ({ data: jpeg(150, 120).toString("base64"), width: 150, height: 120, scale: 1.5, mimeType: "image/jpeg" });
  const out = await rpc.exportImage({ id: "plain", format: "pdf", scale: 3 });
  assert.equal(at(out, "scale"), 1.5);
  assert.match(Buffer.from(String(at(out, "pdf")), "base64").toString("latin1"), /\/MediaBox \[0 0 75 60\]/);
});

test("exportImage: formato inválido se rechaza sin llamar al editor", async () => {
  for (const format of ["gif", "PNG", 3, true]) {
    await assert.rejects(rpc.exportImage({ id: "plain", format }), /formato inválido; usa uno de: png, jpeg, webp, pdf/, String(format));
  }
  assert.equal(bridge.calls.length, 0);
});

test("exportImage: rechaza un mimeType distinto del pedido", async () => {
  bridge.reply = () => ({ data: "aW1n", width: 100, height: 80, scale: 1, mimeType: "image/png" });
  await assert.rejects(rpc.exportImage({ id: "plain", format: "webp" }), /image\/png en vez de image\/webp/);
});

test("exportImage: sin mimeType es PNG (editor antiguo): vale para png y pide recargar para jpeg/webp/pdf", async () => {
  bridge.reply = () => ({ data: "aW1n", width: 100, height: 80, scale: 1 });
  assert.equal(at(await rpc.exportImage({ id: "plain", format: "png" }), "mimeType"), "image/png");
  for (const format of ["jpeg", "webp", "pdf"]) {
    await assert.rejects(rpc.exportImage({ id: "plain", format }), /el editor devolvió PNG en vez de .*recarga el editor/, format);
  }
});

test("exportImage: nodo inexistente o editor cerrado → error", async () => {
  await assert.rejects(rpc.exportImage({ id: "nada" }), /no existe/);
  const closed = createRpc(store, { connected: () => false, request: async () => ({}) }, new AttachmentStore(dir));
  await assert.rejects(closed.exportImage({ id: "plain" }), /el editor no está abierto/);
});

test("exportImage: un agente de solo lectura (Crítico de variantes) no exporta, sin llegar al editor", async () => {
  const bridge = fakeBridge();
  const ro = createRpc(store, bridge, new AttachmentStore(dir), { readOnlyOf: (agent) => agent.startsWith("Iris") });
  await assert.rejects(ro.exportImage({ id: "card", agent: "Iris · Crítico" }), /solo puede mirar/);
  assert.equal(bridge.calls.length, 0);
});
