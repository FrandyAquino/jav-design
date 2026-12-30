import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { WebSocket } from "ws";
import { isEditorDocumentEdit } from "../../../src/core/editorProtocol.ts";
import { collectIds } from "../../../src/core/model/tree.ts";
import { applyDocumentDelta, type DocumentDelta } from "../../../src/core/operations/documentDelta.ts";
import { assignPasteIds } from "../../../src/editor/state/importFig.ts";
import { runPenPasteJob } from "../../../src/editor/services/penPaste.ts";
import { createRpc } from "../../../src/server/api/rpc.ts";
import { EditorHub } from "../../../src/server/editor/hub.ts";
import { createEditorMessageHandler, type EditorMessage } from "../../../src/server/editor/messages.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { pngBytes } from "../../helpers/figFixtures.ts";

const agent = "Tú";
async function session(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "jav-pen-test-"));
  const store = new DocStore(dir);
  await store.init();
  const docId = await store.create("Pen", "blank");
  await store.activate(docId);
  const page = store.activePage(docId);
  const attachments = new AttachmentStore(dir);
  await attachments.init();
  const rpc = createRpc(store, { connected: () => false, request: async () => null }, attachments);
  const hub = new EditorHub(store);
  const sent: { type: string; revision: number; delta: DocumentDelta; ok: boolean; error?: string; ref?: string }[] = [];
  const ws = { readyState: 1, OPEN: 1, bufferedAmount: 0, send: (data: string) => sent.push(JSON.parse(data)) } as unknown as WebSocket;
  hub.add(ws);
  hub.subscribe(ws, 1);
  await hub.sendDoc();
  const handle = createEditorMessageHandler({ store, hub, rpc } as Parameters<typeof createEditorMessageHandler>[0]);
  t.after(async () => {
    hub.remove(ws);
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  });
  let sequence = 0;
  const request = async (body: Record<string, unknown>) => {
    const ref = `pen-${++sequence}`;
    await handle(ws, { type: "pen:paste", docId, page, ...body, ref } as EditorMessage);
    const reply = sent.find(m => m.ref === ref);
    assert.ok(reply);
    return reply;
  };
  return { store, hub, ws, sent, rpc, docId, page, request, dir };
}

test("Pen → conversión → WS: 20 secciones y 10.000 capas en un delta y un paso de historial", async t => {
  const { store, docId, page, dir, sent, hub, request, rpc } = await session(t);
  const before = await store.get(docId);
  const frame = { type: "frame", width: 800, layout: "vertical", children: Array.from({ length: 20 }, (_, i) => ({
    type: "frame", reusable: true, name: `Sección ${i}`, width: "fill_container", height: 40,
    children: Array.from({ length: i === 0 ? 498 : 499 }, () => ({ type: "rectangle", width: 1, height: 10, fill: "#abcdef" })),
  })) };
  const html = `<span data-pen-node-clipboard="${Buffer.from(JSON.stringify({ remoteData: { nodes: [frame] } })).toString("base64")}">`;
  const { node } = runPenPasteJob({ html, at: { x: 40, y: 60 } });
  const root = assignPasteIds(node, collectIds(before));
  const leaf = node.children!.at(-1)!.children!.at(-1)!.id!;
  assert.equal(isEditorDocumentEdit("pen:paste"), true);
  assert.equal(isEditorDocumentEdit("pen:images"), true);
  const ops = [{ op: "insert", node }];
  await assert.rejects(rpc.batch({ ops, intent: "Pegar de Pen", penCommit: true, maxCreated: 10000 }), /más de 2000/);
  assert.equal((await request({ type: "ops", ops, intent: "Pegar de Pen" })).ok, false);
  const reply = await request({ node, ops: [{ op: "deletePage", page }], agent: "Agente externo" });
  assert.ok(reply.ok, reply.error ?? "El editor rechazó la operación");
  await hub.sendDoc();
  const delta = sent.filter(m => m.type === "doc:delta");
  assert.equal(delta.length, 1);
  const doc = await store.get(docId);
  assert.deepEqual(applyDocumentDelta(before, delta[0]!.delta), doc);
  assert.equal(collectIds(doc).size, 10001);
  assert.equal(doc.pages[0]!.children[0]!.id, root);
  assert.equal(doc.pages[0]!.children[0]!.children!.filter(n => n.reusable).length, 20);
  assert.deepEqual(doc.pages[0]!.children[0]!.children!.map(c => c.name), frame.children.map(c => c.name));
  assert.ok(store.undo(docId, agent));
  assert.equal((await store.get(docId)).pages[0]!.children.length, 0);
  assert.equal(store.undo(docId, agent), false);
  assert.ok(store.redo(docId, agent));
  await rpc.batch({ docId, page, agent, ops: [{ op: "update", id: leaf, props: { name: "Editada" } }] });
  await store.flush();
  const reopened = new DocStore(dir);
  await reopened.init();
  const last = (await reopened.get(docId)).pages[0]!.children[0]!.children!.at(-1)!.children!.at(-1)!;
  assert.deepEqual([last.id, last.name, last.fill], [leaf, "Editada", "#abcdef"]);
  await reopened.flush();
});

test("Pen rechaza todo el árbol si falla la validación, el destino o el tamaño en disco", async t => {
  const { request, store, hub, ws, docId, page } = await session(t);
  const before = await store.get(docId);
  const leaf = { id: "a", type: "rect", height: 2, width: 3 };
  const node = { id: "root", type: "frame", children: [leaf] };
  let deep: unknown = node;
  for (let i = 0; i < 65; i++) deep = { ...node, children: [deep] };
  for (const bad of [
    { node: deep }, { node: { ...node, children: Array(10000).fill(leaf) } },
    { node: { ...node, children: [leaf, leaf] } }, { node: { ...leaf, fill: { type: "image", src: "https://example.com/remote.png" } } },
    { node: { ...leaf, type: "instance", ref: "otro" } }, { node, docId: "otro" }, { node, page: "perdida" },
    { node: { ...node, children: [leaf, { ...leaf, id: "b", width: -5 }] } },
  ]) assert.equal((await request(bad)).ok, false);
  hub.setView(ws, { docId, page: "otra", ids: [] });
  assert.equal((await request({ node })).ok, false);
  hub.setView(ws, { docId, page, ids: [] });
  store.maxFileBytes = 1;
  assert.match((await request({ node })).error!, /tamaño máximo/);
  assert.equal(await store.get(docId), before);
  assert.equal(store.undo(docId, agent), false);
});

test("Pen restaura 60 imágenes en un paso y rechaza una revisión vencida o campos ajenos", async t => {
  const { store, docId, hub, sent, request, rpc } = await session(t);
  const photo = { type: "image", src: "data:image/png;base64," + Buffer.from(pngBytes(1, 1, [0, 0, 255, 255])).toString("base64") };
  const node = { id: "component", type: "frame", reusable: true, children: Array.from({ length: 60 }, (_, i) => ({
    id: "a" + i, type: "rect", width: 10, height: 10, fill: "#D9D9D9",
  })) };
  assert.equal((await request({ node })).ok, true);
  await rpc.batch({ docId, agent, ops: [
    { op: "update", id: "component", props: { x: 53, name: "Mi componente" } },
    { op: "insert", parent: "component", node: { id: "manual", type: "text", text: "Mío" } },
    { op: "insert", node: { id: "ref", type: "instance", ref: "component" } },
  ] });
  await rpc.createComment({ docId, agent, anchor: { kind: "node", nodeId: "a7" }, body: "Revisar" });
  await hub.sendDoc();
  const revision = sent.findLast(m => m.type === "doc:delta")!.revision;
  const updates = node.children.map(n => ({ op: "update", id: n.id, props: { fill: photo } }));
  const valid = { type: "pen:images", rootId: node.id, revision, updates };
  assert.equal((await request({ ...valid, revision: revision - 1 })).ok, false);
  assert.equal((await request({ ...valid, updates: [...updates, { op: "delete", id: node.id }] })).ok, false);
  assert.equal((await request({ ...valid, updates: [{ op: "update", id: "a2", props: { name: "Ajeno" } }] })).ok, false);
  const original = await store.get(docId);
  store.emit("documents");
  await hub.sendDoc();
  const reply = await request(valid);
  assert.ok(reply.ok, reply.error ?? "El editor rechazó la operación");
  const children = async () => (await store.get(docId)).pages[0]!.children[0]!.children!;
  assert.equal((await children()).filter(n => typeof n.fill === "object").length, 60);
  const after = await store.get(docId);
  assert.deepEqual(after.comments, original.comments);
  assert.deepEqual(after.pages[0]!.children[1], original.pages[0]!.children[1]);
  assert.equal(after.pages[0]!.children[0]!.name, "Mi componente");
  assert.equal(after.pages[0]!.children[0]!.x, 53);
  assert.equal((await children()).at(-1)?.text, "Mío");
  assert.ok(store.undo(docId, agent));
  assert.deepEqual((await store.get(docId)).pages, original.pages);
  assert.ok(store.redo(docId, agent));
  assert.deepEqual((await store.get(docId)).pages, after.pages);
});

test("Una web de Pen entra como frame web de la persona y sin consulta", async t => {
  const { store, docId, request } = await session(t);
  const web = { type: "browser", name: "Precios", url: "https://pen.dev/pricing?ref=1", deviceId: "phone", width: 390, height: 844 };
  const html = `<span data-pen-node-clipboard="${Buffer.from(JSON.stringify({ remoteData: { nodes: [web] } })).toString("base64")}">`;
  const { node } = runPenPasteJob({ html, at: { x: 0, y: 0 } });
  const root = assignPasteIds(node, collectIds(await store.get(docId)));
  const reply = await request({ node });
  assert.ok(reply.ok, reply.error ?? "El editor rechazó la web");
  const saved = (await store.get(docId)).pages[0]!.children.find((n) => n.id === root)!;
  assert.deepEqual(saved.web, { url: "https://pen.dev/pricing", device: "mobile" });
});
