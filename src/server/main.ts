import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import { CAPABILITIES } from "../core/agentSettings.ts";
import type { AgentProvider, AgentRole } from "../core/chat.ts";
import type { Op } from "../core/ops.ts";
import { createDocumentDelta } from "../core/document-delta.ts";
import { findResolved } from "../core/resolve.ts";
import type { JavDocument, Variable } from "../core/types.ts";
import { AgentRunner } from "./agents.ts";
import { createRpc, type EditorBridge } from "./rpc.ts";
import { DocStore } from "./store.ts";
import { securityHeaders, serveStatic } from "./static.ts";

export const JAV_PORT = Number(process.env.JAV_PORT ?? 4573);
/**
 * Puerto del editor en desarrollo (Vite hace de proxy y conserva Host/Origin del navegador).
 * Solo se acepta con `npm run dev` (JAV_DEV=1): con `npm start` otra app en :5173 no puede entrar.
 */
const DEV_PORT = process.env.JAV_DEV === "1" ? Number(process.env.JAV_DEV_PORT ?? 5173) : null;
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
// La app de escritorio corre este servidor empaquetado y le indica dónde están el editor y el MCP.
const DIST = process.env.JAV_DIST_DIR ?? join(ROOT, "dist");
const store = new DocStore(process.env.JAV_DOCS_DIR ?? join(ROOT, "documents"));
await store.init();

const agents = new AgentRunner(store.dir, {
  port: JAV_PORT,
  mcp: process.env.JAV_MCP_BUNDLE
    ? // Dentro de Electron: el propio ejecutable hace de Node.
      { command: process.execPath, args: [process.env.JAV_MCP_BUNDLE], env: { ELECTRON_RUN_AS_NODE: "1" } }
    : { command: join(ROOT, "node_modules/.bin/tsx"), args: [fileURLToPath(new URL("./mcp.ts", import.meta.url))] },
  async context() {
    const doc = await store.get();
    const selection = store.selection.slice(0, 12).map((id) => ({ id, name: findResolved(doc, id)?.name ?? id }));
    return { docId: store.active, docName: doc.name, selection };
  },
});
await agents.init();

// ── Puente con el editor ──────────────────────────────────────────────
const editors = new Set<WebSocket>();
const documentClients = new Map<WebSocket, { incremental: boolean; revision: number | null }>();
let documentRevision = 0;
let published: { id: string; revision: number; doc: JavDocument } | null = null;
const pending = new Map<number, { target: WebSocket; resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
let reqSeq = 0;

const bridge: EditorBridge = {
  connected: () => editors.size > 0,
  request(type, payload, timeoutMs = 15_000) {
    const target = [...editors].at(-1);
    if (!target || target.readyState !== target.OPEN) return Promise.reject(new Error("no hay editor conectado"));
    if (pending.size >= 16) return Promise.reject(new Error("hay demasiadas capturas pendientes; espera a que terminen"));
    const reqId = ++reqSeq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(reqId);
        reject(new Error(`el editor no respondió a "${type}" a tiempo`));
      }, timeoutMs);
      pending.set(reqId, { target, resolve, reject, timer });
      target.send(JSON.stringify({ type, reqId, ...payload }), (err) => {
        if (!err || !pending.delete(reqId)) return;
        clearTimeout(timer);
        reject(err);
      });
    });
  },
};

const rpc = createRpc(store, bridge);

// ── Presencia de agentes: qué hace cada uno y sobre qué nodos (para verlos trabajar en vivo) ──
const PRESENCE: Record<string, string> = {
  getState: "Orientándose",
  guidelines: "Leyendo guías",
  getNodes: "Mirando",
  searchNodes: "Buscando",
  getVariables: "Revisando variables",
  setVariables: "Ajustando variables",
  screenshot: "Capturando",
  findSpace: "Buscando sitio",
  batch: "Diseñando",
  importKit: "Importando kit",
  exportReact: "Exportando",
  exportHtml: "Exportando",
  undo: "Deshaciendo",
};

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : typeof v === "string" ? [v] : []);

function reportPresence(method: string, params: Record<string, unknown>, result: unknown) {
  const agent = typeof params.agent === "string" ? params.agent.slice(0, 60) : null;
  const action = PRESENCE[method];
  if (!agent || agent === "Tú" || !action) return;
  const changed = result && typeof result === "object" && "changed" in result ? strings((result as { changed: unknown }).changed) : [];
  const nodeIds = [...new Set([...strings(params.ids), ...strings(params.id), ...changed])].slice(0, 40);
  const detail = typeof params.intent === "string" ? params.intent : typeof params.query === "string" ? params.query : undefined;
  broadcast({ type: "presence", entry: { agent, action, detail: detail?.slice(0, 80), nodeIds, docId: store.active } });
}

function broadcast(message: unknown) {
  if (!editors.size) return;
  const data = JSON.stringify(message);
  for (const ws of editors) send(ws, data);
}

function send(ws: WebSocket, data: string): boolean {
  if (ws.readyState !== ws.OPEN) return false;
  // A suspended editor must not accumulate an unbounded queue of full documents.
  if (ws.bufferedAmount > 32 * 1024 * 1024) { ws.terminate(); return false; }
  ws.send(data);
  return true;
}

async function sendDoc(ws?: WebSocket, forceSnapshot = false) {
  const id = store.active;
  const revision = documentRevision;
  const doc = await store.get(id);
  const documents = await store.list();
  const latest = await store.get(id);
  // An open/edit can finish while listing documents. Never publish an obsolete snapshot.
  if (store.active !== id || documentRevision !== revision || latest !== doc) { scheduleDoc(); return; }
  let snapshot: string | undefined;
  let delta: string | undefined;
  for (const target of ws ? [ws] : editors) {
    const client = documentClients.get(target);
    if (!client || (!forceSnapshot && client.revision === revision)) continue;
    let data: string;
    if (!forceSnapshot && client.incremental && published?.id === id && client.revision === published.revision && published.revision !== revision) {
      delta ??= JSON.stringify({ type: "doc:delta", id, baseRevision: published.revision, revision,
        delta: createDocumentDelta(published.doc, doc), documents });
      data = delta;
    } else {
      snapshot ??= JSON.stringify({ type: "doc", id, revision, doc, documents });
      data = snapshot;
    }
    if (send(target, data)) client.revision = revision;
  }
  // Keep only one shared baseline, not one full document per editor/revision.
  if (editors.size && (!ws || !published)) published = { id, revision, doc };
}

let docScheduled = false;
function scheduleDoc() {
  if (docScheduled || !editors.size) return;
  docScheduled = true;
  setImmediate(() => {
    docScheduled = false;
    void sendDoc().catch((err) => console.error("[jav] no se pudo enviar el documento:", err));
  });
}
store.on("change", (id: string) => { if (id === store.active) { documentRevision++; scheduleDoc(); } });
store.on("active", () => { documentRevision++; published = null; scheduleDoc(); });
store.on("activity", (entry) => broadcast({ type: "activity", entry }));
agents.on("thread", (thread) => broadcast({ type: "agent:thread", thread }));
agents.on("removed", (id: string) => broadcast({ type: "agent:removed", id }));

type EditorMessage =
  | { type: "doc:subscribe"; protocol: number }
  | { type: "doc:resync" }
  | { type: "open"; id: string }
  | { type: "create"; name: string; template?: string }
  | { type: "kit"; kit: string; includeDemo?: boolean }
  | { type: "ops"; ops: Op[]; intent?: string }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "selection"; ids: string[] }
  | { type: "variables"; variables: Record<string, Variable | null> }
  | {
      type: "agent:send";
      ref: string;
      threadId?: string;
      provider: AgentProvider;
      model?: string;
      settings?: unknown;
      prompt: string;
      role?: AgentRole;
      review?: number;
      withSelection?: boolean;
    }
  | { type: "agent:plan"; threadId: string; approve: boolean; note?: string }
  | { type: "agent:stop"; threadId: string }
  | { type: "agent:remove"; threadId: string }
  | { type: "result"; reqId: number; ok: boolean; data?: unknown; error?: string };

async function onEditorMessage(ws: WebSocket, msg: EditorMessage) {
  switch (msg.type) {
    case "doc:subscribe": {
      const client = documentClients.get(ws);
      if (client && msg.protocol === 1) client.incremental = true;
      return;
    }
    case "doc:resync": {
      const client = documentClients.get(ws);
      if (client) client.revision = null;
      return sendDoc(ws, true);
    }
    case "open":
      return rpc.openDocument({ id: msg.id });
    case "create":
      return rpc.createDocument({ name: msg.name, template: msg.template });
    case "ops":
      return rpc.batch({ ops: msg.ops, intent: msg.intent, agent: "Tú" });
    case "kit":
      return rpc.importKit({ kit: msg.kit, includeDemo: msg.includeDemo, agent: "Tú" });
    case "undo":
      return store.undo(store.active, "Tú");
    case "redo":
      return store.redo(store.active, "Tú");
    case "selection":
      store.selection = Array.isArray(msg.ids) ? msg.ids.slice(0, 200) : [];
      return;
    case "variables":
      return rpc.setVariables({ variables: msg.variables, agent: "Tú" });
    case "agent:send": {
      const thread = await agents.send(msg);
      // Solo quien lo pidió abre la conversación nueva.
      ws.send(JSON.stringify({ type: "agent:started", ref: msg.ref, threadId: thread.id }));
      return;
    }
    case "agent:plan":
      return agents.decidePlan(msg.threadId, msg.approve === true, typeof msg.note === "string" ? msg.note : "");
    case "agent:stop":
      return agents.stop(msg.threadId);
    case "agent:remove":
      return agents.remove(msg.threadId);
    case "result": {
      const entry = pending.get(msg.reqId);
      if (!entry || entry.target !== ws) return;
      pending.delete(msg.reqId);
      clearTimeout(entry.timer);
      if (msg.ok) entry.resolve(msg.data);
      else entry.reject(new Error(msg.error ?? "error en el editor"));
      return;
    }
  }
}

// ── HTTP ──────────────────────────────────────────────────────────────
function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 20 * 1024 * 1024) throw new Error("cuerpo demasiado grande");
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// ── Quién puede hablar con el servidor ───────────────────────────────
// Host: contra DNS rebinding (una web que apunta su dominio a 127.0.0.1 tendría Host "evil.com").
// Origin: solo el propio editor (no cualquier app de localhost en otro puerto).
const LOCAL_NAMES = ["localhost", "127.0.0.1", "[::1]"];
const ALLOWED_HOSTS = new Set(LOCAL_NAMES.flatMap((h) => [`${h}:${JAV_PORT}`, ...(DEV_PORT ? [`${h}:${DEV_PORT}`] : [])]));
const ALLOWED_ORIGINS = new Set([...ALLOWED_HOSTS].map((h) => `http://${h}`));

export const isAllowedHost = (host: string | undefined) => !!host && ALLOWED_HOSTS.has(host.toLowerCase());
export const isAllowedOrigin = (origin: string | undefined) => !!origin && ALLOWED_ORIGINS.has(origin.toLowerCase());

const server = createServer(async (req, res) => {
  if (!isAllowedHost(req.headers.host)) {
    res.writeHead(421, { "content-type": "text/plain; charset=utf-8" });
    res.end("Jav Design solo acepta peticiones a localhost");
    return;
  }
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    securityHeaders(res, req.headers.host!);
    if (url.pathname === "/api/rpc" && req.method === "POST") {
      // Header propio: un sitio de otro origen no puede mandarlo sin preflight CORS.
      if (req.headers["x-jav-client"] === undefined) return json(res, 403, { ok: false, error: "falta x-jav-client" });
      // Clientes sin navegador (MCP) no mandan Origin; si lo hay, tiene que ser el editor.
      if (req.headers.origin !== undefined && !isAllowedOrigin(req.headers.origin)) return json(res, 403, { ok: false, error: "origen no permitido" });
      const { method, params } = JSON.parse(await readBody(req)) as { method: string; params?: Record<string, unknown> };
      const handler = Object.hasOwn(rpc, method) ? rpc[method] : undefined;
      if (!handler) return json(res, 404, { ok: false, error: `método desconocido "${method}"` });
      try {
        const result = await handler(params ?? {});
        reportPresence(method, params ?? {}, result);
        return json(res, 200, { ok: true, result });
      } catch (err) {
        return json(res, 200, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    }
    if (url.pathname === "/api/export" && req.method === "GET") {
      const node = url.searchParams.get("node") ?? undefined;
      const format = url.searchParams.get("format") ?? "html";
      const doc = await store.get();
      const download = (body: string, type: string, filename: string) => {
        res.writeHead(200, { "content-type": `${type}; charset=utf-8`, "content-disposition": `attachment; filename="${filename}"` });
        res.end(body);
      };
      if (format === "html") {
        const { html } = (await rpc.exportHtml({ id: node })) as { html: string };
        return download(html, "text/html", `${doc.name.replace(/[^\w.-]+/g, "-")}.html`);
      }
      if (!node) return json(res, 400, { ok: false, error: "selecciona un frame para exportar a React" });
      const out = (await rpc.exportReact({ id: node })) as { name: string; tsx: string; css: string; themeFile: string };
      if (format === "react") return download(out.tsx, "text/plain", `${out.name}.tsx`);
      if (format === "theme") return download(out.css, "text/css", out.themeFile);
      return json(res, 400, { ok: false, error: `formato desconocido "${format}"` });
    }
    if (url.pathname === "/api/health") return json(res, 200, await rpc.health({}));
    return await serveStatic(DIST, req, res, url.pathname);
  } catch (err) {
    if (res.headersSent || res.destroyed) { res.destroy(); return; }
    json(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 25 * 1024 * 1024 });
wss.on("error", (err) => console.error("[jav] WebSocket:", err.message));
wss.on("connection", (ws, req) => {
  ws.on("error", (err) => console.error("[jav] editor desconectado:", err.message));
  // El WS lanza agentes con tus cuentas: solo el editor, nunca otra página ni otra app local.
  if (!isAllowedHost(req.headers.host) || !isAllowedOrigin(req.headers.origin)) return ws.close(1008, "origen no permitido");
  editors.add(ws);
  documentClients.set(ws, { incremental: false, revision: null });
  ws.send(JSON.stringify({ type: "activity:history", entries: store.activity }));
  ws.send(JSON.stringify({ type: "agents", providers: agents.providers(), capabilities: CAPABILITIES, threads: agents.list() }));
  void sendDoc(ws).catch(() => ws.close(1011, "no se pudo abrir el documento"));
  ws.on("message", async (raw) => {
    let msg: EditorMessage;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    try {
      await onEditorMessage(ws, msg);
    } catch (err) {
      ws.send(JSON.stringify({ type: "error", message: err instanceof Error ? err.message : String(err) }));
    }
  });
  ws.on("close", () => {
    editors.delete(ws);
    documentClients.delete(ws);
    if (!editors.size) published = null;
    for (const [id, entry] of pending) {
      if (entry.target !== ws) continue;
      pending.delete(id);
      clearTimeout(entry.timer);
      entry.reject(new Error("el editor se desconectó"));
    }
  });
});

server.on("error", (err: NodeJS.ErrnoException) => {
  console.error(err.code === "EADDRINUSE"
    ? `[jav] El puerto ${JAV_PORT} ya está en uso. Abre el editor existente o ejecuta npm run desktop.`
    : `[jav] No se pudo iniciar el servidor: ${err.message}`);
  process.exitCode = 1;
});

server.listen(JAV_PORT, "127.0.0.1", () => {
  console.log(`[jav] Jav Design en http://localhost:${JAV_PORT} · documentos en ${store.dir}`);
});

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    server.close();
    for (const ws of editors) ws.terminate();
    agents.stopAll();
    try {
      await Promise.all([store.flush(), agents.save()]);
      process.exit(0);
    } catch (err) {
      console.error("[jav] no se pudo guardar antes de salir:", err);
      process.exit(1);
    }
  });
}
