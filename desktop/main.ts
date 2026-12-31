/**
 * Jav Design para escritorio (Electron).
 *
 * Arranca el servidor de Jav (o reutiliza uno que ya esté corriendo, p. ej. `npm start`) y abre el
 * editor en su propia ventana. El servidor sigue escuchando en 127.0.0.1:4573, así que el MCP de
 * Claude Code / Codex y el chat de agentes funcionan igual que en el navegador.
 *
 * El canal (producción o Nightly, `desktop/channel.ts`) lo fija el build en `JAV_CHANNEL`: nombre, puerto, carpetas,
 * perfil privado y MCP de cada uno son distintos para que las dos apps convivan sin tocarse.
 */
import { spawn, execFile, type ChildProcess, type StdioOptions } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readSync, writeFileSync, renameSync, watch as watchFile } from "node:fs";
import { copyFile, lstat, mkdir, readFile, readdir } from "node:fs/promises";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import { lookup as dnsLookup } from "node:dns/promises";
import { app, BrowserWindow, dialog, Menu, protocol, session, shell, type WebContents, WebContentsView } from "electron";
import { killProcessTree } from "../src/server/agents/process.ts";
import { exportTarget, writeGenerated } from "../src/server/storage/exports.ts";
import { privateDirOf } from "../src/server/assets/settings.ts";
import { captureProfileDir } from "../src/server/web/captureProfile.ts";
import { createCaptureSettingsFile } from "../src/server/web/captureSettings.ts";
import { selfAddresses } from "../src/server/web/netPolicy.ts";
import { channelsDirOf, createPeerPorts, removeChannelPort, writeChannelPort } from "../src/server/web/channelPorts.ts";
import { livePorts } from "../src/server/web/livePorts.ts";
import { allowAudienceWindow, audienceWindowOptions, createAudienceRegistry } from "./audience.ts";
import { bridgeUrl, type CaptureBridge, captureSchemes, captureTokenIpc, childServerEnv, createCaptureBridge, wsConnect } from "./captureBridge.ts";
import { clearCaptureData, createCaptureView } from "./captureView.ts";
import { checkFolder } from "./localFolder.ts";
import { localDocumentId, readJavFile } from "./files.ts";
import { NATIVE_EDIT_SCOPE } from "./editScope.ts";
import { NATIVE_RENDERER_QUERY } from "../src/core/editorProtocol.ts";
import { MCP_CLIENT_NAMES } from "../src/core/agents/mcpConnections.ts";
import { attachMcpBridge, packagedMcpBundle } from "./mcpBridge.ts";
import { aboutVersion, nightlyTitle, protectedFolders, CHANNEL_PORTS, channelIdentity, channelPaths, isDesktopChannel } from "./channel.ts";
import { attachDocumentFileBridge } from "./documentFileBridge.ts";
import { createQuitGuard, watchShutdown } from "./quitGuard.ts";
import { logTail, SERVER_START_TIMEOUT_MS, serverStartFailure, type DesktopStartup, type PortState } from "./startup.ts";
import { menuTemplate } from "./menu.ts";
import { classifyUrl, isAllowedDownload, safeDownloadName, snapshotUrl } from "./navigation.ts";
import { allowPermissionCheck, allowPermissionRequest } from "./permissions.ts";
import {
  documentsDir,
  filesFromSecondInstance,
  javPathsFromArgv,
  mergeSearchPath,
  posixShell,
  secondInstanceData,
  wantsShellPath,
} from "./platform.ts";

/** Carpeta de documentos de la versión de desarrollo que se copia la primera vez (la define el build). */
declare const JAV_SEED_DIR: string;
declare const JAV_BUILD_ID: string;
/** Canal fijado al compilar (`build-desktop.ts --channel`); nunca se lee del entorno. */
declare const JAV_CHANNEL: string;
/** Commit y fecha del build, para «Acerca de» de Nightly. */
declare const JAV_BUILD_COMMIT: string;
declare const JAV_BUILT_AT: string;

const identity = channelIdentity(isDesktopChannel(JAV_CHANNEL) ? JAV_CHANNEL : "production");

// JAV_PORT / JAV_DOCS_DIR permiten probar la app sin tocar el servidor ni los documentos reales.
const DEFAULT_PORT = Number(process.env.JAV_PORT ?? identity.defaultPort);
const dev = !app.isPackaged;
const smokeHidden = dev && process.env.JAV_ALLOW_DEBUG === "1" && process.env.JAV_SMOKE_HIDDEN === "1";
const repo = app.getAppPath();
const platform = process.platform;
// Perfil aislado para pruebas (ventana, registro del servidor y perfil de Chromium); antes de `ready`.
// Sin él, `userData` lleva el nombre del canal: también separa el candado de instancia única y el perfil de Chromium.
const paths = channelPaths(identity, { platform, home: homedir(), documents: app.getPath("documents"), appData: app.getPath("appData"), env: process.env });
app.setPath("userData", process.env.JAV_USER_DATA_DIR && isAbsolute(process.env.JAV_USER_DATA_DIR) ? process.env.JAV_USER_DATA_DIR : paths.userData);
// Perfil privado del canal (claves, perfil de captura, índice de Inicio, registro MCP). Lo heredan el servidor y el
// puente MCP; producción conserva el predeterminado (`~/.jav-design/private`).
if (paths.privateDir) process.env.JAV_PRIVATE_DIR = paths.privateDir;
const docsDir = documentsDir({ env: process.env.JAV_DOCS_DIR, dev, repo, documents: app.getPath("documents"), platform, folder: identity.documentsFolder });
const stateFile = () => join(app.getPath("userData"), "window.json");

let port = DEFAULT_PORT;
/** Id del servidor que lanza esta app: /api/health lo devuelve y así se sabe que responde el nuestro. */
const instanceId = randomUUID();
const rendererId = randomUUID();
/** Reutilizar un servidor ya abierto (npm start) solo en desarrollo: en la app un proceso local podría suplantarlo. */
const allowReuse = dev && process.env.JAV_REUSE !== "0";
let server: ChildProcess | null = null;
let win: BrowserWindow | null = null;
let quitting = false;
let serverReady = false;
let creatingWindow = false;
const pendingFiles: string[] = [];
/** Ventanas de snapshots abiertas, por token (una por snapshot). */
const snapshotWindows = new Map<string, BrowserWindow>();
/** Ventana del público de «Presentar» (spec 036 · D2): una a la vez, reconocida por su `webContents.id`. */
const audience = createAudienceRegistry();
let rendererLoaded = false;
const startupFile = process.env.JAV_STARTUP_REPORT && isAbsolute(process.env.JAV_STARTUP_REPORT)
  ? process.env.JAV_STARTUP_REPORT : join(app.getPath("userData"), "desktop-startup.json");
function reportStartup(phase: DesktopStartup["phase"], error?: string) {
  // Con un fallo se guarda también la cola de lo que escribió el servidor en este arranque: el motivo real suele estar ahí.
  const tail = phase === "failed" ? logTail(serverOutput()) : "";
  const report: DesktopStartup = { buildId: JAV_BUILD_ID, instance: instanceId, desktopPid: process.pid, rendererId,
    serverPid: server?.pid ?? null, port, executable: process.execPath, rendererLoaded, phase, ...(error ? { error } : {}),
    ...(tail ? { serverLog: tail } : {}) };
  try {
    const temporary = `${startupFile}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporary, startupFile);
  } catch (err) { console.error("No se pudo guardar el diagnóstico de arranque:", err); }
}

app.setName(identity.productName);
// Spec 066 · D13 (F4-T5): la carpeta local de la vista de captura (`jav-local://<token>/`) es un esquema estándar y
// seguro, sin CORS, sin relajar la CSP, sin `fetch` privilegiado ni service workers. Tiene que ser antes de `ready`.
protocol.registerSchemesAsPrivileged(captureSchemes());
// Windows agrupa la barra de tareas y atribuye las notificaciones por este id: el mismo que `appId` del instalador.
if (platform === "win32") app.setAppUserModelId(identity.appId);

// ── Entorno ──────────────────────────────────────────────────────────

/**
 * Las apps abiertas desde el Finder o un lanzador de Linux no heredan el PATH de la terminal: sin él no se
 * encuentran claude ni codex. Windows lo hereda del registro (no se toca).
 */
async function loadShellPath() {
  // Development is launched from a terminal, whose PATH is already available.
  if (!wantsShellPath(platform, !dev)) return;
  const shellBin = posixShell(process.env.SHELL, platform);
  const path = await new Promise<string>((resolve) => {
    execFile(shellBin, ["-ilc", 'printf "__JAV__%s__JAV__" "$PATH"'], { timeout: 4000, windowsHide: true }, (err, stdout) => {
      const match = /__JAV__(.*)__JAV__/.exec(stdout ?? "");
      resolve(err || !match ? "" : match[1]!);
    });
  });
  process.env.PATH = mergeSearchPath(platform, path, process.env.PATH ?? "", homedir());
}

/** Primera vez en la app empaquetada: trae los documentos de la versión de desarrollo, si existen. */
async function seedDocuments() {
  await mkdir(docsDir, { recursive: true });
  if (dev || process.env.JAV_DOCS_DIR || (await readdir(docsDir)).some((f) => f.endsWith(".jav"))) return;
  if (!JAV_SEED_DIR) return;
  for (const f of await readdir(JAV_SEED_DIR).catch(() => [])) {
    const from = join(JAV_SEED_DIR, f);
    // Solo archivos normales (sin seguir enlaces) y sin pisar nada.
    if (!f.endsWith(".jav") || !(await lstat(from)).isFile()) continue;
    try {
      await copyFile(from, join(docsDir, f), constants.COPYFILE_EXCL);
    } catch {
      // Ya existe: se respeta el del usuario.
    }
  }
}

// ── Servidor ─────────────────────────────────────────────────────────

/** Salida del servidor de este arranque (desarrollo: copia acotada de stdout/stderr; empaquetada: lo añadido a `server.log`). */
let serverOutput: () => string = () => "";
const SERVER_OUTPUT_MAX = 16_000;

async function health(p: number): Promise<PortState> {
  try {
    const res = await fetch(`http://127.0.0.1:${p}/api/health`, { signal: AbortSignal.timeout(800) });
    const body = (await res.json().catch(() => null)) as { app?: string; instance?: string } | null;
    if (body?.app !== "Jav Design") return "other";
    // Un servidor de otro canal nunca se reutiliza: para esta app es un proceso ajeno.
    if ((body as { channel?: string }).channel !== identity.channel) return "other";
    return body.instance === instanceId ? "ours" : "jav";
  } catch {
    return (await portFree(p)) ? "none" : "other";
  }
}

function portFree(p: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false));
    probe.once("listening", () => probe.close(() => resolve(true)));
    probe.listen(p, "127.0.0.1");
  });
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port: p } = probe.address() as { port: number };
      probe.close(() => resolve(p));
    });
  });
}

async function startServer() {
  const state = await health(DEFAULT_PORT);
  if (state === "jav" && allowReuse) return; // Desarrollo: se usa el de npm start.
  // 4573 si está libre (el MCP de Claude Code/Codex lo espera ahí); si no, cualquier puerto libre.
  if (state !== "none") port = await freePort();

  const resources = process.resourcesPath;
  // Spec 066 · F4-T5: el token del puente de captura va por IPC (`captureBridge`), nunca por el entorno del hijo.
  const env = childServerEnv(process.env, {
    JAV_PORT: String(port),
    JAV_INSTANCE_ID: instanceId,
    JAV_DESKTOP_CHANNEL: identity.channel,
    JAV_MCP_SERVER_NAME: identity.mcpServerName,
    JAV_BUILD_ID,
    JAV_DESKTOP_PID: String(process.pid),
    JAV_NATIVE_RENDERER_ID: rendererId,
    // El bloqueo de instancia única protege este perfil de escrituras desde otra app o desde DEV.
    JAV_CAPTURE_HISTORY_DIR: join(app.getPath("userData"), "browser-history"),
    JAV_DOCS_DIR: docsDir,
    JAV_DIST_DIR: dev ? join(repo, "dist") : join(resources, "editor"),
    ...(dev ? {} : { JAV_MCP_BUNDLE: packagedMcpBundle(resources), ELECTRON_RUN_AS_NODE: "1" }),
    // Fase 5 · caché de compilación de V8 para `server.mjs` (≈ 50 ms menos al arrancar). Node la lee al iniciar; el
    // servidor la quita de su entorno para que no la hereden agentes, Chrome ni plugins.
  });
  const log = dev ? undefined : serverLog();
  if (log !== undefined) {
    // Solo lo escrito desde aquí: `server.log` acumula arranques anteriores. Se relee por ruta (el descriptor se cierra tras `spawn`).
    const from = fstatSync(log).size, path = serverLogPath();
    serverOutput = () => readFrom(path, from, 64 * 1024);
  }
  // Windows no tiene SIGTERM (matar = TerminateProcess, sin guardar): se pide el cierre por un canal IPC. macOS y
  // Linux empaquetados también lo abren para pasar el PATH de la shell cuando llega (`sendShellPath`).
  // Spec 066 · F4-T5: ahora siempre (también en desarrollo y en macOS/Linux sin empaquetar), además, para entregar el
  // token del puente de la vista de captura (D13). Sin canal no hay puente: el servidor solo lo crea con `process.send`.
  // Desarrollo: la salida sigue llegando a la terminal y además se guarda una copia acotada para el diagnóstico.
  const stdio: StdioOptions = dev ? ["inherit", "pipe", "pipe", "ipc"] : ["ignore", log!, log!, "ipc"];
  const group = { detached: platform !== "win32", windowsHide: true };
  try {
    server = dev
      ? spawn("node", ["--import", "tsx", join(repo, "src/server/main.ts")], { cwd: repo, env, stdio, ...group })
      : spawn(process.execPath, [join(resources, "server", "server.mjs")], { env, stdio, ...group });
  } finally {
    // spawn duplicates the descriptor; the parent must release its copy.
    if (log !== undefined) closeSync(log);
  }
  const child = server;
  if (dev) {
    let buffered = "";
    const keep = (chunk: Buffer, out: NodeJS.WriteStream) => {
      out.write(chunk);
      buffered = (buffered + chunk.toString("utf8")).slice(-SERVER_OUTPUT_MAX);
    };
    child.stdout?.on("data", (c: Buffer) => keep(c, process.stdout));
    child.stderr?.on("data", (c: Buffer) => keep(c, process.stderr));
    serverOutput = () => buffered;
  }
  attachDocumentFileBridge(child, docsDir, shell, () => server === child && !quitting);
  let failure: Error | undefined;
  let exit: { code: number | null; signal: string | null } | null = null;
  const logHint = dev ? "la terminal de npm run desktop:dev" : serverLogPath();
  child.on("error", (err) => { failure = err; });
  child.on("exit", (code, signal) => {
    exit = { code, signal };
    failure = new Error(serverReady
      ? `el servidor terminó ${signal ? `por la señal ${signal}` : `con código ${code}`}`
      : serverStartFailure({ productName: identity.productName, port, timeoutMs: SERVER_START_TIMEOUT_MS, exit, portState: "none", logHint }));
    if (server === child) server = null;
    if (!quitting) reportStartup("failed", failure.message);
    if (!quitting && serverReady) dialog.showErrorBox(identity.productName, `El servidor de ${identity.productName} se detuvo (código ${code}). Cierra y vuelve a abrir la app.`);
  });

  const deadline = Date.now() + SERVER_START_TIMEOUT_MS;
  let portState: PortState = "none";
  while (Date.now() < deadline) {
    if (failure) throw failure;
    portState = await health(port);
    if (portState === "ours") return;
    await new Promise((r) => setTimeout(r, 50));
  }
  if (failure) throw failure;
  throw new Error(serverStartFailure({ productName: identity.productName, port, timeoutMs: SERVER_START_TIMEOUT_MS, exit, portState, logHint }));
}

/**
 * El servidor arranca sin esperar a la shell de login (solo la necesitan los agentes para encontrar claude/codex): en
 * cuanto llega el PATH se le pasa por IPC. La ventana se abre después, así que ningún agente se lanza antes.
 */
function sendShellPath() {
  if (!wantsShellPath(platform, !dev) || !server?.connected) return;
  server.send({ type: "jav:path", path: process.env.PATH ?? "" });
}

// ── Vista de captura integrada (spec 066 · D13, C9; F4-T5) ───────────

/** Puente con el servidor que lanzó esta app; `null` si se reutiliza uno ajeno (sin token ni puente). */
let captureBridge: CaptureBridge | null = null;

/**
 * Puertos donde escucha Jav y que la vista nunca puede abrir: el real, el predeterminado (otra instancia) y Vite solo
 * con JAV_DEV=1. Sin el 5173 fijo: suele ser el Vite de la propia app de la persona.
 */
/** Puerto vivo y verificado de la otra app (producción/Nightly), aunque no sea el preferido (`channelPorts.ts`). */
const channelsDir = channelsDirOf(process.env);
const peerPorts = createPeerPorts({ dir: channelsDir, self: identity.channel });
const captureJavPorts = (): ReadonlySet<number> =>
  new Set([port, DEFAULT_PORT, ...CHANNEL_PORTS, ...peerPorts.ports(), ...(process.env.JAV_DEV === "1" ? [Number(process.env.JAV_DEV_PORT ?? 5173)] : [])].filter((n) => Number.isInteger(n) && n > 0));

/** «Abrir carpeta…»: diálogo nativo y `checkFolder` (ni la carpeta personal, ni la privada de Jav, ni perfiles). */
async function chooseCaptureFolder(): Promise<string | null> {
  const parent = win && !win.isDestroyed() ? win : null;
  const options: Electron.OpenDialogOptions = { title: "Abrir carpeta en el navegador de captura", properties: ["openDirectory"] };
  const res = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
  const picked = res.canceled ? undefined : res.filePaths[0];
  if (!picked) return null;
  const privateDir = privateDirOf(process.env);
  const checked = await checkFolder(picked, {
    home: homedir(),
    // `userData` guarda la partición persistente de la vista (cookies de la persona), el registro y la ventana.
    // Las carpetas sensibles de los dos canales (producción y Nightly), no solo las de esta app.
    forbidden: [captureProfileDir(privateDir), ...protectedFolders({
      platform, home: homedir(), documents: app.getPath("documents"), appData: app.getPath("appData"),
      current: { userData: app.getPath("userData"), documents: docsDir, privateDir, exports: paths.exports, agentWorkdir: paths.agentWorkdir },
    })],
  });
  if (!checked.ok) {
    void dialog.showMessageBox({ type: "warning", message: "No se puede abrir esa carpeta", detail: checked.problem });
    return null;
  }
  return checked.real;
}

/**
 * Solo si esta app lanzó el servidor y tiene su canal IPC: un token nuevo por intento (IPC, nunca el entorno) y
 * conexión al instante. La vista solo la crea una orden del puente y vive en la ventana del editor.
 */
function startCaptureBridge() {
  if (captureBridge || !server?.connected) return;
  const child = server;
  captureBridge = createCaptureBridge({
    url: () => (server === child && child.connected ? bridgeUrl(port) : null),
    sendToken: (token) => {
      if (server !== child || !child.connected) return false;
      return child.send(captureTokenIpc(token));
    },
    connect: wsConnect,
    createView: ({ remember, onState, onEscape, onPointer }) => {
      const window = win;
      if (!window || window.isDestroyed()) throw new Error("sin ventana");
      return createCaptureView<Electron.WebContentsView, Electron.Session>(
        {
          window,
          remember,
          onState,
          onEscape,
          onPointer,
          live: { javPorts: livePorts(() => captureJavPorts()), ownIps: () => new Set(selfAddresses()) },
          editorOrigin: origin(),
          lookup: async (host) => (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address),
          log: (code) => console.warn(`[jav] captura: ${code}`),
          zoomFactor: () => (window.isDestroyed() ? 1 : window.webContents.getZoomFactor()),
        },
        { WebContentsView, session },
      );
    },
    remember: async () => (await createCaptureSettingsFile(privateDirOf(process.env), () => {}).load()).remember,
    chooseFolder: chooseCaptureFolder,
    clearData: () => clearCaptureData({ session }),
    log: (code) => console.warn(`[jav] captura: ${code}`),
  });
  captureBridge.start();
}

/** Registro del servidor en la app empaquetada: `server.log` en `userData` (macOS ~/Library/Application Support/<nombre del canal>, Windows %APPDATA%\\<nombre>, Linux ~/.config/<nombre>). */
function serverLog(): number {
  return openSync(serverLogPath(), "a");
}

function serverLogPath(): string {
  return join(app.getPath("userData"), "server.log");
}

/** Lo escrito en `path` desde el byte `from`, como mucho los últimos `max` bytes. Sin archivo, vacío. */
function readFrom(path: string, from: number, max: number): string {
  let fd: number | undefined;
  try {
    fd = openSync(path, "r");
    const size = fstatSync(fd).size;
    const start = Math.max(from, size - max);
    if (size <= start) return "";
    const buf = Buffer.alloc(size - start);
    const n = readSync(fd, buf, 0, buf.length, start);
    return buf.subarray(0, n).toString("utf8");
  } catch {
    return "";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

async function rpc<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch(`http://127.0.0.1:${port}/api/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-jav-client": "desktop" },
    body: JSON.stringify({ method, params }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.json()) as { ok: boolean; result?: T; error?: string };
  if (!body.ok) throw new Error(body.error);
  return body.result as T;
}

// ── Ventana ──────────────────────────────────────────────────────────

// 127.0.0.1 y no localhost: el servidor solo escucha en IPv4 y localhost podría resolver a ::1.
const origin = () => `http://127.0.0.1:${port}`;

const sameOrigin = (url: string) => classifyUrl(url, origin()).kind === "editor";

/**
 * Navegación de una ventana. Editor: solo su origen; un snapshot va a su propia ventana y su descarga se descarga.
 * Ventana de snapshot (`token`): solo ella misma y su descarga. https al navegador del sistema; lo demás, nada.
 */
function guardNavigation(contents: WebContents, token?: string) {
  const decide = (event: Electron.Event, url: string) => {
    const nav = classifyUrl(url, origin());
    if (!token && nav.kind === "editor") return;
    event.preventDefault();
    if (nav.kind === "snapshot" && nav.token !== token) openSnapshot(nav.token!);
    else if (nav.kind === "snapshot-download" && (!token || nav.token === token)) contents.downloadURL(url);
    else if (nav.kind === "external") void shell.openExternal(url).catch(console.error);
  };
  contents.on("will-navigate", decide);
  contents.on("will-redirect", (event, url) => {
    if (token || classifyUrl(url, origin()).kind !== "editor") event.preventDefault();
  });
  contents.on("will-frame-navigate", (event) => {
    if (!event.isMainFrame && (token || !sameOrigin(event.url))) event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url, frameName, postBody }) => {
    // Solo la ventana principal del editor puede abrir la del público (`token` = snapshot, nunca).
    const fromEditorWindow = !token && win !== null && !win.isDestroyed() && win.webContents.id === contents.id;
    if (allowAudienceWindow({ url, frameName, fromEditorWindow, openerUrl: contents.getURL(), audienceOpen: audience.open, hasPostBody: !!postBody }, origin())) {
      return { action: "allow", outlivesOpener: false, overrideBrowserWindowOptions: audienceWindowOptions() };
    }
    const nav = classifyUrl(url, origin());
    if (nav.kind === "snapshot") openSnapshot(nav.token!);
    else if (nav.kind === "snapshot-download" && (!token || nav.token === token)) contents.downloadURL(url);
    else if (nav.kind === "external") void shell.openExternal(url).catch(console.error);
    return { action: "deny" };
  });
}

/**
 * Ventana del público recién creada: se registra mientras viva, no navega a nada (ni redirecciones ni marcos), no
 * abre ventanas y conserva el título fijado aunque la página cambie `document.title`.
 */
function lockAudienceWindow(window: BrowserWindow) {
  const contents = window.webContents;
  const id = contents.id;
  audience.register(id);
  window.on("closed", () => audience.unregister(id));
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.on("will-redirect", (event) => event.preventDefault());
  contents.on("will-frame-navigate", (event) => event.preventDefault());
  contents.on("page-title-updated", (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
}

/** Snapshot en una ventana propia: sin JavaScript, Node ni preload, en sandbox y sin abrir ni navegar a nada más. */
function openSnapshot(token: string) {
  const open = snapshotWindows.get(token);
  if (open && !open.isDestroyed()) {
    open.focus();
    return;
  }
  const window = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 480,
    minHeight: 360,
    title: `Snapshot · ${identity.productName}`,
    backgroundColor: "#ffffff",
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false, javascript: false, spellcheck: false, navigateOnDragDrop: false },
  });
  snapshotWindows.set(token, window);
  window.on("closed", () => { if (snapshotWindows.get(token) === window) snapshotWindows.delete(token); });
  guardNavigation(window.webContents, token);
  void window.loadURL(snapshotUrl(origin(), token)).catch(console.error);
}

/**
 * Descargas: las del editor (`blob:` de su origen y `data:`) y la de un snapshot propio. El diálogo de guardar del
 * sistema elige el destino (Descargas por defecto); `JAV_SMOKE_DOWNLOAD_DIR` solo en pruebas con `JAV_ALLOW_DEBUG=1`.
 */
function guardDownloads() {
  session.defaultSession.on("will-download", (_event, item) => {
    const url = item.getURL();
    if (!isAllowedDownload(url, origin())) return item.cancel();
    const name = safeDownloadName(item.getFilename());
    const smokeDir = process.env.JAV_ALLOW_DEBUG === "1" ? process.env.JAV_SMOKE_DOWNLOAD_DIR : undefined;
    if (smokeDir && isAbsolute(smokeDir)) item.setSavePath(join(smokeDir, name));
    else item.setSaveDialogOptions({ defaultPath: join(app.getPath("downloads"), name) });
  });
}

/**
 * `npm run desktop:dev`: sin empaquetar y con `JAV_DEV_RELOAD=1`, recarga la ventana cuando `vite build --watch`
 * reescribe `dist/index.html`. Nunca en la app empaquetada.
 */
function watchDevEditor(window: BrowserWindow): void {
  if (!dev || process.env.JAV_DEV_RELOAD !== "1") return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const watcher = watchFile(join(repo, "dist"), (_event, file) => {
      if (String(file ?? "") !== "index.html") return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!window.isDestroyed()) window.webContents.reloadIgnoringCache();
      }, 150);
    });
    window.once("closed", () => watcher.close());
  } catch {
    console.warn("[jav] desarrollo: no se pudo vigilar dist/");
  }
}

async function createWindow() {
  if (win || creatingWindow || quitting || !serverReady) return;
  creatingWindow = true;
  let bounds: Electron.Rectangle | undefined;
  try {
    const saved = JSON.parse(await readFile(stateFile(), "utf8")) as Electron.Rectangle;
    if ([saved.x, saved.y, saved.width, saved.height].every(Number.isFinite) && saved.width >= 960 && saved.height >= 600) bounds = saved;
  } catch {
    // Primera vez: tamaño por defecto.
  }
  if (quitting) { creatingWindow = false; return; }
  const window = win = new BrowserWindow({
    width: bounds?.width ?? 1440,
    height: bounds?.height ?? 900,
    x: bounds?.x,
    y: bounds?.y,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: "#121214",
    title: identity.productName,
    // En macOS el chrome del editor comparte la fila con los controles nativos de ventana.
    ...(platform === "darwin" ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 14, y: 17 } } : {}),
    show: false,
    webPreferences: {
      // El editor es una página web normal: sin Node, aislada y en sandbox.
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
      // Fase 5: caché de código de V8 para el bundle del editor desde la primera carga (sin esperar a que «se caliente»).
      v8CacheOptions: "bypassHeatCheck",
    },
  });
  creatingWindow = false;
  // Pruebas locales sin ventana (`scripts/check-desktop-downloads.ts`): solo con depuración explícita, nunca empaquetada.
  if (smokeHidden) app.dock?.hide();
  else window.once("ready-to-show", () => window.show());
  // did-start-loading también se dispara al cargar las miniaturas de Inicio en sus iframes.
  // Solo reemplazar el documento principal invalida la carga de la ventana.
  window.webContents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
    if (!isMainFrame || isSameDocument) return;
    rendererLoaded = false;
    reportStartup("server-ready");
  });
  window.webContents.on("did-finish-load", () => {
    rendererLoaded = sameOrigin(window.webContents.getURL());
    reportStartup(rendererLoaded ? "renderer-loaded" : "server-ready");
  });
  window.webContents.on("render-process-gone", (_event, details) => {
    rendererLoaded = false;
    reportStartup("failed", `El renderer terminó: ${details.reason}`);
  });
  window.on("close", () => {
    try {
      writeFileSync(stateFile(), JSON.stringify(window.getBounds()));
    } catch {
      // Sin permisos de escritura: se pierde solo la posición.
    }
  });
  window.on("closed", () => {
    if (win === window) win = null;
    // La vista de captura vive en esta ventana: se cierra con ella (el puente sigue para la siguiente).
    captureBridge?.closeView();
    rendererLoaded = false;
    reportStartup("server-ready");
    // Sin menú de app en Windows/Linux no hay forma de volver al editor: los snapshots se cierran con él y la app sale.
    if (platform !== "darwin") for (const w of snapshotWindows.values()) if (!w.isDestroyed()) w.close();
  });

  // La app de desarrollo puede estar abierta al lado de la instalada, con proyectos homónimos.
  if (dev || identity.channel !== "production") {
    window.on("page-title-updated", (event, title) => {
      event.preventDefault();
      window.setTitle(nightlyTitle(title, dev ? identity.productName + " · Desarrollo" : identity.productName));
    });
  }
  // Solo se navega dentro del editor (mismo origen exacto); snapshots en su ventana; https en el navegador.
  guardNavigation(window.webContents);
  window.webContents.on("did-create-window", (child, details) => {
    // Solo `setWindowOpenHandler` deja pasar la del público; si se colara otra, se cierra.
    if (audience.open || details.url !== "about:blank") {
      child.destroy();
      return;
    }
    lockAudienceWindow(child);
  });
  const entry = new URL("/", origin());
  if (dev && server && !process.env.JAV_DOCS_DIR) entry.searchParams.set("workspace", "development");
  entry.searchParams.set(NATIVE_RENDERER_QUERY, rendererId);
  if (platform === "darwin") entry.searchParams.set("desktop", "mac");
  if (pendingFiles.length) entry.searchParams.set("view", "editor");
  await window.loadURL(entry.href);
  watchDevEditor(window);
}

// ── Acciones del menú ────────────────────────────────────────────────

async function openFiles(paths: string[], importCopy = false) {
  // Momento en que la persona pidió abrir: si vuelve a Inicio antes de que llegue la orden, su navegación gana.
  const requestedAt = Date.now();
  for (const path of paths) {
    try {
      // Reabrir por identidad conserva la página, el historial y las ediciones que aún están en cola.
      const localId = !importCopy && server ? await localDocumentId(path, docsDir) : null;
      if (localId) {
        const { active } = await rpc<{ active: string }>("openDocument", { id: localId });
        if (active !== localId) throw new Error("El documento activo cambió durante la apertura.");
        await revealEditorDocument(active, requestedAt);
        continue;
      }
      // Antes de leer: archivo normal (no enlace ni dispositivo), extensión .jav y tamaño razonable (desktop/files.ts).
      const content = await readJavFile(path);
      const { id, dropped } = await rpc<{ id: string; dropped: string[] }>("importDocument", {
        content,
        name: basename(path, extname(path)),
      });
      await revealEditorDocument(id, requestedAt);
      if (dropped.length) {
        void dialog.showMessageBox({
          type: "warning",
          message: "Documento abierto con cambios",
          detail: `Se descartaron ${dropped.length} valores no válidos: ${dropped.slice(0, 6).join(", ")}${dropped.length > 6 ? "…" : ""}`,
        });
      }
    } catch (err) {
      dialog.showErrorBox("No se pudo abrir el documento", `${basename(path)}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  win?.show();
}

async function openDialog() {
  const res = await dialog.showOpenDialog({ title: "Abrir documento Jav", filters: [{ name: "Documentos Jav", extensions: ["jav"] }], properties: ["openFile", "multiSelections"] });
  if (!res.canceled) await openFiles(res.filePaths);
}

/** Entre instalaciones se importa una copia validada. El origen nunca recibe escrituras. */
async function importCopies(defaultPath: string, title: string) {
  const res = await dialog.showOpenDialog({
    title, buttonLabel: "Importar copia", defaultPath,
    filters: [{ name: "Documentos Jav", extensions: ["jav"] }], properties: ["openFile", "multiSelections"],
  });
  if (!res.canceled) await openFiles(res.filePaths, true);
}

async function newDocument() {
  // El menú y ⌘N solo muestran el selector. La confirmación del formulario es la única escritura.
  if (!win || win.isDestroyed()) await createWindow();
  await win?.webContents.executeJavaScript('window.dispatchEvent(new CustomEvent("jav:new-document"))');
}

/** An explicit native file action enters its confirmed document, including from Home. */
async function revealEditorDocument(id: string, requestedAt: number) {
  if (!win || win.isDestroyed()) return;
  await win.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent("jav:open-editor", { detail: { docId: ${JSON.stringify(id)}, requestedAt: ${Number(requestedAt)} } }))`).catch(() => {});
}

/** ⌘W cierra la pestaña del documento; si el editor no tiene otra a la que ir (o no responde), la ventana. */
async function closeTab() {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && focused !== win) return focused.close();
  if (!win || win.isDestroyed()) return;
  const target = win;
  const handled = !target.webContents.isLoading()
    && await target.webContents.executeJavaScript('!window.dispatchEvent(new CustomEvent("jav:close-tab", { cancelable: true }))').catch(() => false);
  if (handled !== true && !target.isDestroyed()) target.close();
}

/** Deshacer/rehacer: en un campo de texto actúan sobre el texto; si no, sobre el documento. */
async function undoRedo(kind: "undo" | "redo") {
  const contents = win?.webContents;
  if (!contents) return;
  const scope = await contents.executeJavaScript(NATIVE_EDIT_SCOPE).catch(() => "blocked");
  if (scope === "text") return kind === "undo" ? contents.undo() : contents.redo();
  if (scope !== "document") return;
  await rpc(kind, { agent: "Tú" });
}

async function selectedFrame(): Promise<{ id: string; name: string } | null> {
  const state = await rpc<{ selection: string[]; topLevel: { id: string; name: string }[] }>("getState");
  const id = state.selection.find((s) => !s.includes("/"));
  if (!id) return null;
  return { id, name: state.topLevel.find((t) => t.id === id)?.name ?? id };
}

async function exportReactToFolder() {
  const frame = await selectedFrame();
  if (!frame) {
    void dialog.showMessageBox({ type: "info", message: "Selecciona un frame", detail: "Selecciona en el canvas el frame que quieres exportar a React." });
    return;
  }
  const res = await dialog.showOpenDialog({ title: `Exportar «${frame.name}» a React`, buttonLabel: "Exportar aquí", properties: ["openDirectory", "createDirectory"] });
  if (res.canceled || !res.filePaths[0]) return;
  try {
    const out = await rpc<{ name: string; tsx: string; css: string; themeFile: string }>("exportReact", { id: frame.id });
    const dir = exportTarget(res.filePaths[0], { sandbox: false });
    const files = [
      { path: join(dir, `${out.name}.tsx`), content: out.tsx, ext: ".tsx" },
      { path: join(dir, out.themeFile), content: out.css, ext: ".css" },
    ];
    for (const f of files) {
      // Los nombres vienen del servidor: nunca deben salir de la carpeta elegida.
      if (!/^[\w.-]+$/.test(basename(f.path)) || dirname(f.path) !== dir) throw new Error("nombre de archivo inválido");
      await writeAsking(f.path, f.content, f.ext);
    }
    shell.showItemInFolder(files[0]!.path);
  } catch (err) {
    dialog.showErrorBox("No se pudo exportar", err instanceof Error ? err.message : String(err));
  }
}

/** Escribe sin pisar archivos que no generó Jav; si existe uno así, pregunta antes de reemplazarlo. */
async function writeAsking(path: string, content: string, ext: string) {
  try {
    await writeGenerated(path, content, { allowedExt: [ext] });
  } catch (err) {
    if (!(err instanceof Error) || !/no lo generó Jav Design/.test(err.message)) throw err;
    const { response } = await dialog.showMessageBox({
      type: "warning",
      buttons: ["Reemplazar", "Cancelar"],
      defaultId: 1,
      cancelId: 1,
      message: `¿Reemplazar ${basename(path)}?`,
      detail: "Ese archivo ya existe y no lo generó Jav Design. Si lo reemplazas se perderá su contenido.",
    });
    if (response !== 0) throw new Error(`no se reemplazó ${basename(path)}`);
    await writeGenerated(path, content, { allowedExt: [ext], overwrite: true });
  }
}

async function exportHtmlFile() {
  const frame = await selectedFrame();
  const res = await dialog.showSaveDialog({
    title: frame ? `Exportar «${frame.name}» como HTML` : "Exportar documento como HTML",
    defaultPath: `${frame?.name ?? "Jav Design"}.html`,
    filters: [{ name: "HTML", extensions: ["html"] }],
  });
  if (res.canceled || !res.filePath) return;
  try {
    const { html } = await rpc<{ html: string }>("exportHtml", frame ? { id: frame.id } : {});
    const target = exportTarget(res.filePath, { sandbox: false });
    // El diálogo de guardado de macOS ya preguntó si reemplazar el archivo.
    await writeGenerated(target, html, { allowedExt: [".html", ".htm"], overwrite: true });
    shell.showItemInFolder(target);
  } catch (err) {
    dialog.showErrorBox("No se pudo exportar", err instanceof Error ? err.message : String(err));
  }
}

async function buildMenu() {
  const production = join(app.getPath("documents"), channelIdentity("production").documentsFolder);
  const developmentAvailable = !dev && identity.channel === "production" && !process.env.JAV_DOCS_DIR &&
    JAV_SEED_DIR && await lstat(JAV_SEED_DIR).then(info => info.isDirectory(), () => false);
  const run = (fn: () => Promise<unknown>) => () => void fn().catch((err: unknown) => dialog.showErrorBox(identity.productName, err instanceof Error ? err.message : String(err)));
  const template = menuTemplate(platform, dev, {
    newDocument: run(newDocument),
    open: run(openDialog),
    // Cadena fija, nada del usuario; sin preload ni IPC: el editor escucha el evento y abre su diálogo (spec 025 · D11).
    importWeb: () => void win?.webContents.executeJavaScript('window.dispatchEvent(new CustomEvent("jav:import-web"))').catch(() => {}),
    // Igual: cadena fija, sin preload ni IPC (spec 066 · F2-T12).
    captureWeb: () => void win?.webContents.executeJavaScript('window.dispatchEvent(new CustomEvent("jav:capture-web"))').catch(() => {}),
    revealDocuments: () => void shell.openPath(docsDir),
    exportReact: run(exportReactToFolder),
    exportHtml: run(exportHtmlFile),
    undo: run(() => undoRedo("undo")),
    redo: run(() => undoRedo("redo")),
    closeTab: run(closeTab),
    ...(identity.channel === "nightly" ? { importFromProduction: run(() => importCopies(production, "Importar proyectos de Jav Design")) } : {}),
    ...(developmentAvailable
      ? { importFromDevelopment: run(() => importCopies(JAV_SEED_DIR, "Importar una copia desde desarrollo")) } : {}),
  }, identity.productName);
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ── Ciclo de vida ────────────────────────────────────────────────────

// Windows y Linux pasan los .jav del primer arranque (doble clic, «Abrir con») como argumentos.
pendingFiles.push(...javPathsFromArgv(process.argv, process.cwd(), platform));

// macOS entrega los .jav (doble clic, arrastrar al Dock) por este evento, a veces antes de "ready".
app.on("open-file", (event, path) => {
  event.preventDefault();
  if (serverReady && win) void openFiles([path]);
  else pendingFiles.push(path);
});

// La app empaquetada no acepta depuración remota por argumentos (JAV_ALLOW_DEBUG=1 para pruebas locales).
const debugFlags = ["remote-debugging-port", "remote-debugging-pipe", "inspect", "inspect-brk"];
if (!dev && process.env.JAV_ALLOW_DEBUG !== "1" && debugFlags.some((f) => app.commandLine.hasSwitch(f))) {
  app.exit(1);
}

// La segunda instancia manda sus .jav ya resueltos: `argv` puede llegar reordenado y con interruptores de Chromium.
if (!app.requestSingleInstanceLock({ ...secondInstanceData(process.argv, process.cwd(), platform) })) {
  // El recibo solicitado por el lanzador distingue esta salida de una apertura correcta.
  if (process.env.JAV_STARTUP_REPORT) reportStartup("second-instance");
  app.quit();
} else {
  reportStartup("starting");
  app.on("second-instance", (_event, argv, workingDirectory, additionalData) => {
    const files = filesFromSecondInstance(argv, workingDirectory, additionalData, platform);
    if (files.length) {
      if (serverReady) void openFiles(files);
      else pendingFiles.push(...files);
    }
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  void app.whenReady().then(async () => {
    // En la .app el icono lo pone electron-builder; con `electron .` el Dock mostraría el de Electron.
    if (dev) app.dock?.setIcon(join(repo, "desktop", "icon.png"));
    // Nightly: canal, commit y fecha del build en «Acerca de», sin añadir controles al editor.
    app.setAboutPanelOptions({ applicationName: identity.productName, applicationVersion: aboutVersion(identity, app.getVersion(), { commit: JAV_BUILD_COMMIT, builtAt: JAV_BUILT_AT }) });
    // Ningún permiso del navegador salvo escribir en el portapapeles (copiar variables, ids) y las
    // notificaciones del chat (spec 022 · D3), y solo para el origen exacto del editor (desktop/permissions.ts).
    // `fullscreen` además para presentar: editor y ventana del público registrada (spec 036 · S2).
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) =>
      callback(allowPermissionRequest(permission, origin(), wc.getURL(), details.requestingUrl, audience.has(wc.id))),
    );
    session.defaultSession.setPermissionCheckHandler((wc, permission, requestingOrigin) =>
      allowPermissionCheck(permission, origin(), requestingOrigin, { pageUrl: wc?.getURL(), audience: audience.has(wc?.id) }),
    );
    app.on("web-contents-created", (_e, contents) => contents.on("will-attach-webview", (event) => event.preventDefault()));
    guardDownloads();
    try {
      // Fase 5: la shell de login (cientos de ms, hasta 4 s) y el arranque del servidor van en paralelo.
      const shellPath = loadShellPath().catch(() => {});
      await seedDocuments();
      if (quitting) return;
      await startServer();
      await shellPath;
      sendShellPath();
      if (server && platform === "darwin") attachMcpBridge(server, dev ? repo : undefined, identity, async (client, action) => {
        const parent = win;
        if (!parent || parent.isDestroyed() || !parent.isFocused() || quitting) return false;
        const name = MCP_CLIENT_NAMES[client];
        const claim = action === "claim";
        const connect = action === "connect";
        const { response } = await dialog.showMessageBox(parent, {
          type: "question", buttons: ["Cancelar", claim ? "Usar esta instancia" : connect ? "Conectar" : "Desconectar"],
          defaultId: 0, cancelId: 0, noLink: true,
          message: claim ? `¿Usar esta instancia de ${identity.productName}?` : `¿${connect ? "Conectar" : "Desconectar"} ${name}?`,
          detail: claim ? "Todos los clientes del perfil MCP pasarán a esta ventana. Tendrás que abrir sesiones nuevas."
            : connect ? `Se añadirá ${identity.mcpServerName} a la configuración de usuario de ${name}, en todos tus proyectos. Podrá leer el diseño y generar código en memoria. No podrá modificar el documento.`
            : `Se retirará de todos tus proyectos la entrada ${identity.mcpServerName} que creó esta app para tu usuario de ${name}.`,
        });
        return response === 1 && parent === win && !parent.isDestroyed() && !quitting;
      });
      serverReady = true;
      // Anuncia el puerto real a la otra app (solo si el servidor es el nuestro); se retira al salir.
      if (server) {
        try { writeChannelPort(channelsDir, { channel: identity.channel, port, instance: instanceId }); }
        catch (err) { console.warn("[jav] No se pudo anunciar el puerto del canal:", err instanceof Error ? err.message : err); }
      }
      peerPorts.start();
      // La vista de captura (navegación a loopback) no se crea hasta conocer el puerto vivo del otro canal.
      await peerPorts.ready();
      reportStartup("server-ready");
      await buildMenu();
      await createWindow();
      startCaptureBridge();
      if (pendingFiles.length) await openFiles(pendingFiles.splice(0));
    } catch (err) {
      serverReady = false;
      reportStartup("failed", err instanceof Error ? err.message : String(err));
      dialog.showErrorBox(`${identity.productName} no pudo arrancar`, err instanceof Error ? err.message : String(err));
      app.quit();
      return;
    }
  });

  app.on("activate", () => {
    if (!win && serverReady) void createWindow().catch((err: unknown) => dialog.showErrorBox(identity.productName, String(err)));
  });

  app.on("window-all-closed", () => {
    // En macOS la app sigue viva sin ventanas, como el resto de apps del sistema.
    if (process.platform !== "darwin") app.quit();
  });

  const guardQuit = createQuitGuard({
    async decide(problem) {
      const options: Electron.MessageBoxOptions = {
        type: "warning", title: identity.productName, buttons: ["Mantener abierto", "Reintentar", "Salir sin guardar"],
        defaultId: 0, cancelId: 0, noLink: true,
        message: problem === "slow" ? "El guardado está tardando más de lo habitual."
          : problem === "busy" ? "Siguen llegando cambios al documento. Espera a que termine la edición y reintenta."
          : problem === "failed" ? "No se pudieron guardar todos los documentos." : "Se perdió la comunicación con el servidor.",
        detail: "Si sales ahora, puedes perder los cambios pendientes.",
      };
      const result = await (win && !win.isDestroyed() ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
      return result.response === 2 ? "discard" : result.response === 1 ? "retry" : "stay";
    },
    keepOpen() {
      // En Windows/Linux, cerrar la última ventana ya la destruyó antes de window-all-closed.
      if (!win && server && serverReady) void createWindow().catch(err => dialog.showErrorBox(identity.productName, String(err)));
    },
    shutdown(child) {
      quitting = true;
      captureBridge?.stop();
      peerPorts.stop();
      try { removeChannelPort(channelsDir, identity.channel, instanceId); } catch { /* sin descriptor */ }
      if (!child?.pid) return; // Arranque sin hijo o servidor reutilizado: el cierre original continúa.
      if (server !== child) { app.quit(); return; } // Salió mientras se mostraba el diálogo.
      watchShutdown(child, async signal => {
        if (!serverReady) return true; // Un arranque fallido no llegó a admitir ediciones.
        const options: Electron.MessageBoxOptions = {
          signal, type: "warning", buttons: ["Seguir esperando", "Forzar salida"], defaultId: 0, cancelId: 0,
          message: "Jav Design todavía está cerrando la sesión.",
          detail: "Si fuerzas la salida, puedes perder los últimos cambios o mensajes del chat.",
        };
        const result = await (win && !win.isDestroyed() ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
        return result.response === 1;
      }, () => killProcessTree(child.pid, "SIGKILL"), () => {
        server = null;
        app.quit();
      }, serverReady ? 15_000 : 5000);
      // Con el cierre confirmado, el servidor hace su guardado final de documentos e historial.
      if (platform === "win32" && child.connected) {
        child.send({ type: "jav:shutdown" }, () => {});
      } else killProcessTree(child.pid, "SIGTERM");
    },
  });
  app.on("before-quit", event => {
    if (!quitting) void guardQuit(event, server, serverReady);
    else if (server?.pid) event.preventDefault();
  });
}
