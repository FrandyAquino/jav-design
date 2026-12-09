import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { encodeBase64 } from "../../../src/core/model/fontInfo.ts";
import { locate, walk } from "../../../src/core/model/tree.ts";
import { parseWebTree } from "../../../src/core/web/webTree.ts";
import { createRpc, type EditorBridge, type Rpc } from "../../../src/server/api/rpc.ts";
import { createWebCommit, WEB_IMAGE_LIMITS, WebCommitError, type CommitInput, type WebCommitDeps } from "../../../src/server/api/webCommit.ts";
import { IMPORT_WEB_RESULT_KEYS } from "../../../src/server/api/webRpc.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import type { CapturedImage } from "../../../src/server/web/types.ts";

// Lote compartido de «Importar web» y «Capturar web» (spec 066 · F2-T8): `createRpc` real, sin Chrome ni red.

const bridge: EditorBridge = { connected: () => true, request: async () => ({ ok: true }) };
const WOFF2 = new Uint8Array(readFileSync(join(import.meta.dirname, "../../fixtures/fonts/inter-vietnamese-wght-normal.woff2")));

const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
function png(w: number, h: number, pad = 0, seed = 0): Uint8Array {
  const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), ...ascii("IHDR"), ...be32(w), ...be32(h), 8, 6, 0, 0, 0, 0, 0, 0, 0];
  const tail = [...be32(0), ...ascii("IEND"), 0xae, 0x42, 0x60, 0x82];
  const out = new Uint8Array(head.length + tail.length + pad);
  out.set(head, 0);
  out.set(tail, head.length);
  out.fill(seed & 0xff, head.length + tail.length);
  return out;
}

const FONT = { families: ["Acme Sans", "sans-serif"], size: 16, weight: 400, italic: false, lineHeight: null, letterSpacing: 0, color: "rgb(0, 0, 0)", align: "left", transform: "none", decoration: "none" };
const imageNode = (i: number) => ({ k: "image", tag: "img", box: { x: (i % 10) * 50, y: Math.floor(i / 10) * 50, w: 40, h: 40 }, style: {}, image: i, fit: "cover" });
const treeOf = (children: unknown[], images: string[] = [], version = 1) =>
  parseWebTree(
    JSON.stringify({
      v: version,
      viewport: { w: 1440, h: 900 },
      page: { w: 1440, h: 1000, measuredH: 1000, bg: "rgb(255, 255, 255)" },
      root: { k: "box", tag: "body", box: { x: 0, y: 0, w: 1440, h: 1000 }, style: {}, children },
      images,
      svgs: [],
      counts: { pseudo: 0, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: false, depth: false, height: false, text: false } },
    }),
  );

let dir = "";
let store: DocStore;
let attachments: AttachmentStore;
let rpc: Rpc;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-webcommit-"));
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

const deps = (extra: Partial<WebCommitDeps> = {}): WebCommitDeps => ({ batch: (p) => rpc.batch!(p), attachments, ...extra });
const input = (over: Partial<CommitInput> = {}): CommitInput => ({
  tree: treeOf([{ k: "text", tag: "p", box: { x: 10, y: 10, w: 100, h: 20 }, text: "Hola", font: FONT, mixed: false }]),
  images: new Map(),
  name: "localhost · Captura 1440×900",
  label: "Capturar web",
  placement: { parentId: null, x: 0, y: 0 },
  agent: "Tú",
  embedFonts: false,
  origin: "localhost",
  blocked: 0,
  device: "desktop",
  ...over,
});
const srcsOf = (node: Parameters<typeof walk>[0][number]) => {
  const out: string[] = [];
  walk([node], (n) => void (n.type === "image" && typeof n.src === "string" && out.push(n.src)));
  return out;
};

test("dos imágenes iguales: se guardan una vez y reutilizan el adjunto; el total cuenta cada aparición (como el lote)", async () => {
  const each = Math.floor(2.9 * 1024 * 1024);
  // 0, 1 y 2 iguales; 3 y 4 distintas. Cada aparición cuenta en el total (el lote las cuenta así): caben 4.
  const same = png(4, 4, each, 1);
  const images = new Map<number, CapturedImage>([0, 1, 2].map((i) => [i, { bytes: same.slice(), contentType: "image/png" }]));
  for (let i = 3; i < 5; i++) images.set(i, { bytes: png(4, 4, each, i + 1), contentType: "image/png" });
  let saves = 0;
  const counting: WebCommitDeps["attachments"] = { save: (b) => (saves++, attachments.save(b)) };
  const commit = createWebCommit(deps({ attachments: counting }));
  const res = await commit(input({ tree: treeOf([0, 1, 2, 3, 4].map(imageNode), [0, 1, 2, 3, 4].map((i) => `https://a.test/${i}.png`)), images }), {});
  assert.ok(4 * each <= WEB_IMAGE_LIMITS.total && 5 * each > WEB_IMAGE_LIMITS.total);
  assert.equal(saves, 2, "la repetida se guarda una sola vez; la 5.ª no cabe y no se guarda");
  const srcs = srcsOf(locate(await store.get(), res.id)!.node);
  assert.equal(srcs.length, 4, "el lote no falla: la que no cabe queda como marcador");
  assert.equal(new Set(srcs).size, 2);
  assert.equal(res.images, 4);
});

test("repetidas pequeñas: un solo adjunto para todas", async () => {
  const same = png(8, 8, 64, 7);
  const images = new Map<number, CapturedImage>([0, 1, 2].map((i) => [i, { bytes: same.slice(), contentType: "image/png" }]));
  let saves = 0;
  const commit = createWebCommit(deps({ attachments: { save: (b) => (saves++, attachments.save(b)) } }));
  const res = await commit(input({ tree: treeOf([0, 1, 2].map(imageNode), ["a", "b", "c"].map((n) => `https://a.test/${n}.png`)), images }), {});
  assert.equal(saves, 1);
  assert.equal(res.images, 3);
});

test("solo la captura del editor conserva el texto alternativo en la capa", async () => {
  const alt = "Detalle del producto";
  const tree = treeOf([{ ...imageNode(0), alt }], ["https://a.test/foto.png"], 2);
  const images = new Map<number,CapturedImage>([[0,{bytes:png(8,8),contentType:"image/png"}]]);
  const commit = createWebCommit(deps());
  for (const [agent, preserveImageAlt, expected] of [
    ["Tú", true, alt], ["Tú", false, undefined], ["agente", true, undefined],
  ] as const) {
    const result = await commit(input({tree, images, agent, preserveImageAlt}), {});
    let label: string | undefined;
    const frame = locate(await store.get(),result.id)!.node;
    walk([frame], node => { if (node.type === "image") label = node.alt; });
    assert.equal(result.images,1);
    assert.equal(label,expected);
    assert.ok(!JSON.stringify(result).includes(alt));
  }
});

test("las apariciones del mismo recurso que rebasan el lote dejan marcadores de la misma geometría", async () => {
  const bytes = png(8, 16, Math.floor(2.9 * 1024 * 1024));
  const images = new Map<number, CapturedImage>([[0, { bytes, contentType: "image/png" }]]);
  const repeated = Array.from({ length: 5 }, (_, i) => ({ ...imageNode(0), position: [0.5, 0], box: { x: i * 50, y: 0, w: 40, h: 40 } }));
  const res = await createWebCommit(deps())(input({ tree: treeOf(repeated, ["https://a.test/i.png"], 2), images }), { assertCurrent() {} });
  const frame = locate(await store.get(), res.id)!.node;
  assert.equal(srcsOf(frame).length, 4);
  const marker = frame.children?.find(({ name }) => name === "Imagen no disponible");
  assert.deepEqual([marker?.x, marker?.y, marker?.width, marker?.height], [200, 0, 40, 40]);
  assert.ok(frame.children?.filter(n => n.type === "image").every(n => n.crop?.h === 0.5));
  assert.equal(marker?.type, "rect");
  assert.equal(marker?.crop, undefined);
  assert.match(res.warnings.join(" "), /límite del lote/);
});

test("una imagen que ya no cabe en el total no se guarda (sin adjuntos huérfanos)", async () => {
  const each = Math.floor(2.9 * 1024 * 1024);
  const images = new Map<number, CapturedImage>();
  for (let i = 0; i < 5; i++) images.set(i, { bytes: png(4, 4, each, i + 1), contentType: "image/png" });
  let saves = 0;
  const commit = createWebCommit(deps({ attachments: { save: (b) => (saves++, attachments.save(b)) } }));
  const res = await commit(input({ tree: treeOf([0, 1, 2, 3, 4].map(imageNode), [0, 1, 2, 3, 4].map((i) => `https://a.test/${i}.png`)), images }), {});
  assert.equal(saves, 4);
  assert.equal(res.images, 4);
});

test("un solo commit con su etiqueta, en el documento y la página fijados; claves = IMPORT_WEB_RESULT_KEYS", async () => {
  const docId = store.active;
  await rpc.batch!({ ops: [{ op: "addPage", name: "Otra" }] });
  const page = (await store.get(docId)).pages[1]!.id;
  const other = await store.create("Otro", "blank");
  await store.activate(other);
  const before = store.activity.length;
  const steps: string[] = [];
  const res = await createWebCommit(deps())(input({ placement: { docId, page, parentId: null, x: 40, y: 60 }, extraWarnings: ["Aviso fijo."] }), {
    onImages: () => steps.push("images"),
    onInsert: () => steps.push("insert"),
  });
  assert.deepEqual(steps, ["images", "insert"]);
  assert.deepEqual(Object.keys(res).sort(), [...IMPORT_WEB_RESULT_KEYS].sort());
  assert.equal(store.activity.length, before + 1);
  const entry = store.activity.at(-1)!;
  assert.equal(entry.docId, docId);
  assert.ok(entry.summary.startsWith("Capturar web"), entry.summary);
  const doc = await store.get(docId);
  assert.equal(doc.pages[1]!.children.at(-1)!.id, res.id);
  const frame = locate(doc, res.id)!.node;
  assert.equal(frame.x, 40);
  assert.equal(frame.y, 60);
  assert.equal(res.warnings.at(-1), "Aviso fijo.");
  assert.deepEqual((await store.get(other)).pages[0]!.children, []);
});

const captureFonts = [{ family: "Acme Sans", weight: 400, style: "normal" as const, bytes: WOFF2 }];

test("fuente variable y capas producen un solo commit y un solo deshacer restaura ambos", async () => {
  const before = await store.get();
  const history = store.activity.length;
  const result = await createWebCommit(deps())(input({ fonts: [{ ...captureFonts[0]!, weightRange: [100, 900] }], embedFonts: true }), {});
  const after = await store.get();
  assert.equal(store.activity.length, history + 1);
  assert.ok(locate(after, result.id));
  assert.equal(Object.values(after.fonts ?? {})[0]?.family, "Acme Sans");
  assert.deepEqual(Object.values(after.fonts ?? {}).map((f) => f.weightRange), [[100, 900]]);
  assert.ok(store.undo(store.active, "Tú"));
  assert.deepEqual((await store.get()).pages, before.pages);
  assert.deepEqual((await store.get()).fonts, before.fonts);
  assert.equal(store.undo(store.active, "Tú"), false);
});

test("cancelar en commitIf o rechazar las capas descarta también las fuentes preparadas", async () => {
  const before = await store.get();
  const history = store.activity.length;
  const commit = createWebCommit(deps());
  const imported = input({ fonts: captureFonts, embedFonts: true });
  await assert.rejects(commit({ ...imported, placement: { parentId: "inexistente" } }, {}), WebCommitError);
  const controller = new AbortController();
  const commitIf = store.commitIf.bind(store);
  store.commitIf = (...args) => {
    controller.abort();
    return commitIf(...args);
  };
  await assert.rejects(commit(imported, { signal: controller.signal }), { name: "AbortError" });
  assert.equal(await store.get(), before);
  assert.equal(store.activity.length, history);
});

test("una fuente adoptada mientras se prepara la importación se conserva al deshacerla", async () => {
  const commit = createWebCommit(deps({
    batch: async p => {
      await rpc.setFonts!({ add: [{ family: "Acme Sans", weight: 400, style: "normal", file: "Previa.woff2", data: encodeBase64(WOFF2) }], agent: "Tú" });
      return rpc.batch!(p);
    },
  }));
  const history = store.activity.length;
  const result = await commit(input({ fonts: captureFonts, embedFonts: true }), {});
  assert.equal(store.activity.length, history + 2);
  assert.ok(store.undo(store.active, "Tú"));
  assert.equal(locate(await store.get(), result.id), null);
  assert.equal(Object.values((await store.get()).fonts ?? {})[0]?.file, "Previa.woff2");
});

test("el mismo archivo ya guardado como peso fijo conserva su descriptor anterior al importar un rango", async () => {
  await rpc.setFonts!({ add: [{ family: "Acme Sans", weight: 400, style: "normal", file: "Previa.woff2", data: encodeBase64(WOFF2) }], agent: "Tú" });
  const before = await store.get();
  const history = store.activity.length;
  const result = await createWebCommit(deps())(input({ fonts: [{ ...captureFonts[0]!, weightRange: [100, 900] }], embedFonts: true }), {});
  const after = await store.get();
  assert.deepEqual(after.fonts, before.fonts);
  assert.equal(store.activity.length, history + 1);
  assert.ok(locate(after, result.id));
  assert.ok(store.undo(store.active, "Tú"));
  assert.deepEqual((await store.get()).fonts, before.fonts);
});

test("un error del lote que cite texto de la página sale genérico; el código es «batch»", async () => {
  const commit = createWebCommit(deps({ batch: async () => Promise.reject(new Error('valor no válido: "Hola CANARIO"')) }));
  const tree = treeOf([{ k: "text", tag: "p", box: { x: 10, y: 10, w: 100, h: 20 }, text: "Hola CANARIO", font: FONT, mixed: false }]);
  await assert.rejects(() => commit(input({ tree }), {}), (e: unknown) => {
    assert.ok(e instanceof WebCommitError);
    assert.equal(e.code, "batch");
    assert.doesNotMatch(e.message, /CANARIO/);
    return true;
  });
});

test("cancelada antes del lote: no se llama al lote", async () => {
  let batches = 0;
  const ac = new AbortController();
  const commit = createWebCommit(deps({ batch: async (p) => (batches++, rpc.batch!(p)) }));
  await assert.rejects(() => commit(input(), { signal: ac.signal, onInsert: () => ac.abort() }), (e: unknown) => e instanceof Error && e.name === "AbortError");
  assert.equal(batches, 0);
});

test("D15: convertir y aplicar el lote van en tramos distintos del bucle (un temporizador de onInsert llega antes del lote)", async () => {
  let turned = false;
  let sawTurn: boolean | null = null;
  const commit = createWebCommit(deps({ batch: (p) => ((sawTurn = turned), rpc.batch!(p)) }));
  await commit(input(), { onInsert: () => void setTimeout(() => (turned = true), 0) });
  assert.equal(sawTurn, true, "webImportOp y applyOps corrieron en el mismo tramo del hilo principal");
});

test("D15: cancelada durante el turno entre convertir y el lote → no se llama al lote", async () => {
  const ctrl = new AbortController();
  let calls = 0;
  const commit = createWebCommit(deps({ batch: (p) => (calls++, rpc.batch!(p)) }));
  await assert.rejects(commit(input(), { signal: ctrl.signal, onInsert: () => void setTimeout(() => ctrl.abort(new Error("cancelada")), 0) }));
  assert.equal(calls, 0);
});
