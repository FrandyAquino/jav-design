import { registryAssetLoader } from './registries/assets.ts';
import { createRegistriesRpc } from './api/registriesRpc.ts';
import { createRegistryHttp } from './registries/http.ts';
import { createRegistryResolver } from './registries/resolver.ts';
import { createRegistrySettings } from './registries/settings.ts';
import { createRegistryStore } from './registries/store.ts';
import { RegistryService } from './registries/service.ts';
import { createGuards } from './api/guards.ts';
import { TeamRuntime } from "./agents/teamRuntime.ts";
import { deliverySnapshot } from "./agents/deliveryVerification.ts";
import { withDeliveryEvidence } from "./api/deliveryEvidenceRpc.ts";
import { TeamStorage } from "./agents/teamStorage.ts";
import { createTeamsRpc } from "./api/teamsRpc.ts";
import { editorAgentContext } from "./collaboration/context.ts";
import { createBranchesRpc, BranchStore, defaultBranchesDir } from "./api/branchesRpc.ts";
import { createPluginsRpc } from "./api/pluginsRpc.ts";
import { createCodeRuntime } from "./code/runtime.ts";
import { captureTokenMessage, shellPathMessage } from "./desktopIpc.ts";
import { createQuitFlush } from "./quitIpc.ts";
import { createDesktopDocumentChannel } from "./documentFileIpc.ts";
// Raíz de composición del servidor de Jav Design: crea los servicios, los conecta y arranca HTTP + WebSocket.
import { MAX_WS_MESSAGE_BYTES, NATIVE_RENDERER_QUERY, nativeRendererId } from "../core/editorProtocol.ts";
import { randomInt } from "node:crypto";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { CAPABILITIES } from "../core/agents/settings.ts";
import { createPresenceReporter } from "./agents/presence.ts";
import { createCheckpointRecorder } from "./agents/checkpoints.ts";
import { createSeedMemory } from "../core/agents/artDirection.ts";
import { createLauncher } from "./agents/launcher.ts";
import { createIconCommission } from "./agents/iconTask.ts";
import { AgentRunner, scrubSecretEnv } from "./agents/runner.ts";
import { createApiHttp } from "./agents/api/http.ts";
import { createMcpToolSession } from "./agents/api/mcpTools.ts";
import { createFileConversations } from "./agents/api/conversations.ts";
import { createProfileFile, createProfileStore } from "./agents/api/profileStore.ts";
import { createApiRuntime } from "./agents/api/runtime.ts";
import { createSkillStore, defaultSkillsDir } from "./agents/skills.ts";
import { createAgentsRpc } from "./api/agentsRpc.ts";
import { createDocLocks } from "./api/docLocks.ts";
import { createDocumentRpc, documentBusyReason } from "./api/documentRpc.ts";
import { createHomeSystemMessages } from "./editor/homeSystemMessages.ts";
import { createVersionsRpc } from "./api/versionsRpc.ts";
import { createShareRpc } from "./api/shareRpc.ts";
import { defaultSharesDir, ShareStore } from "./share/store.ts";
import { createAssetsRpc } from "./api/assetsRpc.ts";
import { createSvgRpc } from "./api/svgRpc.ts";
import { createAssetHttp } from "./assets/http.ts";
import { assetEnvSnapshot, createAssetSettingsFile, createLiveAssetSettings, privateDirOf } from "./assets/settings.ts";
import { createAssetJobs, type AssetJobs } from "./assets/jobs.ts";
import { createLiveAssetProviders } from "./assets/providers.ts";
import { createRpc, disposeRpc, handoffContextsOf, type BatchPreview, type Rpc } from "./api/rpc.ts";
import { createReceiptStore } from "./handoff/receiptStore.ts";
import { createHandoffMessages } from "./editor/handoffMessages.ts";
import { createDraftPublisher } from "./agents/drafts.ts";
import { createWebRpc } from "./api/webRpc.ts";
import { EditorHub } from "./editor/hub.ts";
import { announceAssetJob, assetJobsMessage, createEditorMessageHandler, createLibraryChangeNotifier, type EditorMessage } from "./editor/messages.ts";
import { createAccessPolicy } from "./http/access.ts";
import { createModelStore, defaultModelsDir } from "./http/models.ts";
import { createHttpHandler } from "./http/router.ts";
import { createMcpRegistration } from "./mcpRegistration.ts";
import { mcpDirectory, packagedMcpLaunch } from "./mcpInstance.ts";
import { webMcpLaunch } from "./mcpWeb.ts";
import { createHomeSummaryRpc } from "./api/homeSummary.ts";
import { HomeIndex } from "./storage/homeIndex.ts";
import { attachIdeBridge } from "./ide/bridge.ts";
import { AttachmentStore } from "./storage/attachments.ts";
import { DocStore, COMMITTED_EVENT, type CommittedEvent } from "./storage/documents.ts";
import { LibraryIndex } from "./storage/libraries.ts";
import { GoogleFontCache } from "./storage/fontCache.ts";
import { createDecoderPool } from "./web/decoderPool.ts";
import { createWebImporter, extractorModeOf } from "./web/importer.ts";
import { createNetPolicy, selfAddresses } from "./web/netPolicy.ts";
import { lookup as dnsLookup } from "node:dns/promises";
import { createCaptureRpc } from "./api/captureRpc.ts";
import { createRasterCommit, createWebCommit } from "./api/webCommit.ts";
import { createCaptureMessageHandler } from "./editor/captureMessages.ts";
import { createCaptureSettingsFile, createLiveCaptureSettings } from "./web/captureSettings.ts";
import { createCaptureHistory, createDesktopCaptureHistory } from "./web/captureHistory.ts";
import { findChrome } from "./web/chrome.ts";
import { createHeadedCaptureSession } from "./web/headedSource.ts";
import { livePorts } from "./web/livePorts.ts";
import { JAV_APP_PORTS } from "../core/web/urlPolicy.ts";
import { channelDirs, explicitDir } from "./channelHome.ts";
import { channelsDirOf, createPeerPorts, type ChannelName } from "./web/channelPorts.ts";
import { createDesktopBridge, routeUpgrades } from "./web/desktopBridge.ts";
import { createDesktopCaptureSession } from "./web/desktopSource.ts";

export const JAV_PORT = Number(process.env.JAV_PORT ?? 4573);
/** Puerto de Vite: solo se admite con `npm run dev` (JAV_DEV=1). */
const DEV_PORT = process.env.JAV_DEV === "1" ? Number(process.env.JAV_DEV_PORT ?? 5173) : null;
/** Puertos de Jav que ninguna salida de red (webs, assets, proveedores por API) puede usar: el servidor y Vite, aunque no sea modo dev. */
const CONFIGURED_PORTS = [JAV_PORT, DEV_PORT ?? Number(process.env.JAV_DEV_PORT ?? 5173)].filter((n) => Number.isInteger(n) && n > 0);
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
// La app de escritorio corre este servidor empaquetado y le indica dónde están el editor y el MCP.
const DIST = process.env.JAV_DIST_DIR ?? join(ROOT, "dist");

// ── Claves de assets (spec 034 · D6, S3): leídas una vez y fuera del entorno ANTES de crear ningún servicio ──
// Las pone la persona en Ajustes › Proveedores de imágenes (archivo privado fuera del repositorio); las variables
// del entorno, si traen valor, ganan (desarrollo y pruebas). Viven solo en los cierres de `settings.ts` y
// `providers.ts`; ni los agentes (runner, que además las filtra) ni ningún hijo las heredan.
const assetSettings = await createLiveAssetSettings({
  file: createAssetSettingsFile(privateDirOf(process.env)),
  env: assetEnvSnapshot(process.env),
  javPorts: new Set(CONFIGURED_PORTS),
});
scrubSecretEnv(process.env);
// Escritorio (fase 5): Node ya leyó la caché de compilación al arrancar; ningún hijo (agentes, Chrome, plugins) la hereda.
// Nunca una caché de compilación heredada: su bytecode correría aquí sin firma (revisión de seguridad, fase 5).
delete process.env.NODE_COMPILE_CACHE;
const browserHistoryDir = process.env.JAV_CAPTURE_HISTORY_DIR;
delete process.env.JAV_CAPTURE_HISTORY_DIR;

// Sprint 7 · sesión IDE: la extensión fija una carpeta privada y duradera por documento para el historial (fuera de
// su carpeta temporal) y el `.jav` de la sesión es una copia del archivo del usuario. Sin `JAV_IDE_DOC`, nada cambia.
const IDE_HISTORY = process.env.JAV_IDE_DOC && isAbsolute(process.env.JAV_IDE_HISTORY_DIR ?? "") ? process.env.JAV_IDE_HISTORY_DIR : undefined;
const store = new DocStore(process.env.JAV_DOCS_DIR ?? join(ROOT, "documents"), IDE_HISTORY ? { historyParent: IDE_HISTORY, hostCopy: true, trace: (line) => console.log(line) } : {});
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
  recoveryFile: join(store.dir, ".chat-checkpoints.json"),
  // `isBusy` cubre también el hueco en que el encargo arranca (lee contexto, skill o imágenes) antes de `running`.
  isRunning: (threadId) => agents.isBusy(threadId),
  onChange: (threadId) => void agents.refreshCheckpoints(threadId),
});

const packagedMcp = import.meta.url.endsWith("/server.mjs") && process.env.JAV_MCP_BUNDLE;
const registeredMcp = packagedMcp
    ? // Dentro de Electron: el propio ejecutable hace de Node.
      packagedMcpLaunch(process.execPath, packagedMcp)
    : { command: process.execPath, args: ["--import", import.meta.resolve("tsx"), fileURLToPath(new URL("./mcp.ts", import.meta.url))] };
// Solo los turnos locales usan el artefacto. El registro externo conserva la identidad de su lanzador.
const prepareMcp = process.argv.includes("--prepare-mcp");
const sharedAgentMcp = !packagedMcp && DEV_PORT === null && (prepareMcp || process.argv.includes("--web-mcp"))
  ? await webMcpLaunch(undefined, prepareMcp) ?? registeredMcp : registeredMcp;
// Nightly separa exportaciones y carpeta de trabajo de los agentes (`desktop/channel.ts`). La raíz de exportación
// llega al MCP del chat por su entorno; el lanzador registrado (`registeredMcp`) no cambia: es su identidad.
// El MCP del chat deriva su raíz del paquete; solo una sustitución explícita (pruebas) se le pasa por su entorno.
const exportRoot = explicitDir(process.env, "JAV_EXPORT_ROOT");
const agentMcp = exportRoot
  ? { ...sharedAgentMcp, env: { ...sharedAgentMcp.env, JAV_EXPORT_ROOT: exportRoot } } : sharedAgentMcp;
// Carpeta de trabajo del canal del paquete (o `JAV_AGENT_WORKDIR` absoluta); una sustitución no válida detiene el arranque.
const agentWorkdir = channelDirs(process.env).agentWorkdir;
const mcpRegistration = createMcpRegistration({
  privateDir: mcpDirectory(privateDirOf(process.env), packagedMcp ? "desktop" : "source", process.env.JAV_PRIVATE_DIR),
  instance: process.env.JAV_INSTANCE_ID, launch: registeredMcp,
});
const apiProfiles = await createProfileStore({ file: createProfileFile(privateDirOf(process.env), new Set(CONFIGURED_PORTS)), javPorts: new Set(CONFIGURED_PORTS) });
const apiRuntime = createApiRuntime({
  profiles: apiProfiles,
  conversations: createFileConversations(join(store.dir, ".agents-api")),
  http: createApiHttp({ javPorts: () => CONFIGURED_PORTS }),
  tools: createMcpToolSession,
  mcp: agentMcp,
  cwd: agentWorkdir,
});
const homeIndex = new HomeIndex(store, privateDirOf(process.env));
const hub = new EditorHub(store, IDE_HISTORY ? undefined : () => homeIndex.listForEditor());
const artSeeds = createSeedMemory();
// Vista previa en vivo de lo que cada agente está escribiendo; el preparador lo pone el RPC al crearse.
let previewBatch: BatchPreview | undefined;
const drafts = createDraftPublisher({
  activeDoc: () => store.active,
  document: (id) => store.get(id),
  prepare: (before, batch, docId, agent) => {
    if (!previewBatch) throw new Error("vista previa no disponible");
    return previewBatch(before, docId, agent, batch);
  },
  connected: () => hub.size > 0,
  broadcast: (message) => hub.broadcast(message),
});
const agents = new AgentRunner(store.dir, {
  seeds: artSeeds,
  drafts,
  traceCommits: process.env.JAV_AGENT_TRACE === "1",
  cliInactivityMs: Number(process.env.JAV_CLI_INACTIVITY_MS ?? 0),
  port: JAV_PORT,
  workdir: agentWorkdir,
  mcp: agentMcp,
  api: apiRuntime,
  attachments,
  skills: skillStore,
  checkpoints,
  deliveryTracking: true,
  diagnosticStage: (windowId, event) => hub.diagnosticStage(windowId, event),
  context: (scope, withSelection) => editorAgentContext(store, scope, withSelection),
});
await agents.init();

store.on(COMMITTED_EVENT, (event: CommittedEvent) => {
  const before = deliverySnapshot(event.docId, event.prev, "");
  const after = deliverySnapshot(event.docId, event.next, store.headRevision(event.docId));
  agents.observeDeliveryMutation({ agent: event.agent, before: { docId: before.docId, roots: before.roots }, after });
});
store.on("removed", (docId: string, doc: CommittedEvent["prev"] | undefined) => {
  if (!doc) { agents.invalidateDeliveryResults(docId); return; }
  const before = deliverySnapshot(docId, doc, "");
  agents.observeDeliveryMutation({ agent: "Tú", before: { docId, roots: before.roots }, after: { docId, revision: store.headRevision(docId), roots: {} } });
});

store.on(COMMITTED_EVENT, (event: CommittedEvent) => drafts.committed(event.agent, event.docId));
store.on(COMMITTED_EVENT, (event: CommittedEvent) => {
  agents.sendObservation.committed(event, (windowId, event, record) => hub.diagnosticCommit(windowId, event, record));
});

// Librerías compartidas (spec 032): un índice para todo el servidor (caché de hashes por documento) e ids de
// librería y prefijos con el generador criptográfico (`randomInt` no tiene sesgo de módulo).
const libraries = new LibraryIndex(store);
const randomId = (alphabet: string, length: number) => Array.from({ length }, () => alphabet[randomInt(alphabet.length)]).join("");
// Un candado por documento para todo el servidor: lotes del RPC y gestionar documentos (Sprint 6) comparten cola.
const docLocks = createDocLocks();
const ide = attachIdeBridge({ store, exclusive: docLocks, editors: () => hub.size });
const shares = new ShareStore({ dir: defaultSharesDir(process.env, store.dir) });
await shares.init();
const shareRpc = createShareRpc({ store, exclusive: docLocks, shares, fonts, origin: `http://127.0.0.1:${JAV_PORT}` });
// Zonas de los agentes en paralelo (spec 021 · D4): el RPC rechaza los lotes de un agente de grupo fuera de su contenedor.
// El Crítico de variantes (spec 019 · V6) solo mira: el RPC (y applyStyle, vía createRpc) rechaza toda mutación suya.
const codeRuntime = createCodeRuntime();
let registryService: RegistryService;
// U3 · recibos de entrega: historial privado por documento, fuera del `.jav`.
const handoffReceipts = createReceiptStore({ dir: join(privateDirOf(process.env), "handoff-receipts") });
const baseRpc = createRpc(store, hub.bridge, attachments, {
  onBatchPreview: (preview) => { previewBatch = preview; },
  handoffReceipts,
  onHandoffReceipt: docId => hub.broadcast({ type: "handoff:changed", docId }),
  proposalIdentityOf: agent => teams.previewIdentity(agent),
  proposalFonts: fonts.cacheOnly(),
  registrySource: source => registryService.captureSource(source),
  updateRegistry: (p, id, guard) => registryService.updateConsumer(p, id, guard),
  siteFonts: fonts,
  codeRuntime,
  editorContextOf: agent => agents.editorContextOf(agent),
  exportsAllowedOf: agent => agents.exportsAllowedOf(agent),
  onDocumentActivated: agent => agents.clearEditorContext(agent),
  zoneOf: (agent, docId) => agents.zoneOf(agent, docId),
  groupDocOf: (agent) => agents.groupDocOf(agent),
  isChatAgent: (agent) => agents.isChatAgent(agent),
  chatOwnerOf: (agent) => agents.chatOwnerOf(agent),
  documentsAllowedOf: (agent) => agents.documentsAllowedOf(agent),
  readOnlyOf: (agent) => agents.readOnlyOf(agent),
  libraries,
  randomId,
  exclusive: docLocks,
});
const teams = new TeamRuntime({runner:agents,store,exclusive:docLocks,batch:baseRpc.batch!,storage:new TeamStorage(join(store.dir,".teams")),onArchived:id=>hub.broadcast({type:"team:archived",id}),onState:(state,presence)=>hub.publishTeam(state, presence)});
await teams.init();
const teamsRpc = createTeamsRpc({teams,runner:agents,store,bridge:hub.bridge,enabled:process.env.JAV_SPAWN !== "0"});
const launcher = createLauncher({
  runner: agents,
  rpc: baseRpc,
  store,
  seeds: artSeeds,
  recoveryFile: join(store.dir, ".orchestra.json"),
  // Lo que lanza un agente externo se anuncia a todos los editores (aviso con «Ver» y «Detener todos»).
  onLaunch: (e) => {
    if (e.origin === "mcp") hub.broadcast({ type: "agent:group", groupId: e.groupId, origin: "mcp", by: e.by, count: e.count, threadIds: e.threadIds });
  },
});
// Importar una web (spec 025 · D4, D9, S12): `JAV_WEB_IMPORT`, `JAV_WEB_IMPORT_PRIVATE` y `CHROME_PATH` solo se
// leen aquí, del entorno del servidor. Puertos de Jav prohibidos: los fijos, JAV_PORT, JAV_DEV_PORT (aunque no
// sea modo dev) y el real en el que escucha el servidor (la app de escritorio usa uno libre).
// El puerto vivo y verificado de la otra app de escritorio (producción/Nightly), aunque haya caído a uno libre.
const ownChannel = process.env.JAV_DESKTOP_CHANNEL === "nightly" || process.env.JAV_DESKTOP_CHANNEL === "production"
  ? process.env.JAV_DESKTOP_CHANNEL as ChannelName : null;
const peerPorts = createPeerPorts({ dir: channelsDirOf(process.env), self: ownChannel });
peerPorts.start();
// Primer descubrimiento antes de escuchar: ninguna importación ni captura empieza sin conocer el puerto del otro canal.
await peerPorts.ready();
const webPorts = (): number[] => {
  const address = server.address();
  return [...CONFIGURED_PORTS, ...peerPorts.ports(), ...(address && typeof address === "object" ? [address.port] : [])];
};
const webPolicy = createNetPolicy({ javPorts: webPorts, allowPrivate: process.env.JAV_WEB_IMPORT_PRIVATE === "1" });
// Spec 066 · D5: `JAV_WEB_EXTRACTOR=v1|v2|auto` (desconocido = `auto`) también solo de aquí; `v1` apaga v2 sin
// desplegar nada. El pool arranca un hilo de decodificación por importación (D4), nunca uno compartido.
// Spec 066 · F2-T9 (cambio no aditivo declarado): un solo pool para el importador y la captura en vivo; sigue
// arrancando un hilo por trabajo (el pool no comparte hilos entre trabajos).
const decoderPool = createDecoderPool();
const webImporter = createWebImporter({
  policy: webPolicy,
  chromePath: process.env.CHROME_PATH,
  extractor: extractorModeOf(process.env.JAV_WEB_EXTRACTOR),
  decoderPool,
});
// Solo `POST /api/rpc` (`importWeb`) y el WS (`web:import`, firmado «Tú»); nunca `baseRpc`.
const webRpc = createWebRpc({
  importer: webImporter,
  batch: (p) => baseRpc.batch!(p),
  findSpace: (p) => baseRpc.findSpace!(p),
  attachments,
  runner: agents,
  enabled: process.env.JAV_WEB_IMPORT !== "0",
  javPorts: webPorts,
  // Spec 066 · F3-T6: solo lectura (nombres de página del carril).
  docOf: (id) => store.get(id),
});
// Assets con IA (spec 034): proveedores con destinos fijos (D2), trabajos = placeholders difundidos a todos los
// editores sin dueño ni prompt (D8) y el RPC con las guardas (S2). El WS usa `assets` firmado «Tú»; `assets.http`
// solo va en `POST /api/rpc`, nunca en `baseRpc`.
const models = createModelStore(defaultModelsDir());
const assetHttp = createAssetHttp({ javPorts: webPorts });
// Siguen a los ajustes: guardar una clave aplica sin reiniciar; lo que ya está en curso termina con la suya.
const assetProviders = createLiveAssetProviders(() => assetSettings.config(), assetHttp, { modelStatus: () => models.status() });
const rawAssetJobs = createAssetJobs({ onChange: (views) => hub.broadcast(assetJobsMessage(views)) });
// `assets:started` del WS: quien pidió el trabajo recibe su id en cuanto existe (contexto asíncrono de messages.ts).
const assetJobs: AssetJobs = {
  ...rawAssetJobs,
  start(spec) {
    const started = rawAssetJobs.start(spec);
    announceAssetJob(started.view.id);
    return started;
  },
};
const assets = createAssetsRpc({
  providers: assetProviders,
  jobs: assetJobs,
  enabled: assetSettings.config().enabled,
  batch: (p) => baseRpc.batch!(p),
  findSpace: (p) => baseRpc.findSpace!(p),
  async getDocument(docId) {
    const id = docId ?? store.active;
    return { id, doc: await store.get(id) };
  },
  attachments: {
    async save(bytes) {
      const saved = await attachments.save(bytes);
      return { id: saved.id, width: saved.width, height: saved.height };
    },
    read: (id) => attachments.read(id),
  },
  bridge: hub.bridge,
  runner: agents,
  commissionIcon: createIconCommission(agents),
});
// `jav_import_svg` con `jobId` (D7): el del RPC HTTP sabe de encargos de icono; el de `baseRpc` (WS) los rechaza.
const svgWithIcons = createSvgRpc({ batch: (p) => baseRpc.batch!(p), iconJobs: assets.iconJobs });

// «Capturar web» (spec 066 · fase 2, F2-T9; D12, C8): solo el WS del editor (`capture:*`, firmado «Tú»); nada de
// esto entra en `rpc`, `baseRpc` ni el MCP. `JAV_WEB_IMPORT=0` también la apaga (`disabled`). Los puertos de Jav
// se leen en cada decisión (el real se conoce al escuchar); las IPs propias, también (VPN, wifi).
const captureEnabled = process.env.JAV_WEB_IMPORT !== "0";
// Vista viva de los puertos (`livePorts`): cada miembro se resuelve contra lo que `webPorts()` da en ese momento.
// El navegador de captura solo protege los puertos donde escucha Jav (sin el 5173 fijo: es el Vite de la persona).
const liveJavPorts = livePorts(() => {
  const address = server.address();
  // También los puertos preferidos de las apps de producción y Nightly: una no puede capturar a la otra.
  return [JAV_PORT, ...JAV_APP_PORTS, ...peerPorts.ports(), ...(DEV_PORT === null ? [] : [DEV_PORT]), ...(address && typeof address === "object" ? [address.port] : [])];
});
const captureSettings = captureEnabled ? await createLiveCaptureSettings(createCaptureSettingsFile(privateDirOf(process.env))) : null;
// El historial de Electron pertenece a su perfil. Las pestañas web siguen con su historial en memoria.
const captureHistory = captureSettings ? createCaptureHistory() : null;
const desktopHistory = captureSettings && process.send && browserHistoryDir && isAbsolute(browserHistoryDir)
  ? await createDesktopCaptureHistory(browserHistoryDir, captureSettings.get().remember)
  : undefined;
const captureSession = captureSettings
  ? createHeadedCaptureSession({
      chromePath: findChrome(process.env, process.platform),
      privateDir: privateDirOf(process.env),
      settings: captureSettings,
      javPorts: liveJavPorts,
      ownIps: () => new Set(selfAddresses()),
      lookup: async (host) => (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address),
      decoderPool,
      instanceId: process.env.JAV_INSTANCE_ID ?? null,
      // Solo códigos fijos del catálogo; nunca texto de la página.
      log: (code) => console.warn(`[jav] captura: ${code}`),
    })
  : null;
// Spec 066 · F4-T4 (D13, C9): vista integrada del escritorio. Solo con canal IPC (lanzado por la app de escritorio):
// el token del puente llega por IPC (`jav:captureToken`), nunca por el entorno. Sin IPC (servidor reutilizado o
// `npm run dev`/`npm start`) no hay puente y `/desktop-capture` responde como cualquier ruta desconocida.
const desktopBridge = captureSettings && process.send
  ? createDesktopBridge({ isAllowedHost: (host) => access.isAllowedHost(host), log: (code) => console.warn(`[jav] captura: ${code}`) })
  : null;
const desktopCapture = desktopBridge
  ? createDesktopCaptureSession({
      bridge: desktopBridge,
      remember: () => captureSettings?.get().remember === true,
      decoderPool,
      javPorts: liveJavPorts,
      ownIps: () => new Set(selfAddresses()),
      lookup: async (host) => (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address),
      log: (code) => console.warn(`[jav] captura: ${code}`),
    })
  : null;
// Una orquestación por fuente (Chrome con ventana y, con puente, la vista integrada); las dos con el mismo tramo.
const captureRpcFor = (session: Parameters<typeof createCaptureRpc>[0]["session"]) =>
  createCaptureRpc({
    session,
    // El mismo tramo común que «Importar web» (imágenes → fuentes → un lote), con el `batch` de `baseRpc`.
    commit: createWebCommit({
      batch: (p) => baseRpc.batch!(p),
      attachments,
      // Spec 066 · F3-T6: solo lectura (ids para componentizar sin choques y nombres de página del carril).
      docOf: (id) => store.get(id),
    }),
    commitRaster: createRasterCommit({ batch: (p) => baseRpc.batch!(p) }),
    docOf: (id) => store.get(id),
    findSpace: (p) => baseRpc.findSpace!(p),
    enabled: captureEnabled,
    log: (code) => console.warn(`[jav] captura: ${code}`),
  });
const captureMessages = captureSession && captureSettings
  ? createCaptureMessageHandler({
      capture: captureRpcFor(captureSession),
      session: captureSession,
      // Solo el socket del renderer nativo (`hub.isNativeEditor`) controla la vista integrada.
      ...(desktopCapture ? { desktop: { session: desktopCapture, capture: captureRpcFor(desktopCapture), isNative: (ws) => hub.isNativeEditor(ws), history: desktopHistory } } : {}),
      settings: captureSettings,
      ...(captureHistory ? { history: captureHistory } : {}),
      // Documento activo y la página de este socket (o la activa), fijados en el momento de `take`.
      targetOf(ws) {
        const docId = store.active;
        const peer = hub.humans.get(ws);
        const preferred = peer?.docId === docId ? peer.pageId : undefined;
        return { docId, pageId: store.activePage(docId, preferred ?? undefined) };
      },
    })
  : undefined;

// Solo `POST /api/rpc` ve spawnAgents/agentsStatus/stopAgents/pickVariant (D9 · 2); el WebSocket usa `baseRpc` y lanza,
// puntúa y elige con `agent:launch`/`agent:judge`/`agent:pickVariant`.
const registrySettings = await createRegistrySettings({ dir: join(privateDirOf(process.env), 'registry-settings') });
const registryHttp = createRegistryHttp({ javPorts: () => [JAV_PORT, ...(DEV_PORT === null ? [] : [DEV_PORT])] });
const registryResolver = createRegistryResolver({ http: registryHttp, origins: registrySettings.origins, tokenFor: registrySettings.tokenFor });
registryService = new RegistryService({ documents: store, storage: createRegistryStore(join(store.dir, '.registries')), exclusive: docLocks,
  resolve: (refs, signal) => registryResolver.resolve(refs, signal),
  convert: async (graph, options) => (await import('./registries/converter.ts')).convertRegistryGraph(graph, { ...options, loadAsset: registryAssetLoader(registryHttp) }),
});
const registries = createRegistriesRpc({ service: registryService, resolver: registryResolver, settings: registrySettings,
  guards: createGuards(store, { readOnlyOf: a => agents.readOnlyOf(a), groupDocOf: a => agents.groupDocOf(a), zoneOf: (a, id) => agents.zoneOf(a, id) }), isChatAgent: a => agents.isChatAgent(a),
});
const rpc: Rpc = withDeliveryEvidence({
  ...baseRpc,
  ...createHomeSummaryRpc(homeIndex),
  ...registries.http,
  ...teamsRpc,
  ...createAgentsRpc({ launcher, runner: agents, bridge: hub.bridge, enabled: process.env.JAV_SPAWN !== "0" }),
  ...webRpc.http,
  ...assets.http,
  importSvg: svgWithIcons.importSvg,
}, {
  store, contextOf: agent => agents.editorContextOf(agent),
  viewOf: windowId => hub.bridge.connected() ? hub.bridge.views?.().find(view => view.windowId === windowId) : undefined,
  authorize: (agent, token, method) => agents.deliveryAccess(agent, token, method),
});
const access = createAccessPolicy(JAV_PORT, DEV_PORT);
const reportPresence = createPresenceReporter(store, (entry) => hub.publishPresence(entry), {
  publish: (entry, legacy) => hub.publishScan(entry, legacy),
  team: (agent, method, docId, ids, ref) => agents.matchesTeamRead(agent, ref)
    ? teams.beginRead(agent, method, docId, ids) : undefined,
});
// Sprint 6 · renombrar, duplicar y borrar: solo el WS del editor (nunca `rpc`/MCP). Borrar se rechaza con un agente,
// una generación o una importación de web escribiendo en ese documento (estado que ya existe, preguntado en el candado).
const busyOf = (id: string) =>
    documentBusyReason({
      id,
      active: store.active,
      threads: agents.list(),
      isBusy: (threadId) => agents.isBusy(threadId),
      assetDocs: assetJobs.views().map((v) => v.docId),
      webBusy: webImporter.busy(),
    });
const desktopDocuments = createDesktopDocumentChannel();
const documents = createDocumentRpc({ store, exclusive: docLocks, inUse: busyOf, nativeFiles: ide ? undefined : desktopDocuments });
const versions = createVersionsRpc({ store, exclusive: docLocks, inUse: busyOf });
const branchStore = new BranchStore({ dir: defaultBranchesDir(store.dir) });
await branchStore.init();
const branches = createBranchesRpc({ store, branches: branchStore, exclusive: docLocks, inUse: busyOf });
const plugins = await createPluginsRpc({ store, exclusive: docLocks, batch: baseRpc.batch!, directory: join(privateDirOf(process.env), "plugins") });
const homeSystems = createHomeSystemMessages({ store, libraries, exclusive: docLocks, randomId, inUse: busyOf });
const onEditorMessage = createEditorMessageHandler({ hub, rpc: baseRpc, teams: teamsRpc, store, agents, launcher, skills: skillStore, checkpoints, web: webRpc, assets, assetSettings, documents, versions, apiProfiles, share: shareRpc, plugins, branches, registries, capture: captureMessages, mcpRegistration, homeSystems, handoff: createHandoffMessages({
  store, receipts: handoffReceipts, contexts: handoffContextsOf(baseRpc),
  changed: docId => hub.broadcast({ type: "handoff:changed", docId }),
  exclusive: docLocks, viewDocOf: ws => hub.visibleDocOf(ws),
}) });

store.on("activity", (entry) => { if (entry.docId === store.active) hub.broadcast({ type: "activity", entry: hub.activityActors.attach(entry) }); });
store.on("history", (docId: string) => hub.broadcast({ type: "history:changed", docId }));
// Página activa cambiada (editor, deshacer que la quita…). `id` es el documento.
store.on("page", (docId: string, page: string) => hub.broadcastPage(docId, page));
agents.on("thread", (thread) => hub.threadUpdates.publish(thread));
apiProfiles.onChange(() => hub.broadcast({ type: "agent:providers", providers: agents.providers() }));
agents.on("removed", (id: string) => {
  drafts.end(id);
  hub.broadcast({ type: "agent:removed", id });
  assetJobs.threadSettled(id);
});
// Spec 034 · D7: el encargo terminó sin entregar el icono → «El agente terminó sin entregar el icono».
agents.on("settled", (id: string) => assetJobs.threadSettled(id));
// Spec 032 · D7/S9: una librería que cambia avisa sin contenido, como mucho una vez cada 1,5 s por librería.
const libraryChanges = createLibraryChangeNotifier({ broadcast: (msg) => hub.broadcast(msg) });
store.on("change", (id: string, doc: { library?: { id?: unknown } } | undefined) => libraryChanges.change(id, doc));
// Borrar una librería publicada también avisa: sus consumidores vuelven a pedir el estado (quedará «no encontrada»).
store.on("removed", (id: string, doc: { library?: { id?: unknown } } | undefined) => libraryChanges.change(id, doc));

const server = createServer(
  createHttpHandler({
    mcpRegistration,
    sendObservation: agents.sendObservation,
    access,
    rpc,
    store,
    attachments,
    fonts,
    models,
    shares,
    dist: DIST,
    frameAncestors: ide ? () => ide.frameAncestors() : undefined,
    observeRpc(method, params, ref) {
      const session = hub.activitySession;
      const agent = typeof params.agent === "string" ? params.agent : "";
      const docId = typeof params.docId === "string" && params.docId ? params.docId
        : (agent && agents.editorContextOf(agent)?.docId) || store.active;
      const current = () => session === hub.activitySession && store.active === docId;
      const trace = method === "batch" && params.chat === true && ref ? agents.traceBatch(agent, ref) : undefined;
      const external = params.chat === true ? undefined : params.presenceSessionId;
      return {
        batch: next => { if (current()) hub.traceProposal(next, trace, external); },
        read: (name, input, target) => current() && target.docId === docId
          ? reportPresence.beginRead(name, input, target) : undefined,
        finished: result => {
          if (current()) void reportPresence(method, { ...params, docId }, result, current).catch(() => {});
        },
      };
    },
  }),
);

// Spec 066 · F4-T4 (cambio no aditivo declarado): `/ws` pasa de `{server, path}` a `noServer` con un solo enrutado de
// `upgrade` (`routeUpgrades`) que añade `/desktop-capture`. El propio `ws` sigue rechazando las rutas desconocidas con
// el mismo 400 y aplicando `maxPayload`; Host y Origin se comprueban igual en `connection` (prueba en desktopBridge.test.ts).
const wss = new WebSocketServer({ noServer: true, path: "/ws", maxPayload: MAX_WS_MESSAGE_BYTES });
routeUpgrades(server, { editor: wss, desktop: desktopBridge });
const nativeRenderer = nativeRendererId(process.env.JAV_NATIVE_RENDERER_ID);
wss.on("error", (err) => console.error("[jav] WebSocket:", err.message));
wss.on("connection", (ws, req) => {
  ws.on("error", (err) => console.error("[jav] editor desconectado:", err.message));
  // El WS lanza agentes con tus cuentas: solo el editor, nunca otra página ni otra app local.
  if (!access.isAllowedHost(req.headers.host) || !access.isAllowedOrigin(req.headers.origin)) return ws.close(1008, "origen no permitido");
  const renderer = nativeRendererId(new URL(req.url ?? "/ws", `http://127.0.0.1:${JAV_PORT}`).searchParams.get(NATIVE_RENDERER_QUERY));
  hub.add(ws, nativeRenderer !== null && renderer === nativeRenderer);
  if (!ide && hub.isNativeEditor(ws) && desktopDocuments.available()) {
    ws.send(JSON.stringify({ type: "doc:native-files", available: true }));
  }
  ws.send(JSON.stringify({ type: "activity:history", entries: store.activity.filter(e => e.docId === store.active).map(e => hub.activityActors.attach(e)) }));
  hub.threadUpdates.initial(ws, { providers: agents.providers(), capabilities: CAPABILITIES, threads: agents.list() });
  for (const state of teams.list()) {
    ws.send(JSON.stringify({ type: "team:state", state, presence: teams.presence(state) }));
  }
  ws.send(JSON.stringify(assetJobsMessage(assetJobs.views())));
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
  ws.on("close", () => { hub.remove(ws); plugins.disconnect(ws); registries.disconnect(ws); });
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
  const address = server.address();
  if (!ide && address && typeof address !== "string") void mcpRegistration.start(address.port).catch(() => console.warn("[jav] Conexión MCP no disponible"));
  console.log(`[jav] Jav Design en http://localhost:${JAV_PORT} · documentos en ${store.dir}`);
});

// ── Apagado: guarda documentos e historial del chat antes de salir ───
let stopping = false;
async function shutdown(reason: string) {
    if (stopping) return;
    stopping = true;
    // Sesión IDE: traza de apagado (la extensión la conserva en su registro; sin rutas ni contenido).
    if (ide) console.log(`[jav] apagado (${reason})`);
    ide?.dispose();
    server.close();
    await mcpRegistration.dispose().catch(() => console.warn("[jav] No se pudo cerrar la conexión MCP."));
    await homeIndex.close();
    hub.terminateAll();
    // Antes de parar a los agentes: suelta los relojes de 20 min y las esperas de agentsStatus.
    const stoppingTeams = teams.dispose().catch(err => console.error("[jav] no se pudo persistir la parada del equipo:", err));
    launcher.dispose();
    // Aborta las generaciones en curso: nada entra al documento.
    assetJobs.cancelAll();
    // Coincide con el plazo de parada de los equipos. No sumar ambas esperas
    // al presupuesto de cierre del escritorio ni perder la última salida del CLI.
    const stoppingAgents = agents.shutdown().catch(() => false);
    libraryChanges.dispose();
    // Mata el Chrome de una importación en curso y borra su perfil temporal.
    await webImporter.dispose().catch(() => {});
    // Cierra el navegador de captura (y su grupo de procesos) y guarda o borra `capture-last.json`.
    await captureSession?.dispose().catch(() => {});
    await desktopCapture?.dispose().catch(() => {});
    await desktopHistory?.flush().catch(() => console.warn("[jav] No se pudo guardar el historial del navegador."));
    desktopBridge?.dispose();
    registries.dispose();
    await plugins.dispose().catch(() => {});
    await codeRuntime.dispose().catch(() => {});
    await stoppingTeams;
    const agentsStopped = await stoppingAgents;
    if (!agentsStopped) console.error("[jav] no se confirmó la parada de todos los agentes antes de guardar");
    checkpoints.dispose();
    disposeRpc(baseRpc);
    const [documents, chat] = await Promise.allSettled([store.flush(), agents.save()]);
    if (documents.status === "rejected") console.error("[jav] no se pudo guardar antes de salir: documentos", documents.reason);
    if (chat.status === "rejected") console.error("[jav] no se pudo guardar antes de salir: chat", chat.reason);
    if (!agentsStopped || documents.status === "rejected" || chat.status === "rejected") {
      process.exit(1);
    }
    if (ide) console.log("[jav] apagado: guardado");
    process.exit(0);
}
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => void shutdown(signal));
let shellPathReceived = false;
if (process.send) {
  const checkQuit = createQuitFlush(async () => stopping ? "busy" : store.flushForQuit(), reply => {
    if (process.connected) process.send?.(reply, () => {});
  });
  process.on("message", (message: unknown) => {
    void checkQuit(message);
    mcpRegistration.receive(message);
    desktopDocuments.receive(message);
    if (message && typeof message === "object" && "type" in message && message.type === "jav:shutdown") void shutdown("jav:shutdown");
    // Escritorio (fase 5): el PATH de la shell de login llega después de arrancar; solo lo usan los agentes.
    // Una sola vez: después ya pudo lanzarse un agente con este PATH y no se cambia por debajo.
    const path = shellPathReceived ? null : shellPathMessage(message);
    if (path !== null) {
      shellPathReceived = true;
      process.env.PATH = path;
    }
    // Spec 066 · F4-T4: token del puente de captura (uno por intento). Solo vive en el puente; nunca en `process.env`.
    const token = captureTokenMessage(message);
    if (token !== null) desktopBridge?.setToken(token);
  });
  process.on("disconnect", () => {
    desktopDocuments.disconnect();
    void shutdown("disconnect");
  });
}
