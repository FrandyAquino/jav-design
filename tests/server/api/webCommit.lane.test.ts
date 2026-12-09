import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { EDITOR_SIGNATURE } from "../../../src/core/agents/signature.ts";
import { PAGE_NAME_MAX } from "../../../src/core/model/pages.ts";
import { locate, walk } from "../../../src/core/model/tree.ts";
import { MAX_CREATED_IMPORT_LANE, MAX_CREATED_PER_BATCH } from "../../../src/core/operations/limits.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { capturePageName, WEB_WARNINGS } from "../../../src/core/web/webImport.ts";
import { parseWebTree, WEB_LIMITS, WEB_LIMITS_LANE, webTreeCutByNodes, type WebTree } from "../../../src/core/web/webTree.ts";
import { BATCH_LANE, IMPORT_LANE_ENABLED, laneMaxCreated } from "../../../src/server/api/batchGuard.ts";
import { createRpc, type EditorBridge, type Rpc } from "../../../src/server/api/rpc.ts";
import { capturePageLabel, createWebCommit, type CommitInput } from "../../../src/server/api/webCommit.ts";
import { createWebRpc, IMPORT_WEB_RESULT_KEYS } from "../../../src/server/api/webRpc.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { isLaneTree, markLaneTree } from "../../../src/server/web/extractV2.ts";
import type { WebLaneCaptureRequest } from "../../../src/server/web/importer.ts";
import type { WebCapture } from "../../../src/server/web/types.ts";

// Spec 066 · D7, F3-T6: carril de importación y página nueva «Captura · {host}» en el lote compartido. Sin Chrome ni
// red. `IMPORT_LANE_ENABLED` sigue apagado (F3-T4 sin veredicto aprobado): las pruebas del carril lo encienden por
// inyección (`importLane: true`) y usan un `batch` que hace lo que `rpc.batch` haría con el carril encendido
// (`laneMaxCreated(p[BATCH_LANE], true)`), con el mismo `DocStore` (un commit, un ⌘Z).

const bridge: EditorBridge = { connected: () => true, request: async () => ({ ok: true }) };
const CANARY = "CANARIO-066-carril";

/** `n` cajas pintadas en rejilla bajo la raíz; cada una con el canario en un texto si `text`. */
function boxesJson(n: number): string {
  const children = Array.from({ length: n }, (_, i) => ({
    k: "box",
    tag: "div",
    box: { x: (i % 100) * 10, y: Math.floor(i / 100) * 10, w: 8, h: 8 },
    style: { bg: "rgb(200, 10, 10)" },
    children: [],
  }));
  const h = Math.max(900, Math.ceil(n / 100) * 10 + 10);
  return JSON.stringify({
    v: 2,
    viewport: { w: 1440, h: 900 },
    page: { w: 1440, h, measuredH: h, bg: "rgb(255, 255, 255)" },
    root: { k: "box", tag: "body", box: { x: 0, y: 0, w: 1440, h }, style: {}, children: [{ k: "text", tag: "p", box: { x: 0, y: 0, w: 200, h: 20 }, text: CANARY, font: { families: ["Inter"], size: 14, weight: 400, italic: false, lineHeight: null, letterSpacing: 0, color: "rgb(0, 0, 0)", align: "left", transform: "none", decoration: "none" }, mixed: false }, ...children] },
    images: [],
    svgs: [],
    counts: { pseudo: 0, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: false, depth: false, height: false, text: false } },
  });
}

/** Árbol tal como lo deja `extractV2` con el carril: validado con `WEB_LIMITS_LANE` y marcado. */
const laneTree = (n: number) => markLaneTree(parseWebTree(boxesJson(n), { limits: WEB_LIMITS_LANE }));

let dir = "";
let store: DocStore;
let attachments: AttachmentStore;
let rpc: Rpc;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-webcommit-lane-"));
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

type Params = Record<PropertyKey, unknown>;

/** `rpc.batch` con el carril encendido: mismo tope que pondría `rpc.ts` y un solo commit en el `DocStore`. */
function laneBatch() {
  const calls: Params[] = [];
  const batch = async (p: Params) => {
    calls.push(p);
    const docId = typeof p.docId === "string" ? p.docId : store.active;
    const before = await store.get(docId);
    const maxCreated = laneMaxCreated(p[BATCH_LANE], true);
    const res = applyOps(before, p.ops as Op[], { ...(typeof p.page === "string" ? { page: p.page } : {}), ...(maxCreated !== undefined ? { maxCreated } : {}) });
    await store.commit(docId, res.doc, { agent: String(p.agent), summary: String(p.intent), nodeIds: res.changed });
    return { bindings: res.bindings };
  };
  return { batch, calls };
}

const input = (tree: WebTree, over: Partial<CommitInput> = {}): CommitInput => ({
  tree,
  images: new Map(),
  name: "ejemplo.test · Captura 1440×900",
  label: "Capturar web",
  placement: { docId: store.active, parentId: null, x: 40, y: 50 },
  agent: EDITOR_SIGNATURE,
  embedFonts: false,
  origin: "ejemplo.test",
  blocked: 0,
  device: "desktop",
  ...over,
});

const countIn = (node: { children?: unknown[] }) => {
  let n = 0;
  walk([node as never], () => {
    n++;
  });
  return n;
};

test("el carril sigue apagado (F3-T4 sin veredicto aprobado)", () => {
  assert.equal(IMPORT_LANE_ENABLED, false);
});

test("árbol truncado por el carril → página nueva «Captura · {host}» con ~10 000 nodos, aviso page y un solo ⌘Z", async () => {
  const tree = laneTree(10_200);
  assert.ok(webTreeCutByNodes(tree) && isLaneTree(tree));
  const { batch, calls } = laneBatch();
  const docId = store.active;
  const pinned = (await store.get(docId)).pages[0]!.id;
  const commit = createWebCommit({ batch, attachments, docOf: (id) => store.get(id), importLane: true });
  const before = store.activity.length;
  const res = await commit(input(tree, { lane: true, host: "ejemplo.test", placement: { docId, page: pinned, parentId: null, x: 40, y: 50 } }), {});

  assert.equal(calls.length, 1, "un solo lote");
  assert.equal(calls[0]![BATCH_LANE], "import");
  assert.equal(Object.hasOwn(calls[0]!, "lane"), false, "nunca la clave de texto");
  const ops = calls[0]!.ops as Op[];
  assert.deepEqual(ops.map((o) => o.op), ["addPage", "insert"]);

  const doc = await store.get(docId);
  assert.equal(doc.pages.length, 2);
  const page = doc.pages[1]!;
  assert.equal(page.name, capturePageName("ejemplo.test"));
  assert.equal(page.name, "Captura · ejemplo.test");
  const found = locate(doc, res.id);
  assert.equal(found?.page.id, page.id, "el frame está en la página nueva");
  assert.deepEqual(doc.pages[0]!.children, [], "la página fijada no recibe nada");
  const nodes = countIn(found!.node);
  assert.ok(nodes > MAX_CREATED_PER_BATCH, `más que el tope de siempre (${nodes})`);
  assert.ok(nodes <= MAX_CREATED_IMPORT_LANE, `dentro del carril (${nodes})`);
  assert.equal(found!.node.x, 0);
  assert.equal(found!.node.y, 0);

  assert.equal(res.warnings[0], WEB_WARNINGS.page("ejemplo.test"));
  assert.deepEqual(Object.keys(res).sort(), [...IMPORT_WEB_RESULT_KEYS].sort());
  assert.doesNotMatch(JSON.stringify(res), new RegExp(CANARY));
  assert.doesNotMatch(page.name, new RegExp(CANARY));

  assert.equal(store.activity.length - before, 1, "un commit");
  assert.equal(store.undo(docId, EDITOR_SIGNATURE), true);
  const undone = await store.get(docId);
  assert.equal(undone.pages.length, 1, "⌘Z quita la página y el frame a la vez");
  assert.equal(locate(undone, res.id), null);
});

test("página parcial aceptada: el carril autorizado conserva su tope y la página elegida", async () => {
  const tree = laneTree(10_200);
  assert.ok(webTreeCutByNodes(tree));
  const { batch, calls } = laneBatch();
  const docId = store.active;
  const page = (await store.get(docId)).pages[0]!.id;
  const commit = createWebCommit({batch, attachments, docOf: id => store.get(id), importLane:true});
  const result = await commit(input(tree, {lane:true, fullPage:true, placement:{docId, page, parentId:null}}), {});
  assert.equal(calls[0]![BATCH_LANE], "import");
  const doc = await store.get(docId);
  assert.equal(doc.pages.length,1);
  const found = locate(doc,result.id)!;
  assert.equal(found.page.id,page);
  assert.ok(countIn(found.node) <= MAX_CREATED_IMPORT_LANE);
  assert.ok(store.undo(docId,EDITOR_SIGNATURE));
  assert.equal(locate(await store.get(docId),result.id),null);
});

test("sin truncar → en la página fijada, con el carril en el lote y sin aviso page", async () => {
  const tree = laneTree(300);
  assert.equal(webTreeCutByNodes(tree), false);
  const { batch, calls } = laneBatch();
  const docId = store.active;
  const pinned = (await store.get(docId)).pages[0]!.id;
  const commit = createWebCommit({ batch, attachments, docOf: (id) => store.get(id), importLane: true });
  const res = await commit(input(tree, { lane: true, host: "ejemplo.test", placement: { docId, page: pinned, parentId: null, x: 40, y: 50 } }), {});
  assert.equal(calls[0]![BATCH_LANE], "import");
  assert.deepEqual((calls[0]!.ops as Op[]).map((o) => o.op), ["insert"]);
  const doc = await store.get(docId);
  assert.equal(doc.pages.length, 1);
  assert.equal(locate(doc, res.id)?.page.id, pinned);
  assert.ok(!res.warnings.some((w) => w.startsWith("La captura no cabía")));
});

test("árbol cortado con los topes de siempre (no del carril) → nunca abre página nueva", async () => {
  const tree = parseWebTree(boxesJson(3000));
  assert.ok(webTreeCutByNodes(tree));
  assert.equal(isLaneTree(tree), false);
  const { batch, calls } = laneBatch();
  const commit = createWebCommit({ batch, attachments, docOf: (id) => store.get(id), importLane: true });
  await commit(input(tree, { lane: true, host: "ejemplo.test" }), {});
  assert.deepEqual((calls[0]!.ops as Op[]).map((o) => o.op), ["insert"]);
  assert.equal((await store.get()).pages.length, 1);
});

test("árbol sin validar con el carril: se valida con WEB_LIMITS_LANE y se marca (no los topes de siempre)", async () => {
  const { batch, calls } = laneBatch();
  const commit = createWebCommit({ batch, attachments, docOf: (id) => store.get(id), importLane: true });
  const raw = JSON.parse(boxesJson(10_200)) as WebTree;
  await commit(input(raw, { lane: true, host: "ejemplo.test" }), {});
  assert.deepEqual((calls[0]!.ops as Op[]).map((o) => o.op), ["addPage", "insert"]);
});

test("carril apagado (por defecto): rpc.batch real, sin símbolo, sin página nueva y topes de siempre", async () => {
  const seen: Params[] = [];
  const commit = createWebCommit({ batch: (p) => (seen.push(p), rpc.batch!(p)), attachments, docOf: (id) => store.get(id) });
  const res = await commit(input(laneTree(10_200), { lane: true, host: "ejemplo.test" }), {});
  assert.equal(seen[0]![BATCH_LANE], undefined);
  assert.deepEqual((seen[0]!.ops as Op[]).map((o) => o.op), ["insert"]);
  const doc = await store.get();
  assert.equal(doc.pages.length, 1);
  assert.ok(countIn(locate(doc, res.id)!.node) <= MAX_CREATED_PER_BATCH);
  assert.ok(!res.warnings.some((w) => w.startsWith("La captura no cabía")));
});

test("sin `lane` del llamador (MCP) aunque el carril esté encendido: sin símbolo ni página nueva", async () => {
  const { batch, calls } = laneBatch();
  const commit = createWebCommit({ batch, attachments, docOf: (id) => store.get(id), importLane: true });
  await commit(input(laneTree(10_200), { host: "ejemplo.test" }), {}).catch(() => {});
  assert.equal(calls[0]![BATCH_LANE], undefined);
  assert.deepEqual((calls[0]!.ops as Op[]).map((o) => o.op), ["insert"]);
});

test("nombre de la página nueva: único («… 2»), dentro de PAGE_NAME_MAX y null sin sitio para más páginas", async () => {
  await rpc.batch!({ ops: [{ op: "addPage", name: "Captura · ejemplo.test" }] });
  const doc = await store.get();
  assert.equal(capturePageLabel(doc, "ejemplo.test"), "ejemplo.test 2");
  const long = `${"a".repeat(70)}.test`;
  const label = capturePageLabel(doc, long)!;
  assert.ok(capturePageName(label).length <= PAGE_NAME_MAX, capturePageName(label));
  const full = { pages: Array.from({ length: 50 }, (_, i) => ({ id: `p${i}`, name: `P ${i}`, children: [] })) };
  assert.equal(capturePageLabel(full as never, "ejemplo.test"), null);
  // Documento ilegible (`docOf` falló o no existe): sin sus páginas no hay nombre único → sin página nueva.
  assert.equal(capturePageLabel(null, "ejemplo.test"), null);

  const { batch } = laneBatch();
  const commit = createWebCommit({ batch, attachments, docOf: (id) => store.get(id), importLane: true });
  const res = await commit(input(laneTree(10_200), { lane: true, host: "ejemplo.test" }), {});
  const after = await store.get();
  assert.equal(after.pages.at(-1)!.name, "Captura · ejemplo.test 2");
  assert.equal(locate(after, res.id)?.page.id, after.pages.at(-1)!.id);
  assert.equal(res.warnings[0], WEB_WARNINGS.page("ejemplo.test 2"));
});

// ── webRpc: el carril solo para «Importar web» de la persona (WS), nunca para `importWeb` del MCP ──

function fakeImporter(tree: string) {
  const reqs: WebLaneCaptureRequest[] = [];
  return {
    reqs,
    importer: {
      busy: () => false,
      async capture(req: WebLaneCaptureRequest): Promise<WebCapture> {
        reqs.push(req);
        // Como el importador real: con el carril, árbol v2 validado con WEB_LIMITS_LANE y marcado.
        const parsed = req.lane === true ? laneTree(10_200) : parseWebTree(tree);
        return { tree, parsed, images: new Map(), origin: "https://ejemplo.test", blocked: 0 };
      },
    },
  };
}

const runner = { isChatAgent: () => false, readOnlyOf: () => false, groupDocOf: () => null };

test("importWeb del MCP (POST /api/rpc): sin carril ni página nueva aunque el carril esté encendido; topes de siempre", async () => {
  const { importer, reqs } = fakeImporter(boxesJson(10_200));
  const { batch, calls } = laneBatch();
  const web = createWebRpc({ importer, batch, findSpace: async () => ({ x: 0, y: 0 }), attachments, runner, enabled: true, docOf: (id) => store.get(id), importLane: true });
  const res = await web.http.importWeb({ url: "https://ejemplo.test/", agent: EDITOR_SIGNATURE });
  assert.equal(reqs[0]!.lane, undefined);
  assert.equal(calls[0]![BATCH_LANE], undefined);
  assert.deepEqual((calls[0]!.ops as Op[]).map((o) => o.op), ["insert"]);
  assert.deepEqual(Object.keys(res).sort(), [...IMPORT_WEB_RESULT_KEYS].sort());
  assert.ok(countIn(locate(await store.get(), res.id)!.node) <= MAX_CREATED_PER_BATCH);
});

test("web:import de la persona (firma «Tú», embedFonts): carril en el importador y en el lote; resultado con IMPORT_WEB_RESULT_KEYS", async () => {
  const { importer, reqs } = fakeImporter(boxesJson(10));
  const { batch, calls } = laneBatch();
  const web = createWebRpc({ importer, batch, findSpace: async () => ({ x: 0, y: 0 }), attachments, runner, enabled: true, docOf: (id) => store.get(id), importLane: true });
  const res = await web.runWebImport({ url: "https://ejemplo.test/", agent: EDITOR_SIGNATURE, embedFonts: true });
  assert.equal(reqs[0]!.lane, true);
  assert.equal(calls[0]![BATCH_LANE], "import");
  assert.deepEqual((calls[0]!.ops as Op[]).map((o) => o.op), ["addPage", "insert"]);
  assert.equal((await store.get()).pages.at(-1)!.name, "Captura · ejemplo.test");
  assert.deepEqual(Object.keys(res).sort(), [...IMPORT_WEB_RESULT_KEYS].sort());

  // Con el carril apagado (por defecto), ni la persona lo recibe.
  const off = fakeImporter(boxesJson(10));
  const plain = laneBatch();
  const web2 = createWebRpc({ importer: off.importer, batch: plain.batch, findSpace: async () => ({ x: 0, y: 0 }), attachments, runner, enabled: true });
  await web2.runWebImport({ url: "https://ejemplo.test/", agent: EDITOR_SIGNATURE, embedFonts: true });
  assert.equal(off.reqs[0]!.lane, undefined);
  assert.equal(plain.calls[0]![BATCH_LANE], undefined);
});

test("una firma de agente con embedFonts no recibe el carril", async () => {
  const { importer, reqs } = fakeImporter(boxesJson(10));
  const { batch, calls } = laneBatch();
  const web = createWebRpc({ importer, batch, findSpace: async () => ({ x: 0, y: 0 }), attachments, runner, enabled: true, importLane: true });
  await web.runWebImport({ url: "https://ejemplo.test/", agent: "Codex", embedFonts: true });
  assert.equal(reqs[0]!.lane, undefined);
  assert.equal(calls[0]![BATCH_LANE], undefined);
});

test("WEB_LIMITS sin cambios fuera del carril", () => {
  assert.equal(WEB_LIMITS.maxNodes < WEB_LIMITS_LANE.maxNodes, true);
});

test("documento de destino ilegible (docOf falla) con el carril: sin página nueva, el frame va a la página fijada", async () => {
  const { batch, calls } = laneBatch();
  const commit = createWebCommit({
    batch,
    attachments,
    docOf: async () => {
      throw new Error("sin documento");
    },
    importLane: true,
  });
  await commit(input(laneTree(10_200), { lane: true, host: "ejemplo.test" }), {}).catch(() => {});
  assert.equal((calls[0]!.ops as Op[]).some((o) => o.op === "addPage"), false);
});
