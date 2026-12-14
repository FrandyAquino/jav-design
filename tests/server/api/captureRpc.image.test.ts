import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, beforeEach, test } from "node:test";
import { locate } from "../../../src/core/model/tree.ts";
import { CAPTURE_WEB_LABEL, createCaptureRpc } from "../../../src/server/api/captureRpc.ts";
import { createRpc, type EditorBridge, type Rpc } from "../../../src/server/api/rpc.ts";
import { createRasterCommit, createWebCommit } from "../../../src/server/api/webCommit.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { CaptureError, type LiveCaptureSession, type LiveRasterResult } from "../../../src/server/web/captureSource.ts";
import { rasterDensity } from "../../../src/server/web/liveRaster.ts";

// «Como imagen»: sesión FALSA (sin Chrome) con `createRpc` real y el lote compartido.

const bridge: EditorBridge = { connected: () => true, request: async () => ({ ok: true }) };
const OWNER = Symbol("dueño");

function crc32(bytes: Uint8Array): number {
  let c = ~0;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
/** PNG RGB válido de `w × h` píxeles grises. */
function png(w: number, h: number): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "ascii");
    Buffer.from(data).copy(out, 8);
    out.writeUInt32BE(crc32(new Uint8Array(out.subarray(4, 8 + data.length))), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h, 0x80);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())]));
}

let dir = "";
let store: DocStore;
let rpc: Rpc;
let attachments: AttachmentStore;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-capture-image-"));
  store = new DocStore(dir);
  await store.init();
  await store.activate(await store.create("Prueba", "blank"));
  attachments = new AttachmentStore(dir);
  await attachments.init();
  rpc = createRpc(store, bridge, attachments);
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

const target = async () => ({ docId: store.active, pageId: (await store.get()).pages[0]!.id });
const noSignal = () => new AbortController().signal;

function make(raster: LiveRasterResult["raster"], calls: string[] = []) {
  const session: Pick<LiveCaptureSession, "take" | "takeImage"> = {
    take: async () => { throw new Error("no debería pedir capas"); },
    async takeImage(_owner, req, hooks) {
      calls.push(req.region);
      hooks.onStep("snapshot");
      return { kind: "raster", host: "ejemplo.test", raster };
    },
  };
  return createCaptureRpc({
    session,
    commit: createWebCommit({ batch: (p) => rpc.batch!(p), attachments }),
    commitRaster: createRasterCommit({ batch: (p) => rpc.batch!(p) }),
    findSpace: (p) => rpc.findSpace!(p),
    enabled: true,
    wait: async () => {},
  });
}

test("«Como imagen» inserta una imagen en un solo commit «Capturar web» que se deshace entero", async () => {
  const t = await target();
  const calls: string[] = [];
  const before = store.activity.length;
  const res = await make({ w: 40, h: 30, tiles: [{ bytes: png(40, 30), y: 0, h: 30 }], truncated: false }, calls)
    .take(OWNER, { region: "viewport", delayMs: 0, output: "image" }, t, { signal: noSignal() });
  assert.deepEqual(calls, ["viewport"]);
  assert.equal(res.images, 1);
  assert.equal(res.texts, 0);
  assert.equal(res.name, "ejemplo.test · Captura 40×30 · Imagen");
  const doc = await store.get(t.docId);
  const node = locate(doc, res.id)!.node as { type: string; width: number; height: number; src: string };
  assert.equal(node.type, "image");
  assert.deepEqual([node.width, node.height], [40, 30]);
  // Igual que las capas: las imágenes preparadas viajan en el lote y el documento las guarda como suyas.
  assert.match(node.src, /^(?:attachment:|data:image\/png;base64,)/);
  const commits = store.activity.slice(before).filter((a) => a.summary.startsWith(CAPTURE_WEB_LABEL));
  assert.equal(commits.length, 1);
  assert.equal(commits[0]!.agent, "Tú");
  assert.equal(store.undo(t.docId, "Tú"), true);
  assert.equal(locate(await store.get(t.docId), res.id), null);
});

test("una región alta llega en franjas apiladas dentro de un frame recortado", async () => {
  const t = await target();
  const res = await make({ w: 20, h: 50, tiles: [{ bytes: png(20, 30), y: 0, h: 30 }, { bytes: png(20, 20), y: 30, h: 20 }], truncated: true })
    .take(OWNER, { region: "page", delayMs: 0, output: "image" }, t, { signal: noSignal() });
  const frame = locate(await store.get(t.docId), res.id)!.node as { type: string; clip?: boolean; height: number; children: { type: string; y: number; height: number }[] };
  assert.equal(frame.type, "frame");
  assert.equal(frame.clip, true);
  assert.equal(frame.height, 50);
  assert.deepEqual(frame.children.map((c) => [c.type, c.y, c.height]), [["image", 0, 30], ["image", 30, 20]]);
  assert.equal(res.warnings.length, 1, "avisa del recorte");
});

test("bytes que no son una imagen se rechazan sin tocar el documento", async () => {
  const t = await target();
  const before = (await store.get(t.docId)).pages[0]!.children.length;
  await assert.rejects(
    make({ w: 10, h: 10, tiles: [{ bytes: new TextEncoder().encode("<svg onload=alert(1)>"), y: 0, h: 10 }], truncated: false })
      .take(OWNER, { region: "viewport", delayMs: 0, output: "image" }, t, { signal: noSignal() }),
  );
  assert.equal((await store.get(t.docId)).pages[0]!.children.length, before);
});

test("un `output` fuera de la lista o una sesión sin imagen fallan con `convert`", async () => {
  const t = await target();
  const rpcNoImage = createCaptureRpc({
    session: { take: async () => { throw new Error("no"); } },
    commit: createWebCommit({ batch: (p) => rpc.batch!(p), attachments }),
    findSpace: (p) => rpc.findSpace!(p),
    enabled: true,
    wait: async () => {},
  });
  await assert.rejects(rpcNoImage.take(OWNER, { region: "viewport", delayMs: 0, output: "image" }, t, { signal: noSignal() }), (e: unknown) => e instanceof CaptureError && e.code === "convert");
  await assert.rejects(make({ w: 1, h: 1, tiles: [], truncated: false }).take(OWNER, { region: "viewport", delayMs: 0, output: "gif" as never }, t, { signal: noSignal() }), (e: unknown) => e instanceof CaptureError && e.code === "convert");
});

test("densidad: retina en regiones cortas, 1× en páginas altas y nunca más de 8000 px de ancho", () => {
  assert.equal(rasterDensity(1440, 900, 2), 2);
  assert.equal(rasterDensity(1440, 900, 1), 1);
  assert.equal(rasterDensity(1440, 12_000, 2), 1);
  assert.equal(rasterDensity(6000, 800, 2), 7999 / 6000);
});
