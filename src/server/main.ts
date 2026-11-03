// Raíz de composición del servidor de Jav Design: crea los servicios, los conecta y arranca HTTP + WebSocket.
import { randomInt } from "node:crypto";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { CAPABILITIES } from "../core/agents/settings.ts";
import { pageById } from "../core/model/pages.ts";
import { findResolved } from "../core/render/resolve.ts";
import { createPresenceReporter } from "./agents/presence.ts";
import { createCheckpointRecorder } from "./agents/checkpoints.ts";
import { createLauncher } from "./agents/launcher.ts";
import { AgentRunner } from "./agents/runner.ts";
import { createSkillStore, defaultSkillsDir } from "./agents/skills.ts";
import { createAgentsRpc } from "./api/agentsRpc.ts";
import { createRpc, type Rpc } from "./api/rpc.ts";
import { createWebRpc } from "./api/webRpc.ts";
import { EditorHub } from "./editor/hub.ts";
import { createEditorMessageHandler, createLibraryChangeNotifier, type EditorMessage } from "./editor/messages.ts";
import { createAccessPolicy } from "./http/access.ts";
import { createHttpHandler } from "./http/router.ts";
import { AttachmentStore } from "./storage/attachments.ts";
import { DocStore } from "./storage/documents.ts";
import { LibraryIndex } from "./storage/libraries.ts";
import { GoogleFontCache } from "./storage/fontCache.ts";
import { createWebImporter } from "./web/importer.ts";
import { createNetPolicy } from "./web/netPolicy.ts";

export const JAV_PORT = Number(process.env.JAV_PORT ?? 4573);
/** Puerto de Vite: solo se admite con `npm run dev` (JAV_DEV=1). */
const DEV_PORT = process.env.JAV_DEV === "1" ? Number(process.env.JAV_DEV_PORT ?? 5173) : null;
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
// La app de escritorio corre este servidor empaquetado y le indica dónde están el editor y el MCP.
const DIST = process.env.JAV_DIST_DIR ?? join(ROOT, "dist");

// ── Servicios ─────────────────────────────────────────────────────────
const store = new DocStore(process.env.JAV_DOCS_DIR ?? join(ROOT, "documents"));
await store.init();
// Imágenes del chat en `documents/.attachments` (0700). Las usan el RPC (`attachment:` → canvas) y los agentes.
const attachments = new AttachmentStore(store.dir);
await attachments.init();
// Google Fonts bajo demanda con caché en disco (el editor nunca habla con Google). Sin red con JAV_FONTS_OFFLINE=1.
const fonts = new GoogleFontCache({
  dir: process.env.JAV_FONTS_CACHE_DIR ?? join(homedir(), ".jav-design", "fonts"),
  offline: process.env.JAV_FONTS_OFFLINE === "1",
});

// Skills del usuario para el menú `/` (spec 022 · D4): `JAV_SKILLS_DIR` o `~/.jav-design/skills`; nunca del cliente.
const skillStore = createSkillStore({ dir: defaultSkillsDir() });
// Punto de control por encargo (D7): escucha `committed` del DocStore; el runner abre y cierra cada encargo.
// `agents` se crea justo después: las funciones solo se llaman con el servidor ya en marcha.
const checkpoints = createCheckpointRecorder({
  store,
  // `isBusy` cubre también el hueco en que el encargo arranca (lee contexto, skill o imágenes) antes de `running`.
  isRunning: (threadId) => agents.isBusy(threadId),
  onChange: (threadId) => void agents.refreshCheckpoints(threadId),
});

const agents = new AgentRunner(store.dir, {
  port: JAV_PORT,
  mcp: process.env.JAV_MCP_BUNDLE
    ? // Dentro de Electron: el propio ejecutable hace de Node.
      { command: process.execPath, args: [process.env.JAV_MCP_BUNDLE], env: { ELECTRON_RUN_AS_NODE: "1" } }
    : { command: join(ROOT, "node_modules/.bin/tsx"), args: [fileURLToPath(new URL("./mcp.ts", import.meta.url))] },
  attachments,
  skills: skillStore,
  checkpoints,
  async context() {
    const doc = await store.get();
    const pageId = store.activePage();
    const selection = store.selection.slice(0, 12).map((id) => ({ id, name: findResolved(doc, id)?.name ?? id }));
    return { docId: store.active, docName: doc.name, page: { id: pageId, name: pageById(doc, pageId)?.name ?? pageId }, selection };
  },
});
await agents.init();

const hub = new EditorHub(store);
// Librerías compartidas (spec 032): un índice para todo el servidor (caché de hashes por documento) e ids de
// librería y prefijos con el generador criptográfico (`randomInt` no tiene sesgo de módulo).
const libraries = new LibraryIndex(store);
const randomId = (alphabet: string, length: number) => Array.from({ length }, () => alphabet[randomInt(alphabet.length)]).join("");
// Zonas de los agentes en paralelo (spec 021 · D4): el RPC rechaza los lotes de un agente de grupo fuera de su contenedor.
// El Crítico de variantes (spec 019 · V6) solo mira: el RPC (y applyStyle, vía createRpc) rechaza toda mutación suya.
const baseRpc = createRpc(store, hub.bridge, attachments, {
  zoneOf: (agent, docId) => agents.zoneOf(agent, docId),
  groupDocOf: (agent) => agents.groupDocOf(agent),
  readOnlyOf: (agent) => agents.readOnlyOf(agent),
  libraries,
  randomId,
});
const launcher = createLauncher({
  runner: agents,
  rpc: baseRpc,
  store,
  // Lo que lanza un agente externo se anuncia a todos los editores (aviso con «Ver» y «Detener todos»).
  onLaunch: (e) => {
    if (e.origin === "mcp") hub.broadcast({ type: "agent:group", groupId: e.groupId, origin: "mcp", by: e.by, count: e.count, threadIds: e.threadIds });
  },
});
// Importar una web (spec 025 · D4, D9, S12): `JAV_WEB_IMPORT`, `JAV_WEB_IMPORT_PRIVATE` y `CHROME_PATH` solo se
// leen aquí, del entorno del servidor. Puertos de Jav prohibidos: los fijos, JAV_PORT, JAV_DEV_PORT (aunque no
// sea modo dev) y el real en el que escucha el servidor (la app de escritorio usa uno libre).
const webPorts = (): number[] => {
  const ports = [JAV_PORT, DEV_PORT ?? Number(process.env.JAV_DEV_PORT ?? 5173)];
  const address = server.address();
  if (address && typeof address === "object") ports.push(address.port);
  return ports.filter((n) => Number.isInteger(n) && n > 0);
};
const webPolicy = createNetPolicy({ javPorts: webPorts, allowPrivate: process.env.JAV_WEB_IMPORT_PRIVATE === "1" });
const webImporter = createWebImporter({ policy: webPolicy, chromePath: process.env.CHROME_PATH });
// Solo `POST /api/rpc` (`importWeb`) y el WS (`web:import`, firmado «Tú»); nunca `baseRpc`.
const webRpc = createWebRpc({
  importer: webImporter,
  batch: (p) => baseRpc.batch!(p),
  findSpace: (p) => baseRpc.findSpace!(p),
  attachments,
  runner: agents,
  enabled: process.env.JAV_WEB_IMPORT !== "0",
  javPorts: webPorts,
  setFonts: (p) => baseRpc.setFonts!(p),
  fontIds: async (id) => Object.keys((await store.get(id)).fonts ?? {}),
});
// Solo `POST /api/rpc` ve spawnAgents/agentsStatus/stopAgents/pickVariant (D9 · 2); el WebSocket usa `baseRpc` y lanza,
// puntúa y elige con `agent:launch`/`agent:judge`/`agent:pickVariant`.
const rpc: Rpc = {
  ...baseRpc,
  ...createAgentsRpc({ launcher, runner: agents, bridge: hub.bridge, enabled: process.env.JAV_SPAWN !== "0" }),
  ...webRpc.http,
};
const access = createAccessPolicy(JAV_PORT, DEV_PORT);
const reportPresence = createPresenceReporter(store, (entry) => hub.broadcast({ type: "presence", entry }));
const onEditorMessage = createEditorMessageHandler({ hub, rpc: baseRpc, store, agents, launcher, skills: skillStore, checkpoints, web: webRpc });

// ── Eventos que se difunden a los editores ───────────────────────────
store.on("activity", (entry) => hub.broadcast({ type: "activity", entry }));
// Página activa cambiada (editor, deshacer que la quita…). `id` es el documento.
store.on("page", (docId: string, page: string) => hub.broadcast({ type: "page", id: docId, page }));
agents.on("thread", (thread) => hub.broadcast({ type: "agent:thread", thread }));
agents.on("removed", (id: string) => hub.broadcast({ type: "agent:removed", id }));
// Spec 032 · D7/S9: una librería que cambia avisa sin contenido, como mucho una vez cada 1,5 s por librería.
const libraryChanges = createLibraryChangeNotifier({ broadcast: (msg) => hub.broadcast(msg) });
store.on("change", (id: string, doc: { library?: { id?: unknown } } | undefined) => libraryChanges.change(id, doc));

// ── HTTP + WebSocket ──────────────────────────────────────────────────
const server = createServer(
  createHttpHandler({
    access,
    rpc,
    store,
    attachments,
    fonts,
    dist: DIST,
    onRpc: (method, params, result) => void reportPresence(method, params, result).catch(() => {}),
  }),
);

const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 25 * 1024 * 1024 });
wss.on("error", (err) => console.error("[jav] WebSocket:", err.message));
wss.on("connection", (ws, req) => {
  ws.on("error", (err) => console.error("[jav] editor desconectado:", err.message));
  // El WS lanza agentes con tus cuentas: solo el editor, nunca otra página ni otra app local.
  if (!access.isAllowedHost(req.headers.host) || !access.isAllowedOrigin(req.headers.origin)) return ws.close(1008, "origen no permitido");
  hub.add(ws);
  ws.send(JSON.stringify({ type: "activity:history", entries: store.activity }));
  ws.send(JSON.stringify({ type: "agents", providers: agents.providers(), capabilities: CAPABILITIES, threads: agents.list() }));
  void hub.sendDoc(ws).catch(() => ws.close(1011, "no se pudo abrir el documento"));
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
  ws.on("close", () => hub.remove(ws));
});

server.on("error", (err: NodeJS.ErrnoException) => {
  console.error(
    err.code === "EADDRINUSE"
      ? `[jav] El puerto ${JAV_PORT} ya está en uso. Abre el editor existente o ejecuta npm run desktop.`
      : `[jav] No se pudo iniciar el servidor: ${err.message}`,
  );
  process.exitCode = 1;
});

server.listen(JAV_PORT, "127.0.0.1", () => {
  console.log(`[jav] Jav Design en http://localhost:${JAV_PORT} · documentos en ${store.dir}`);
});

// ── Apagado: guarda documentos e historial del chat antes de salir ───
let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    server.close();
    hub.terminateAll();
    // Antes de parar a los agentes: suelta los relojes de 20 min y las esperas de agentsStatus.
    launcher.dispose();
    agents.stopAll();
    checkpoints.dispose();
    libraryChanges.dispose();
    // Mata el Chrome de una importación en curso y borra su perfil temporal.
    await webImporter.dispose().catch(() => {});
    try {
      await Promise.all([store.flush(), agents.save()]);
      process.exit(0);
    } catch (err) {
      console.error("[jav] no se pudo guardar antes de salir:", err);
      process.exit(1);
    }
  });
}
