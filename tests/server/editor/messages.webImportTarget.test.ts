import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { WebSocket } from "ws";
import { EventEmitter } from "node:events";
import type { AgentRunner } from "../../../src/server/agents/runner.ts";
import { createRpc, type EditorBridge, type Rpc } from "../../../src/server/api/rpc.ts";
import { createWebRpc, WEB_TARGET_GONE_MESSAGE } from "../../../src/server/api/webRpc.ts";
import type { EditorHub } from "../../../src/server/editor/hub.ts";
import { createEditorMessageHandler, type EditorMessage } from "../../../src/server/editor/messages.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import type { WebCapture } from "../../../src/server/web/types.ts";

// #15: el destino de «Importar web» se fija en el servidor antes de la primera espera (documento activo y página de la
// ventana que pide). Activar otro documento o página durante la captura no desvía las capas.

const bridge: EditorBridge = { connected: () => true, request: async () => ({ ok: true }) };
const BASIC = readFileSync(join(import.meta.dirname, "../../fixtures/web/basic.json"), "utf8");

let dir = "";
let store: DocStore;
let rpc: Rpc;
let a = "";
let b = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-webtarget-"));
  store = new DocStore(dir);
  await store.init();
  a = await store.create("A", "blank");
  b = await store.create("B", "blank");
  await store.activate(a);
  const attachments = new AttachmentStore(dir);
  await attachments.init();
  rpc = createRpc(store, bridge, attachments);
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

function socket() {
  const sent: Record<string, unknown>[] = [];
  const ws = Object.assign(new EventEmitter(), { send: (s: string) => sent.push(JSON.parse(s) as Record<string, unknown>) }) as unknown as WebSocket;
  return { ws, sent };
}

/** Handler real con captura retenida: `release()` la resuelve con `basic.json`. */
function setup(visibleDocument?: () => string | undefined, onCapture?: () => void) {
  let release: () => void = () => {};
  const importer = {
    busy: () => false,
    capture: () =>
      new Promise<WebCapture>((resolve) => {
        onCapture?.();
        release = () => resolve({ tree: BASIC, images: new Map(), origin: "http://localhost:3000", blocked: 0 });
      }),
  };
  const web = createWebRpc({
    importer,
    batch: (p) => rpc.batch!(p),
    findSpace: (p) => rpc.findSpace!(p),
    attachments: { save: async () => ({ id: "x", width: 1, height: 1 }) },
    runner: { isChatAgent: () => false, readOnlyOf: () => false, groupDocOf: () => null },
    enabled: true,
    importLane: false,
    docOf: (id) => store.get(id),
  });
  const hub = { humans: { get: () => undefined }, ...(visibleDocument ? { visibleDocument } : {}) } as unknown as EditorHub;
  const handle = createEditorMessageHandler({ hub, rpc, store, agents: {} as AgentRunner, launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"], web });
  return { handle, release: () => release() };
}

const tick = () => new Promise((r) => setTimeout(r, 5));
let importMsg = {} as EditorMessage;
beforeEach(async () => {
  // La ventana manda lo que muestra (A y su primera página); campos extra como `parentId` se ignoran.
  importMsg = { type: "web:import", ref: "r1", url: "localhost:3000", device: "desktop", docId: a, page: (await store.get(a)).pages[0]!.id, parentId: "x" } as unknown as EditorMessage;
});
const rootsOf = async (doc: string) => (await store.get(doc)).pages.map((p) => p.children.length);
const replyOf = (sent: Record<string, unknown>[]) => sent.find((m) => m.type === "web:imported")!;

test("activar otro documento durante la captura: las capas van a A, B queda intacto y un solo Deshacer", async () => {
  const { handle, release } = setup();
  const s = socket();
  const done = handle(s.ws, importMsg);
  await tick();
  await store.activate(b);
  release();
  await done;
  assert.equal(replyOf(s.sent).ok, true, String(replyOf(s.sent).error));
  assert.deepEqual(await rootsOf(a), [1]);
  assert.deepEqual(await rootsOf(b), [0]);
  await rpc.undo!({ docId: a });
  assert.deepEqual(await rootsOf(a), [0]);
});

test("cambiar de página durante la captura: las capas van a la página original", async () => {
  await rpc.batch!({ docId: a, ops: [{ op: "addPage", name: "Dos" }] });
  const doc = await store.get(a);
  const [first, second] = doc.pages;
  await store.setActivePage(a, first!.id);
  const { handle, release } = setup();
  const s = socket();
  const done = handle(s.ws, importMsg);
  await tick();
  await store.setActivePage(a, second!.id);
  release();
  await done;
  assert.equal(replyOf(s.sent).ok, true, String(replyOf(s.sent).error));
  assert.deepEqual(await rootsOf(a), [1, 0]);
});

test("si se elimina la página de destino: se informa el motivo y no se escribe en otra página", async () => {
  await rpc.batch!({ docId: a, ops: [{ op: "addPage", name: "Dos" }] });
  const doc = await store.get(a);
  const [first, second] = doc.pages;
  await store.setActivePage(a, second!.id);
  const { handle, release } = setup();
  const s = socket();
  const done = handle(s.ws, { ...importMsg, page: second!.id } as unknown as EditorMessage);
  await tick();
  await store.setActivePage(a, first!.id);
  await rpc.batch!({ docId: a, ops: [{ op: "deletePage", page: second!.id }] });
  const selection = [...store.selection];
  release();
  await done;
  assert.deepEqual(replyOf(s.sent), { type: "web:imported", ref: "r1", ok: false, error: WEB_TARGET_GONE_MESSAGE });
  assert.deepEqual(await rootsOf(a), [0]);
  assert.deepEqual(await rootsOf(b), [0]);
  assert.deepEqual(store.selection, selection);
});

test("#23: si este socket aún muestra otro proyecto, se rechaza sin escribir en el activo", async () => {
  const { handle } = setup(() => undefined);
  const s = socket();
  await handle(s.ws, importMsg);
  assert.deepEqual(replyOf(s.sent), { type: "web:imported", ref: "r1", ok: false, error: "Cambió el documento. La importación no se inició; vuelve a intentarlo." });
  assert.deepEqual(await rootsOf(a), [0]);
  assert.deepEqual(await rootsOf(b), [0]);
});

test("#23: con el activo visible en este socket, la importación se fija en él", async () => {
  const { handle, release } = setup(() => a);
  const s = socket();
  const done = handle(s.ws, importMsg);
  await tick();
  release();
  await done;
  assert.equal(replyOf(s.sent).ok, true, String(replyOf(s.sent).error));
  assert.deepEqual(await rootsOf(a), [1]);
});

// Revisión de #15: el último snapshot ENVIADO no es lo que la ventana ya pintó. La ventana manda el documento y la
// página que muestra; el servidor solo los compara con su estado y rechaza antes de lanzar Chrome.
test("#15: el servidor ya envió B pero la ventana aún muestra A → se rechaza sin capturar ni escribir", async () => {
  await store.activate(b);
  let captured = 0;
  const { handle } = setup(() => b, () => { captured++; });
  const s = socket();
  const pageA = (await store.get(a)).pages[0]!.id;
  await handle(s.ws, { ...importMsg, docId: a, page: pageA } as unknown as EditorMessage);
  assert.deepEqual(replyOf(s.sent), { type: "web:imported", ref: "r1", ok: false, error: "Cambió el documento. La importación no se inició; vuelve a intentarlo." });
  assert.equal(captured, 0);
  assert.deepEqual(await rootsOf(a), [0]);
  assert.deepEqual(await rootsOf(b), [0]);
});

test("#15: sin documento o página del cliente se rechaza; nunca se toma el activo por defecto", async () => {
  let captured = 0;
  const { handle } = setup(() => a, () => { captured++; });
  const pageA = (await store.get(a)).pages[0]!.id;
  for (const extra of [{}, { docId: a }, { page: pageA }, { docId: a, page: 7 }, { docId: a, page: "otra" }]) {
    const s = socket();
    await handle(s.ws, { type: "web:import", ref: "r1", url: "localhost:3000", device: "desktop", ...extra } as unknown as EditorMessage);
    assert.equal(replyOf(s.sent).ok, false, JSON.stringify(extra));
  }
  assert.equal(captured, 0);
  assert.deepEqual(await rootsOf(a), [0]);
});
