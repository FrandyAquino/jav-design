import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { MAX_RECEIPT_TARGETS } from "../../../src/core/model/importReceipt.ts";
import { receiptRootOf, receiptTargets } from "../../../src/core/model/importReceiptTree.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavNode } from "../../../src/core/model/types.ts";
import { createRpc, type EditorBridge, type Rpc } from "../../../src/server/api/rpc.ts";
import { createWebRpc } from "../../../src/server/api/webRpc.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import type { WebCapture } from "../../../src/server/web/types.ts";

// U10: recibo persistente de «Importar web». Importador falso (sin Chrome ni red) y lote real de `createRpc`.

const bridge: EditorBridge = { connected: () => true, request: async () => ({ ok: true }) };
const FONT = { families: ["Inter"], size: 16, weight: 400, italic: false, lineHeight: null, letterSpacing: 0, color: "rgb(0, 0, 0)", align: "left", transform: "none", decoration: "none" };
const SECRET_TEXT = "CANARIO-texto-de-pagina";
const imageNode = (i: number) => ({ k: "image", tag: "img", box: { x: (i % 10) * 50, y: 40 + Math.floor(i / 10) * 50, w: 40, h: 40 }, style: {}, image: i, fit: "cover" });
const treeOf = (children: unknown[], images: string[]) =>
  JSON.stringify({
    v: 1,
    viewport: { w: 1440, h: 900 },
    page: { w: 1440, h: 1000, measuredH: 1000, bg: "rgb(255, 255, 255)" },
    root: { k: "box", tag: "body", box: { x: 0, y: 0, w: 1440, h: 1000 }, style: {}, children },
    images,
    svgs: [],
    counts: { pseudo: 2, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: false, depth: false, height: false, text: false } },
  });
const text = { k: "text", tag: "p", box: { x: 10, y: 10, w: 200, h: 20 }, text: SECRET_TEXT, font: FONT, mixed: false };
const SECRET_URL = "https://ana:clave@shop.example:8443/cuenta/privada?token=abc123#pedido";

let dir = "";
let store: DocStore;
let rpc: Rpc;
let attachments: AttachmentStore;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-u10-"));
  store = new DocStore(dir);
  await store.init();
  await store.activate(await store.create("Recibo", "blank"));
  attachments = new AttachmentStore(dir);
  await attachments.init();
  rpc = createRpc(store, bridge, attachments);
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

function importWith(images: number, capture: Partial<WebCapture> = {}) {
  const ids = Array.from({ length: images }, (_, i) => i);
  const web = createWebRpc({
    importer: {
      busy: () => false,
      async capture() {
        return { tree: treeOf([text, ...ids.map(imageNode)], ids.map((i) => `https://shop.example/${i}.png?firma=s3cr3t`)), images: new Map(), origin: SECRET_URL, blocked: 3, ...capture };
      },
    },
    batch: (p) => rpc.batch!(p),
    findSpace: (p) => rpc.findSpace!(p),
    attachments,
    runner: { isChatAgent: () => false, readOnlyOf: () => false, groupDocOf: () => null },
    enabled: true,
  });
  return web.runWebImport({ url: "https://shop.example/cuenta/privada?token=abc123", agent: "Tú", embedFonts: true });
}

const rootOf = async (id: string) => locate(await store.get(), id)!.node;

test("el recibo entra en el mismo commit, con origen saneado, códigos fijos y capas enlazadas", async () => {
  const result = await importWith(3);
  const root = await rootOf(result.id);
  const receipt = root.importReceipt!;
  assert.ok(receipt, "el frame importado lleva recibo");
  assert.equal(receipt.origin, "https://shop.example:8443");
  assert.equal(receipt.scope, "page");
  assert.equal(receipt.device, "desktop");
  assert.deepEqual(receipt.counts, { nodes: result.nodes, texts: 1, images: 0, svgs: 0, placeholders: 0, blocked: 3 });
  assert.deepEqual(receipt.issues.map((i) => i.code).sort(), ["blocked", "images", "pseudo"]);
  assert.equal(receipt.issues.find((i) => i.code === "images")!.count, 3);
  assert.equal(receipt.missing.total, 3);
  assert.equal(receipt.missing.ids.length, 3);
  for (const t of receiptTargets(root)) {
    assert.equal(t.state, "missing");
    assert.equal(t.node!.name, "Imagen no disponible");
  }
  const json = JSON.stringify(receipt);
  for (const leak of ["ana", "clave", "cuenta", "token", "abc123", "pedido", "firma", "s3cr3t", "CANARIO", "/"]) {
    if (leak === "/") assert.equal(json.split("//").length - 1, 1, "solo la barra doble del esquema");
    else assert.ok(!json.includes(leak), `el recibo no contiene «${leak}»`);
  }
  // Un solo ⌘Z quita capas y recibo.
  assert.equal(store.undo(store.active, "Tú"), true);
  assert.equal(locate(await store.get(), result.id), null);
});

test("el recibo se conserva al guardar y reabrir", async () => {
  const result = await importWith(2);
  const before = (await rootOf(result.id)).importReceipt;
  assert.ok(before?.missing.ids.length === 2);
  await store.flush();
  const reopened = new DocStore(dir);
  await reopened.init();
  const doc = await reopened.get(store.active);
  assert.deepEqual(locate(doc, result.id)!.node.importReceipt, before);
  await reopened.flush();
});

test("con más marcadores que el tope, se enlazan 40 y el total es honesto", async () => {
  // 40 imágenes es el tope de la página; más allá de la lista, el índice no tiene recurso y también falta.
  const result = await importWith(55);
  const receipt = (await rootOf(result.id)).importReceipt!;
  assert.equal(receipt.missing.ids.length, MAX_RECEIPT_TARGETS);
  assert.ok(receipt.missing.total >= 55, `total ${receipt.missing.total}`);
});

test("capa eliminada: queda como desaparecida y no se recrea", async () => {
  const result = await importWith(2);
  const [first] = (await rootOf(result.id)).importReceipt!.missing.ids;
  await rpc.batch!({ ops: [{ op: "delete", id: first }], agent: "Tú" });
  const states = receiptTargets(await rootOf(result.id));
  assert.deepEqual(states.map((s) => s.state), ["gone", "missing"]);
  assert.equal(receiptRootOf(await store.get(), first!), null);
});

test("reparar con una imagen local: un ⌘Z, conserva ediciones ajenas y el estado se deduce", async () => {
  const result = await importWith(2);
  const root = await rootOf(result.id);
  const [target] = root.importReceipt!.missing.ids;
  const textId = root.children!.find((c: JavNode) => c.type === "text" || c.children?.length)!.id;
  await rpc.batch!({ ops: [{ op: "update", id: textId, props: { name: "Editado por otra persona" } }], agent: "Ana" });
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGN4+vw1AAVsArjSAflTAAAAAElFTkSuQmCC";
  await rpc.batch!({ ops: [{ op: "update", id: target, props: { fill: { type: "image", src: png, fit: "cover" } } }], agent: "Tú", intent: "Reemplazar imagen del recibo" });
  assert.equal(receiptTargets(await rootOf(result.id))[0]!.state, "replaced");
  // El recibo no se reescribe: «reemplazada» sale de la capa, no de un campo guardado.
  assert.deepEqual((await rootOf(result.id)).importReceipt, root.importReceipt);
  assert.equal(store.undo(store.active, "Tú"), true);
  assert.equal(receiptTargets(await rootOf(result.id))[0]!.state, "missing");
  assert.equal(locate(await store.get(), textId)!.node.name, "Editado por otra persona");
});

test("duplicar el frame remapea las capas del recibo a la copia", async () => {
  const result = await importWith(2);
  const out = (await rpc.batch!({ ops: [{ op: "duplicate", id: result.id, as: "copia" }], agent: "Tú" })) as { bindings: Record<string, string> };
  const copy = await rootOf(out.bindings.copia!);
  const original = await rootOf(result.id);
  assert.notDeepEqual(copy.importReceipt!.missing.ids, original.importReceipt!.missing.ids);
  assert.deepEqual(receiptTargets(copy).map((s) => s.state), ["missing", "missing"]);
});

test("sin marcadores no hay capas enlazadas y el recibo sigue diciendo el alcance", async () => {
  const result = await importWith(0);
  const receipt = (await rootOf(result.id)).importReceipt!;
  assert.deepEqual(receipt.missing, { ids: [], total: 0 });
  assert.ok(!receipt.issues.some((i) => i.code === "images"));
});
