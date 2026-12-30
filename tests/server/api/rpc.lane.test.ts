import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { EDITOR_ORIGIN } from "../../../src/server/api/editorOrigin.ts";
import type { WebSocket } from "ws";
import { MAX_CREATED_IMPORT_LANE, MAX_CREATED_PER_BATCH } from "../../../src/core/operations/limits.ts";
import type { Op } from "../../../src/core/operations/ops.ts";
import type { AgentRunner } from "../../../src/server/agents/runner.ts";
import { BATCH_LANE, IMPORT_LANE_ENABLED, LANE_PARAM_MESSAGE, laneMaxCreated } from "../../../src/server/api/batchGuard.ts";
import { createRpc, type Rpc } from "../../../src/server/api/rpc.ts";
import type { EditorHub } from "../../../src/server/editor/hub.ts";
import { createEditorMessageHandler, type EditorMessage } from "../../../src/server/editor/messages.ts";
import { createAccessPolicy } from "../../../src/server/http/access.ts";
import { createHttpHandler } from "../../../src/server/http/router.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { GoogleFontCache } from "../../../src/server/storage/fontCache.ts";

// Spec 066 · F3-T3: el carril de importación (`BATCH_LANE`) solo lo ponen llamadas internas del servidor. Ni
// `POST /api/rpc`, ni el WS `ops`, ni el MCP pueden pedirlo; apagado hasta F3-T4/F3-T6.

let dir = "";
let store: DocStore;
let attachments: AttachmentStore;
let rpc: Rpc;
let docId = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-rpc-lane-"));
  store = new DocStore(join(dir, "docs"));
  await store.init();
  docId = await store.create("Carril", "blank");
  await store.activate(docId);
  attachments = new AttachmentStore(store.dir);
  await attachments.init();
  rpc = createRpc(store, { connected: () => false, request: async () => null }, attachments);
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

/** Un `insert` de un frame con `total - 1` rectángulos (`total` nodos creados). */
function bigInsert(total: number): Op {
  const children = Array.from({ length: total - 1 }, (_, i) => ({ type: "rect", x: i % 100, y: Math.floor(i / 100), width: 1, height: 1 }));
  return { op: "insert", node: { type: "frame", name: "Importación", width: 100, height: 100, children } };
}

const nodeCount = async () => (await store.get(docId)).pages[0]!.children.length;

test("el carril está apagado y solo «import» con el carril encendido sube el tope", () => {
  assert.equal(IMPORT_LANE_ENABLED, false);
  assert.equal(laneMaxCreated("import"), undefined);
  assert.equal(laneMaxCreated("import", true), MAX_CREATED_IMPORT_LANE);
  for (const other of [undefined, null, "IMPORT", "import ", 1, { lane: "import" }]) assert.equal(laneMaxCreated(other, true), undefined, String(other));
  // Un símbolo no sobrevive a JSON: nada que llegue serializado puede traerlo.
  const viaJson = JSON.parse(JSON.stringify({ [BATCH_LANE]: "import", ops: [] })) as Record<PropertyKey, unknown>;
  assert.equal(viaJson[BATCH_LANE], undefined);
});

test("rpc.batch: la clave de texto `lane` se rechaza antes de tocar el documento", async () => {
  for (const lane of ["import", "otra", null, true]) {
    await assert.rejects(rpc.batch!({ docId, lane, ops: [bigInsert(2)] }), { message: LANE_PARAM_MESSAGE }, String(lane));
  }
  // Ni siquiera junto al símbolo: la clave de texto manda el rechazo.
  await assert.rejects(rpc.batch!({ docId, lane: "import", [BATCH_LANE]: "import", ops: [bigInsert(2)] }), { message: LANE_PARAM_MESSAGE });
  assert.equal(await nodeCount(), 0);
});

test("rpc.batch: sin carril, 2001 nodos dan el error de siempre; 2000 entran en un commit", async () => {
  await assert.rejects(rpc.batch!({ docId, ops: [bigInsert(MAX_CREATED_PER_BATCH + 1)] }), /el lote crea más de 2000 nodos/);
  assert.equal(await nodeCount(), 0);
  await rpc.batch!({ docId, ops: [bigInsert(MAX_CREATED_PER_BATCH)] });
  assert.equal(await nodeCount(), 1);
});

test("rpc.batch: con el carril apagado, el símbolo interno no sube el tope", async () => {
  await assert.rejects(rpc.batch!({ docId, [BATCH_LANE]: "import", ops: [bigInsert(MAX_CREATED_PER_BATCH + 1)] }), /el lote crea más de 2000 nodos/);
  assert.equal(await nodeCount(), 0);
});

test("POST /api/rpc con {lane: \"import\"} → rechazo y sin commit", async () => {
  const fonts = new GoogleFontCache({ dir: join(dir, "fonts"), offline: true });
  let handler: ReturnType<typeof createHttpHandler>;
  const server = createServer((req, res) => void handler(req, res));
  try {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    handler = createHttpHandler({ access: createAccessPolicy(port, null), rpc, store, attachments, fonts, dist: dir });
    const post = async (params: Record<string, unknown>) => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-jav-client": "mcp" },
        body: JSON.stringify({ method: "batch", params }),
      });
      return (await res.json()) as { ok: boolean; error?: string };
    };
    assert.deepEqual(await post({ docId, lane: "import", ops: [bigInsert(2)] }), { ok: false, error: LANE_PARAM_MESSAGE });
    // Con muchos nodos tampoco: el rechazo llega antes que el tope.
    assert.deepEqual(await post({ docId, lane: "import", ops: [bigInsert(MAX_CREATED_PER_BATCH + 1)] }), { ok: false, error: LANE_PARAM_MESSAGE });
    assert.equal(await nodeCount(), 0);
    // El mismo lote sin `lane` entra.
    assert.equal((await post({ docId, ops: [bigInsert(2)] })).ok, true);
    assert.equal(await nodeCount(), 1);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

function wsHandler(batch: Rpc["batch"]) {
  const sent: Record<string, unknown>[] = [];
  const ws = { send: (s: string) => sent.push(JSON.parse(s) as Record<string, unknown>) } as unknown as WebSocket;
  const handle = createEditorMessageHandler({
    hub: {} as EditorHub,
    rpc: { batch } as Rpc,
    store: { active: docId } as DocStore,
    agents: {} as AgentRunner,
    launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"],
  });
  return { ws, sent, handle };
}

test("WS ops con `lane`: se ignora, no llega a rpc.batch (espía) ni como texto ni como carril", async () => {
  const calls: Record<PropertyKey, unknown>[] = [];
  const { ws, sent, handle } = wsHandler(async (p) => {
    calls.push(p);
    return { ok: true };
  });
  const msg = { type: "ops", ref: "r1", docId, ops: [bigInsert(2)], lane: "import", [String(BATCH_LANE)]: "import" } as unknown as EditorMessage;
  await handle(ws, msg);
  assert.equal(calls.length, 1);
  const params = calls[0]!;
  assert.equal(Object.hasOwn(params, "lane"), false);
  assert.equal(params[BATCH_LANE], undefined);
  assert.deepEqual(Object.getOwnPropertySymbols(params), [EDITOR_ORIGIN], "solo la marca de que viene del editor");
  assert.deepEqual(sent, [{ type: "ops:result", ref: "r1", ok: true }]);
});

test("WS ops con `lane` y 2001 nodos: el lote sigue con el tope de 2000", async () => {
  const { ws, sent, handle } = wsHandler((p) => rpc.batch!(p));
  await handle(ws, { type: "ops", ref: "r2", docId, ops: [bigInsert(MAX_CREATED_PER_BATCH + 1)], lane: "import" } as unknown as EditorMessage);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.ok, false);
  assert.match(String(sent[0]!.error), /el lote crea más de 2000 nodos/);
  assert.equal(await nodeCount(), 0);
});

test("MCP: el esquema de jav_batch_design no declara `lane`", () => {
  const source = readFileSync(new URL("../../../src/server/mcp.ts", import.meta.url), "utf8");
  const start = source.indexOf('"jav_batch_design"');
  assert.ok(start > 0);
  const end = source.indexOf("server.registerTool(", start);
  const block = source.slice(start, end);
  assert.match(block, /inputSchema/);
  assert.doesNotMatch(block, /\blane\b/);
  // Ninguna herramienta ni el carril interno salen del servidor por el MCP.
  assert.doesNotMatch(source, /BATCH_LANE|batchLane|IMPORT_LANE/);
});
