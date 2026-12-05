import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { CAPTURE_COMPONENTIZE_DEFAULT } from "../../../src/core/editorProtocol.ts";
import { locate, walk } from "../../../src/core/model/tree.ts";
import type { JavNode } from "../../../src/core/model/types.ts";
import { WEB_WARNINGS } from "../../../src/core/web/webImport.ts";
import { parseWebTree, type WebTree } from "../../../src/core/web/webTree.ts";
import { BATCH_LANE } from "../../../src/server/api/batchGuard.ts";
import { CAPTURE_RESULT_KEYS, createCaptureRpc, type CaptureRpcDeps } from "../../../src/server/api/captureRpc.ts";
import { createRpc, type EditorBridge, type Rpc } from "../../../src/server/api/rpc.ts";
import { createWebCommit } from "../../../src/server/api/webCommit.ts";
import { IMPORT_WEB_RESULT_KEYS } from "../../../src/server/api/webRpc.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import type { LiveCaptureResult, LiveCaptureSession } from "../../../src/server/web/captureSource.ts";

// Spec 066 · D7, F3-T6: «Capturar web» componentiza las repeticiones (por defecto) y devuelve `components`
// (`CAPTURE_RESULT_KEYS`). Sesión falsa (sin Chrome ni red) y `createRpc` real con el carril apagado.

const bridge: EditorBridge = { connected: () => true, request: async () => ({ ok: true }) };
const CANARY = "CANARIO-066-fila";
const OWNER = Symbol("dueño");
const FONT = { families: ["Inter"], size: 14, weight: 400, italic: false, lineHeight: null, letterSpacing: 0, color: "rgb(17, 17, 17)", align: "left", transform: "none", decoration: "none" };

/** `n` filas iguales (caja con fondo + texto distinto con el canario). */
function rows(n: number): WebTree {
  const children = Array.from({ length: n }, (_, i) => ({
    k: "box",
    tag: "div",
    box: { x: 0, y: i * 24, w: 600, h: 22 },
    style: { bg: "rgb(245, 245, 245)" },
    children: [{ k: "text", tag: "div", box: { x: 8, y: i * 24 + 2, w: 300, h: 18 }, text: `${CANARY} ${i}`, font: FONT, mixed: false }],
  }));
  const h = Math.max(900, n * 24);
  return parseWebTree({
    v: 2,
    viewport: { w: 1440, h: 900 },
    page: { w: 1440, h, measuredH: h, bg: "rgb(255, 255, 255)" },
    root: { k: "box", tag: "body", box: { x: 0, y: 0, w: 1440, h }, style: {}, children },
    images: [],
    svgs: [],
    counts: { pseudo: 0, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: false, depth: false, height: false, text: false } },
  });
}

const session = (tree: () => WebTree): Pick<LiveCaptureSession, "take"> => ({
  async take(): Promise<LiveCaptureResult> {
    return {
      tree: tree(),
      extras: undefined as unknown as LiveCaptureResult["extras"],
      images: new Map(),
      fonts: [],
      host: "ejemplo.test",
      viewport: { w: 1440, h: 900, dpr: 2 },
      blocked: 0,
      notes: [],
    };
  },
});

let dir = "";
let store: DocStore;
let attachments: AttachmentStore;
let rpc: Rpc;
let batches: Record<PropertyKey, unknown>[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-capture-components-"));
  store = new DocStore(dir);
  await store.init();
  await store.activate(await store.create("Prueba", "blank"));
  attachments = new AttachmentStore(dir);
  await attachments.init();
  rpc = createRpc(store, bridge, attachments);
  batches = [];
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

function make(tree: () => WebTree, extra: Partial<CaptureRpcDeps> = {}) {
  const commit = createWebCommit({
    batch: (p) => (batches.push(p), rpc.batch!(p)),
    attachments,
    setFonts: (p) => rpc.setFonts!(p),
    fontIds: async (id) => Object.keys((await store.get(id)).fonts ?? {}),
    docOf: (id) => store.get(id),
  });
  return createCaptureRpc({ session: session(tree), commit, findSpace: (p) => rpc.findSpace!(p), enabled: true, wait: async () => {}, ...extra });
}

const target = async () => ({ docId: store.active, pageId: (await store.get()).pages[0]!.id });
const signal = () => new AbortController().signal;

function nodesOf(root: JavNode): JavNode[] {
  const out: JavNode[] = [];
  walk([root], (n) => {
    out.push(n);
  });
  return out;
}

test("CAPTURE_RESULT_KEYS = IMPORT_WEB_RESULT_KEYS + components; IMPORT_WEB_RESULT_KEYS sin cambios", () => {
  assert.deepEqual([...CAPTURE_RESULT_KEYS], [...IMPORT_WEB_RESULT_KEYS, "components"]);
  assert.equal(IMPORT_WEB_RESULT_KEYS.includes("components" as never), false);
  assert.equal(CAPTURE_COMPONENTIZE_DEFAULT, true);
});

test("por defecto: 600 filas → 1 componente + 599 instancias, components = 600, aviso y nombres sin texto de la página", async () => {
  const res = await make(() => rows(600)).take(OWNER, { region: "page", delayMs: 0 }, await target(), { signal: signal() });
  assert.deepEqual(Object.keys(res).sort(), [...CAPTURE_RESULT_KEYS].sort());
  assert.equal(res.components, 600);
  assert.ok(res.warnings.includes(WEB_WARNINGS.components(600)));

  const doc = await store.get();
  const frame = locate(doc, res.id)!.node;
  const all = nodesOf(frame);
  const masters = all.filter((n) => (n as { reusable?: boolean }).reusable === true);
  const instances = all.filter((n) => n.type === "instance");
  assert.equal(masters.length, 1);
  assert.equal(instances.length, 599);
  for (const n of [...masters, ...instances]) assert.doesNotMatch(n.name ?? "", new RegExp(CANARY));
  // El texto de la página entra al documento (contenido), pero nunca en el resumen.
  assert.doesNotMatch(JSON.stringify(res), new RegExp(CANARY));
  // La captura pide el carril, pero está apagado: el lote va sin símbolo.
  assert.equal(batches[0]![BATCH_LANE], undefined);
});

test("componentize: false → sin componentes ni instancias y components = 0", async () => {
  const res = await make(() => rows(600)).take(OWNER, { region: "page", delayMs: 0, componentize: false }, await target(), { signal: signal() });
  assert.equal(res.components, 0);
  assert.ok(!res.warnings.includes(WEB_WARNINGS.components(600)));
  const all = nodesOf(locate(await store.get(), res.id)!.node);
  assert.equal(all.filter((n) => n.type === "instance").length, 0);
});

test("menos de 8 repeticiones → components = 0", async () => {
  const res = await make(() => rows(7)).take(OWNER, { region: "page", delayMs: 0 }, await target(), { signal: signal() });
  assert.equal(res.components, 0);
});

test("dos capturas seguidas en el mismo documento: los ids web-c{n} no chocan (collectIds del destino)", async () => {
  const rpcCap = make(() => rows(20));
  const a = await rpcCap.take(OWNER, { region: "page", delayMs: 0 }, await target(), { signal: signal() });
  const b = await rpcCap.take(OWNER, { region: "page", delayMs: 0 }, await target(), { signal: signal() });
  assert.equal(a.components, 20);
  assert.equal(b.components, 20);
  const doc = await store.get();
  const ids = new Set<string>();
  walk(doc.pages[0]!.children, (n) => {
    assert.equal(ids.has(n.id), false, `id repetido ${n.id}`);
    ids.add(n.id);
  });
  const roots = nodesOf(locate(doc, b.id)!.node).filter((n) => (n as { reusable?: boolean }).reusable === true);
  assert.equal(roots.length, 1);
  assert.notEqual(roots[0]!.id, "web-c1");
});

test("componentize no booleano → convert, sin tocar la sesión ni el documento", async () => {
  let taken = 0;
  const cap = createCaptureRpc({
    session: { take: async () => (taken++, Promise.reject(new Error("no"))) },
    commit: async () => assert.fail("no debe llegar al lote"),
    findSpace: async () => ({ x: 0, y: 0 }),
    enabled: true,
    wait: async () => {},
  });
  await assert.rejects(
    cap.take(OWNER, { region: "page", delayMs: 0, componentize: "sí" as unknown as boolean }, await target(), { signal: signal() }),
    (e: unknown) => (e as { code?: string }).code === "convert",
  );
  assert.equal(taken, 0);
});
