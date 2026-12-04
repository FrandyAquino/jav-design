// Sprint 7 · R7: `jav_redo` y `jav_import_document` de punta a punta, sin mocks del camino crítico: cliente MCP real
// del SDK → `src/server/mcp.ts` por stdio (tsx) → `POST /api/rpc` de `createHttpHandler` → `createRpc` → `DocStore` en
// una carpeta temporal. Lo único simulado: el puente del editor (sin editor) y las funciones del runner que
// `main.ts` conecta (`readOnlyOf`, `groupDocOf`, `zoneOf`, `isChatAgent`, `documentsAllowedOf`), con reglas fijas.
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { toolsFor, type AgentPermissions } from "../../src/core/agents/settings.ts";
import type { Zone } from "../../src/core/agents/zones.ts";
import { blankDocument } from "../../src/core/library/starter.ts";
import { MAX_AGENT_IMPORT_BYTES } from "../../src/core/model/docImport.ts";
import type { JavDocument, JavNode } from "../../src/core/model/types.ts";
import { DOCUMENTS_PERMISSION_MESSAGE } from "../../src/server/api/documentImport.ts";
import { createRpc, type EditorBridge, type Rpc } from "../../src/server/api/rpc.ts";
import { READ_ONLY_MESSAGE } from "../../src/server/api/guards.ts";
import { createAccessPolicy } from "../../src/server/http/access.ts";
import { createHttpHandler } from "../../src/server/http/router.ts";
import { AttachmentStore } from "../../src/server/storage/attachments.ts";
import { DocStore } from "../../src/server/storage/documents.ts";
import type { GoogleFontCache } from "../../src/server/storage/fontCache.ts";
import { tsxChildEnv } from "../helpers/childEnv.ts";

const MCP = fileURLToPath(new URL("../../src/server/mcp.ts", import.meta.url));
const TSX = fileURLToPath(import.meta.resolve("tsx/cli"));
const TOOLS = ["jav_redo", "jav_import_document"];

const JUDGE = "Juez · Crítico";
const GROUPED = "Gala · Diseñador";
const CHAT_OK = "Nova · Diseñador";
const CHAT_NO = "Lía · Diseñador";

interface Env {
  dir: string;
  store: DocStore;
  port: number;
  docId: string;
  calls: { method: string; params: Record<string, unknown> }[];
  close(): Promise<void>;
}

/** Servidor real (HTTP + RPC + DocStore) sobre `dir`; `port` fijo para «reiniciar» en el mismo. */
async function startServer(dir: string, port = 0): Promise<Env> {
  const store = new DocStore(dir);
  await store.init();
  let docId = store.active;
  if (docId === "jav-starter") {
    const d = blankDocument("Base");
    d.pages[0]!.children = [{ id: "card", type: "frame", name: "Tarjeta", x: 0, y: 0, width: 100, height: 80, fill: "#FFFFFF" } as JavNode];
    docId = (await store.importDocument(JSON.stringify(d), "Base")).id;
    await store.activate(docId);
  }
  const bridge: EditorBridge = { connected: () => false, request: async () => ({}) };
  const base = createRpc(store, bridge, new AttachmentStore(dir), {
    readOnlyOf: (a) => a === JUDGE,
    groupDocOf: (a) => (a === GROUPED ? docId : null),
    zoneOf: (a, d) => (a === GROUPED && d === docId ? ({ zoneId: "card", name: "Tarjeta" } as unknown as Zone) : null),
    isChatAgent: (a) => a === CHAT_OK || a === CHAT_NO,
    documentsAllowedOf: (a) => a === CHAT_OK,
  });
  const calls: Env["calls"] = [];
  const rpc: Rpc = Object.fromEntries(
    Object.entries(base).map(([name, fn]) => [name, (p: Record<string, unknown>) => (calls.push({ method: name, params: p }), fn(p))]),
  );
  let handler: ReturnType<typeof createHttpHandler> | undefined;
  const server: Server = createServer((req, res) => void handler!(req, res));
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  const actual = (server.address() as AddressInfo).port;
  const fonts = { css: async () => null, file: async () => null } as unknown as Pick<GoogleFontCache, "css" | "file">;
  handler = createHttpHandler({ access: createAccessPolicy(actual, null), rpc, store, attachments: new AttachmentStore(dir), fonts, dist: join(dir, "dist") });
  return {
    dir,
    store,
    port: actual,
    docId,
    calls,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
      await store.flush();
    },
  };
}

async function connect(t: TestContext, env: Record<string, string>): Promise<Client> {
  const client = new Client({ name: "documents-test", version: "1.0.0" });
  // Sin heredar process.env: ni CI, ni ELECTRON_RUN_AS_NODE, ni claves.
  const transport = new StdioClientTransport({ command: process.execPath, args: [TSX, MCP], env: { ...tsxChildEnv(), ...env }, stderr: "pipe" });
  t.after(() => client.close());
  await client.connect(transport);
  return client;
}

type Result = { isError?: boolean; content: { type: string; text?: string }[] };
const text = (r: unknown) => ((r as Result).content.find((c) => c.type === "text")?.text ?? "");
const json = (r: unknown) => {
  assert.notEqual((r as Result).isError, true, text(r));
  return JSON.parse(text(r)) as Record<string, unknown>;
};
const callTool = (c: Client, name: string, args: Record<string, unknown>) =>
  c.callTool({ name, arguments: args }).catch((err: unknown) => ({ isError: true, content: [{ type: "text", text: String(err) }] }));
const javFiles = async (dir: string) => (await readdir(dir)).filter((f) => f.endsWith(".jav")).sort();

function sample(name = "Importado"): JavDocument {
  const d = blankDocument(name);
  d.pages[0]!.children = [
    { id: "hero", type: "frame", name: "Hero", x: 0, y: 0, width: 400, height: 200, fill: "#101010", children: [{ id: "hero-title", type: "text", text: "Hola", x: 10, y: 10 } as JavNode] } as JavNode,
  ];
  return d;
}

test("MCP por stdio: esquemas, importar, rehacer tras reiniciar, topes y guardas en RPC", { timeout: 120_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "jav-mcp-docs-"));
  let srv = await startServer(dir);
  // Un solo gancho: cerrar (y vaciar el guardado) antes de borrar la carpeta.
  t.after(async () => {
    await srv.close().catch(() => {});
    await rm(dir, { recursive: true, force: true });
  });
  const external = (agent = "Externo · Diseñador", extra: Record<string, string> = {}) =>
    connect(t, { JAV_PORT: String(srv.port), JAV_AGENT_NAME: agent, JAV_MCP_AUTOSTART: "0", ...extra });

  // ── Esquemas reales del SDK ───────────────────────────────────────────────────────────────
  const ext = await external();
  const listed = (await ext.listTools()).tools;
  const imp = listed.find((x) => x.name === "jav_import_document");
  const redo = listed.find((x) => x.name === "jav_redo");
  assert.ok(imp && redo);
  const props = imp.inputSchema.properties as Record<string, Record<string, unknown>>;
  assert.equal(props.content!.type, "string");
  assert.equal(props.content!.maxLength, MAX_AGENT_IMPORT_BYTES);
  assert.equal(props.name!.type, "string");
  assert.equal(props.open!.type, "boolean");
  assert.deepEqual(imp.inputSchema.required, ["content"]);
  assert.equal("path" in props, false, "sin rutas de archivo");
  assert.deepEqual(Object.keys(redo.inputSchema.properties ?? {}), ["docId"]);
  assert.match(imp.description ?? "", /NUEVO/);

  // ── Importar contenido real: documento nuevo, independiente, legible ─────────────────────
  const before = await javFiles(dir);
  const content = JSON.stringify(sample());
  const first = json(await callTool(ext, "jav_import_document", { content, name: "Copia A", open: false }));
  assert.equal(first.name, "Copia A");
  assert.equal(first.opened, false);
  assert.equal(first.active, srv.docId, "open:false no cambia el activo");
  assert.equal(first.nodes, 2);
  assert.deepEqual(first.changes, ["Nombre del documento: «Copia A»."]);
  const second = json(await callTool(ext, "jav_import_document", { content }));
  assert.notEqual(second.id, first.id);
  assert.equal(second.opened, true);
  assert.equal(second.active, second.id);
  assert.equal(srv.store.active, second.id);
  assert.deepEqual((await javFiles(dir)).length, before.length + 2);
  // Independientes: cambiar uno no toca el otro.
  json(await callTool(ext, "jav_batch_design", { docId: second.id, ops: [{ op: "update", id: "hero-title", props: { text: "Cambiado" } }] }));
  const a = json(await callTool(ext, "jav_get_nodes", { docId: first.id, ids: ["hero-title"] }));
  assert.match(JSON.stringify(a), /"Hola"/);
  const b = json(await callTool(ext, "jav_get_nodes", { docId: second.id, ids: ["hero-title"] }));
  assert.match(JSON.stringify(b), /"Cambiado"/);
  // La firma y el modo estricto salen del MCP: `agent`, `chat` o `strict` de los argumentos no cuentan.
  await callTool(ext, "jav_import_document", { content, agent: "Tú", chat: false, strict: false, open: false });
  const sent = srv.calls.filter((c) => c.method === "importDocument").at(-1)!.params;
  assert.equal(sent.agent, "Externo · Diseñador");
  assert.equal(sent.strict, true);
  assert.equal(sent.chat, undefined);

  // ── Malformado, enorme, hondo, fuentes: error y ningún archivo ──────────────────────────
  const files = await javFiles(dir);
  const deep = `{"format":"jav","pages":${"[".repeat(200)}${"]".repeat(200)}}`;
  const broken = sample();
  (broken.pages[0]!.children[0] as unknown as Record<string, unknown>).fill = "url(javascript:alert(1))";
  const withFonts = { ...sample(), fonts: { f: { family: "Mía", weight: 400, style: "normal", format: "woff2", data: "d09GMg==" } } };
  const cases: [string, unknown, RegExp][] = [
    ["JSON roto", "{ no es json", /JSON inválido/],
    ["anidado", deep, /anidado demasiado hondo/],
    ["inválido", JSON.stringify(broken), /nada se repara/],
    ["fuentes", JSON.stringify(withFonts), /fuentes propias/],
    ["bytes > tope", "€".repeat(Math.ceil(MAX_AGENT_IMPORT_BYTES / 3) + 1), /demasiado grande/],
    ["caracteres > tope", "x".repeat(MAX_AGENT_IMPORT_BYTES + 1), /demasiado grande/],
  ];
  for (const [label, c, re] of cases) {
    const n = srv.calls.length;
    const r = await callTool(ext, "jav_import_document", { content: c });
    assert.equal((r as Result).isError, true, label);
    assert.match(text(r), re, label);
    if (label.includes("tope")) assert.equal(srv.calls.length, n, `${label}: se corta en el MCP, sin llegar al RPC`);
  }
  assert.deepEqual(await javFiles(dir), files, "ningún documento a medias");

  // ── URLs remotas: con sandbox (agente del chat sin remoteImages) se rechazan; sin él, entran ──
  const remote = sample("Remoto");
  remote.pages[0]!.children.push({ id: "foto", type: "image", x: 0, y: 0, width: 10, height: 10, src: "https://evil.example/x.png" } as JavNode);
  const sandboxed = await external("Externo · Diseñador", { JAV_EXPORT_SANDBOX: "1" });
  const denied = await callTool(sandboxed, "jav_import_document", { content: JSON.stringify(remote), open: false });
  assert.equal((denied as Result).isError, true);
  assert.match(text(denied), /recurso remoto/);
  assert.deepEqual(await javFiles(dir), files);
  const ok = json(await callTool(ext, "jav_import_document", { content: JSON.stringify(remote), open: false }));
  assert.equal(ok.nodes, 3);
  const withRemote = await javFiles(dir);

  // ── Solo lectura y grupo: el RPC rechaza aunque la herramienta esté (MCP externo sin lista) ──
  const judge = await external(JUDGE);
  for (const [name, args] of [["jav_import_document", { content, open: false }], ["jav_redo", { docId: srv.docId }]] as const) {
    const r = await callTool(judge, name, args);
    assert.equal((r as Result).isError, true, name);
    assert.ok(text(r).includes(READ_ONLY_MESSAGE), name);
  }
  const grouped = await external(GROUPED);
  const gImport = await callTool(grouped, "jav_import_document", { content, open: false });
  assert.match(text(gImport), /no puede abrir, crear ni importar documentos/);
  const gRedo = await callTool(grouped, "jav_redo", { docId: srv.docId });
  assert.equal((gRedo as Result).isError, true);
  assert.deepEqual(await javFiles(dir), withRemote);

  // ── Chat: la herramienta concedida no basta, el RPC mira el permiso «Documentos» del turno ──
  const documents: AgentPermissions = { level: "documents", export: false, remoteImages: false };
  const chatTools = toolsFor(documents, "designer", false).join(",");
  const chatNo = await connect(t, { JAV_PORT: String(srv.port), JAV_AGENT_NAME: CHAT_NO, JAV_ALLOWED_TOOLS: chatTools, JAV_EXPORT_SANDBOX: "1" });
  const noPerm = await callTool(chatNo, "jav_import_document", { content, open: false });
  assert.ok(text(noPerm).includes(DOCUMENTS_PERMISSION_MESSAGE));
  assert.equal(srv.calls.filter((c) => c.method === "importDocument").at(-1)!.params.chat, true);
  const chatOk = await connect(t, { JAV_PORT: String(srv.port), JAV_AGENT_NAME: CHAT_OK, JAV_ALLOWED_TOOLS: chatTools, JAV_EXPORT_SANDBOX: "1" });
  json(await callTool(chatOk, "jav_import_document", { content, open: false }));

  // ── Rehacer tras deshacer y tras reiniciar servidor y MCP ─────────────────────────────────
  json(await callTool(ext, "jav_batch_design", { docId: srv.docId, ops: [{ op: "update", id: "card", props: { fill: "#FF0000" } }] }));
  assert.deepEqual(json(await callTool(ext, "jav_undo", { docId: srv.docId })), { undone: true });
  const port = srv.port;
  const docId = srv.docId;
  await srv.close();
  srv = await startServer(dir, port);
  assert.equal(srv.docId, second.id, "el activo guardado es el último abierto");
  const ext2 = await connect(t, { JAV_PORT: String(port), JAV_AGENT_NAME: "Externo · Diseñador", JAV_MCP_AUTOSTART: "0" });
  assert.deepEqual(json(await callTool(ext2, "jav_redo", { docId })), { redone: true });
  assert.match(JSON.stringify(json(await callTool(ext2, "jav_get_nodes", { docId, ids: ["card"] }))), /#FF0000/);
  assert.deepEqual(json(await callTool(ext2, "jav_redo", { docId })), { redone: false });
});

test("listas cerradas (JAV_ALLOWED_TOOLS): Crítico, plan, Solo lectura y grupo no ven redo ni import; diseño solo redo", { timeout: 90_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "jav-mcp-docs-perm-"));
  const srv = await startServer(dir);
  t.after(async () => {
    await srv.close().catch(() => {});
    await rm(dir, { recursive: true, force: true });
  });
  const design: AgentPermissions = { level: "design", export: true, remoteImages: true, assets: true };
  const documents: AgentPermissions = { ...design, level: "documents" };
  const profiles = [
    { name: "Crítico", tools: toolsFor(documents, "critic", false), redo: false, imp: false },
    { name: "Plan", tools: toolsFor(documents, "designer", true), redo: false, imp: false },
    { name: "Solo lectura", tools: toolsFor({ ...documents, level: "read" }, "designer", false), redo: false, imp: false },
    { name: "Grupo", tools: toolsFor(documents, "designer", false, true), redo: false, imp: false },
    { name: "Diseño", tools: toolsFor(design, "designer", false), redo: true, imp: false },
    { name: "Documentos", tools: toolsFor(documents, "designer", false), redo: true, imp: true },
    { name: "Lista vacía", tools: [], redo: false, imp: false },
  ];
  for (const p of profiles) {
    const client = await connect(t, { JAV_PORT: String(srv.port), JAV_AGENT_NAME: CHAT_OK, JAV_ALLOWED_TOOLS: p.tools.join(","), JAV_EXPORT_SANDBOX: "1" });
    const names = (await client.listTools()).tools.map((x) => x.name);
    assert.equal(names.includes("jav_redo"), p.redo, `${p.name}: jav_redo`);
    assert.equal(names.includes("jav_import_document"), p.imp, `${p.name}: jav_import_document`);
    for (const [tool, allowed] of [["jav_redo", p.redo], ["jav_import_document", p.imp]] as const) {
      if (allowed) continue;
      const n = srv.calls.length;
      const r = await callTool(client, tool, tool === "jav_redo" ? {} : { content: "{}" });
      assert.equal((r as Result).isError, true, `${p.name}: ${tool}`);
      assert.equal(srv.calls.length, n, `${p.name}: ${tool} desactivada no llega al RPC`);
    }
    await client.close();
  }
  for (const tool of TOOLS) assert.ok(!toolsFor(documents, "critic", false, true).includes(tool));
});

test("arranque: sin servidor, el MCP empaquetado, del chat, en CI o con JAV_MCP_AUTOSTART=0 no arranca nada", { timeout: 60_000 }, async (t) => {
  const probe = createServer();
  await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((r) => probe.close(() => r()));
  const cases: [Record<string, string>, RegExp][] = [
    [{ ELECTRON_RUN_AS_NODE: "1" }, /abre la app Jav Design/],
    [{ JAV_ALLOWED_TOOLS: "jav_list_documents" }, /ya no responde/],
    [{ CI: "true" }, /en CI/],
    [{ JAV_MCP_AUTOSTART: "0" }, /JAV_MCP_AUTOSTART=0/],
  ];
  for (const [extra, re] of cases) {
    const client = await connect(t, { JAV_PORT: String(port), JAV_AGENT_NAME: "Externo", ...extra });
    const started = Date.now();
    const r = await callTool(client, "jav_list_documents", {});
    assert.equal((r as Result).isError, true);
    assert.match(text(r), new RegExp(`no está disponible en http://127\\.0\\.0\\.1:${port}`));
    assert.match(text(r), re);
    assert.ok(Date.now() - started < 5000, "falla en el acto, sin esperar a un servidor");
    await client.close();
  }
  // Nadie arrancó un servidor en ese puerto.
  const alive = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(800) }).then(() => true, () => false);
  assert.equal(alive, false);
});
