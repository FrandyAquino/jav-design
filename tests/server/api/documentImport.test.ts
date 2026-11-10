import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { ChatThread } from "../../../src/core/agents/chat.ts";
import type { Zone } from "../../../src/core/agents/zones.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { JavNode } from "../../../src/core/model/types.ts";
import { documentsAllowedOf } from "../../../src/server/agents/documentAccess.ts";
import { DOCUMENTS_PERMISSION_MESSAGE, IMPORT_GROUP_MESSAGE, importDocumentForAgent, isAgentImport } from "../../../src/server/api/documentImport.ts";
import { createRpc, type EditorBridge, type Rpc } from "../../../src/server/api/rpc.ts";
import { READ_ONLY_MESSAGE } from "../../../src/server/api/guards.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

// Sprint 7 · R7: `importDocument` estricto para agentes y `redo` en el RPC (sin MCP: llamadas directas).

let dir = "";
let store: DocStore;
let rpc: Rpc;
let docId = "";
const bridge: EditorBridge = { connected: () => false, request: async () => ({}) };
const files = async () => (await readdir(dir)).filter((f) => f.endsWith(".jav")).sort();

function content(extra: Record<string, unknown> = {}) {
  const d = blankDocument("Origen");
  d.pages[0]!.children = [{ id: "a", type: "rect", x: 0, y: 0, width: 10, height: 10, fill: "#000000" } as JavNode];
  return JSON.stringify({ ...d, ...extra });
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-docimport-"));
  store = new DocStore(dir);
  await store.init();
  docId = await store.create("Prueba", "blank");
  await store.activate(docId);
  rpc = createRpc(store, bridge, new AttachmentStore(dir), {
    readOnlyOf: (a) => a === "Juez · Crítico",
    groupDocOf: (a) => (a === "Gala · Diseñador" ? docId : null),
    zoneOf: (a, d) => (a === "Gala · Diseñador" && d === docId ? ({ zoneId: "z", name: "Z" } as unknown as Zone) : null),
    isChatAgent: (a) => a.startsWith("Nova") || a.startsWith("Lía"),
    documentsAllowedOf: (a) => a.startsWith("Nova"),
  });
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

test("camino de la persona (editor «Tú», CLI) sin cambios: repara, quita library y responde dropped", async () => {
  const bad = JSON.parse(content({ library: { id: "lib-abcdefgh12", name: "Kit", publishedAt: new Date().toISOString() } }));
  bad.pages[0].children[0].fill = "url(javascript:x)";
  const out = (await rpc.importDocument!({ content: JSON.stringify(bad), name: "Importado", agent: "Tú" })) as Record<string, unknown>;
  assert.deepEqual(Object.keys(out).sort(), ["active", "dropped", "id"]);
  assert.ok((out.dropped as string[]).length > 0);
  assert.equal(store.active, out.id);
  assert.equal((await store.get(out.id as string)).library, undefined);
  assert.equal(isAgentImport({ agent: "Tú" }, (a) => a === "Nova"), false);
});

test("camino estricto: elegido por strict, chat o firma del chat (también con caracteres de formato)", () => {
  const chat = (a: string) => a === "Nova · Diseñador";
  assert.equal(isAgentImport({ strict: true }), true);
  assert.equal(isAgentImport({ chat: true }), true);
  assert.equal(isAgentImport({ agent: "Nova · Diseñador" }, chat), true);
  assert.equal(isAgentImport({ agent: "No​va · Diseñador" }, chat), true);
  assert.equal(isAgentImport({ agent: "Externo" }, chat), false);
});

test("estricto: sin reparar, nada creado y respuesta con changes", async () => {
  const before = await files();
  const bad = JSON.parse(content());
  bad.pages[0].children[0].fill = "url(javascript:x)";
  await assert.rejects(rpc.importDocument!({ content: JSON.stringify(bad), strict: true, agent: "Externo" }), /nada se repara/);
  await assert.rejects(rpc.importDocument!({ content: "{", strict: true, agent: "Externo" }), /JSON inválido/);
  await assert.rejects(rpc.importDocument!({ content: content(), strict: true, open: "sí", agent: "Externo" }), /open debe ser/);
  await assert.rejects(rpc.importDocument!({ content: content(), strict: true, name: "a\nb", agent: "Externo" }), /saltos de línea/);
  await assert.rejects(rpc.importDocument!({ content: content({ fonts: { f: {} } }), strict: true, agent: "Externo" }), /fuentes propias/);
  await assert.rejects(
    rpc.importDocument!({ content: content({ variables: { foto: { type: "string", value: "//evil/x" } } }), strict: true, noRemote: true, agent: "Externo" }),
    /recurso remoto/,
  );
  assert.deepEqual(await files(), before);
  assert.equal(store.active, docId);

  const out = (await rpc.importDocument!({ content: content(), strict: true, open: false, agent: "Externo" })) as Record<string, unknown>;
  assert.deepEqual(out, { id: out.id, name: "Origen", active: docId, opened: false, pages: 1, nodes: 1, changes: [] });
  assert.equal((await files()).length, before.length + 1);
});

test("estricto: solo lectura, grupo y permiso «Documentos» del chat en el RPC", async () => {
  const before = await files();
  await assert.rejects(rpc.importDocument!({ content: content(), strict: true, agent: "Juez · Crítico" }), (e: Error) => e.message === READ_ONLY_MESSAGE);
  await assert.rejects(rpc.importDocument!({ content: content(), strict: true, agent: "Gala · Diseñador" }), /no puede abrir, crear ni importar/);
  // Una forma con caracteres de formato de la firma de grupo tampoco cuela: la para ya la guarda común del RPC.
  const sneaky = createRpc(store, bridge, new AttachmentStore(dir), { groupDocOf: (a) => (a === "Gala · Diseñador" ? docId : null) });
  await assert.rejects(sneaky.importDocument!({ content: content(), strict: true, agent: "Ga​la · Diseñador" }), /no puede abrir, crear ni importar/);
  // Segunda capa (la propia de importar): también compara cada forma de la firma.
  const groupDocOf = (a: string) => (a === "Gala · Diseñador" ? docId : null);
  await assert.rejects(importDocumentForAgent({ store, readOnlyOf: () => false, groupDocOf }, { content: content(), strict: true, agent: "Ga\u200Bla · Diseñador" }), (e: Error) => e.message === IMPORT_GROUP_MESSAGE);
  // Chat sin permiso: tanto con `chat: true` como solo por la firma.
  await assert.rejects(rpc.importDocument!({ content: content(), chat: true, agent: "Lía · Diseñador" }), (e: Error) => e.message === DOCUMENTS_PERMISSION_MESSAGE);
  await assert.rejects(rpc.importDocument!({ content: content(), name: "x", agent: "Lía · Diseñador" }), (e: Error) => e.message === DOCUMENTS_PERMISSION_MESSAGE);
  assert.deepEqual(await files(), before);
  const ok = (await rpc.importDocument!({ content: content(), chat: true, agent: "Nova · Diseñador" })) as { id: string; opened: boolean };
  assert.equal(ok.opened, true);
  assert.equal(store.active, ok.id);
});

test("redo: deshacer → rehacer; solo lectura y zona de grupo rechazados", async () => {
  await rpc.batch!({ docId, ops: [{ op: "insert", node: { id: "n1", type: "rect", x: 0, y: 0, width: 5, height: 5 } }], agent: "Externo" });
  assert.deepEqual(await rpc.undo!({ docId, agent: "Externo" }), { undone: true });
  await assert.rejects(rpc.redo!({ docId, agent: "Juez · Crítico" }), (e: Error) => e.message === READ_ONLY_MESSAGE);
  await assert.rejects(rpc.redo!({ docId, agent: "Gala · Diseñador" }), /deshacer|historial/i);
  assert.deepEqual(await rpc.redo!({ docId, agent: "Externo" }), { redone: true });
  assert.deepEqual(await rpc.redo!({ docId, agent: "Externo" }), { redone: false });
});

test("documentsAllowedOf: turno de Diseñador sin plan con nivel documents; grupo o juez nunca", () => {
  const thread = (over: Partial<ChatThread>): ChatThread =>
    ({ id: "t1", agentName: "Nova", status: "running", settings: { permissions: { level: "documents" } }, ...over }) as unknown as ChatThread;
  const designer = () => ({ role: "designer" as const, planning: false });
  assert.equal(documentsAllowedOf([thread({})], designer, "Nova · Diseñador"), true);
  assert.equal(documentsAllowedOf([thread({ settings: { permissions: { level: "design" } } as ChatThread["settings"] })], designer, "Nova · Diseñador"), false);
  assert.equal(documentsAllowedOf([thread({})], () => ({ role: "designer", planning: true }), "Nova"), false);
  assert.equal(documentsAllowedOf([thread({})], () => ({ role: "critic", planning: false }), "Nova"), false);
  assert.equal(documentsAllowedOf([thread({ status: "idle" })], designer, "Nova"), false);
  assert.equal(documentsAllowedOf([thread({}), thread({ id: "t2", group: {} as ChatThread["group"] })], designer, "Nova"), false);
  assert.equal(documentsAllowedOf([thread({ judge: {} as ChatThread["judge"] })], designer, "Nova"), false);
  assert.equal(documentsAllowedOf([thread({})], designer, "Otro"), false);
});
