/**
 * Jav Design para escritorio (Electron).
 *
 * Arranca el servidor de Jav (o reutiliza uno que ya esté corriendo, p. ej. `npm start`) y abre el
 * editor en su propia ventana. El servidor sigue escuchando en 127.0.0.1:4573, así que el MCP de
 * Claude Code / Codex y el chat de agentes funcionan igual que en el navegador.
 */
import { spawn, execFile, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, constants, openSync, writeFileSync } from "node:fs";
import { copyFile, lstat, mkdir, open, readFile, readdir } from "node:fs/promises";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { app, BrowserWindow, dialog, Menu, session, shell, type MenuItemConstructorOptions } from "electron";
import { exportTarget, writeGenerated } from "../src/server/storage/exports.ts";
import { allowPermissionCheck, allowPermissionRequest } from "./permissions.ts";

/** Carpeta de documentos de la versión de desarrollo que se copia la primera vez (la define el build). */
declare const JAV_SEED_DIR: string;

// JAV_PORT / JAV_DOCS_DIR permiten probar la app sin tocar el servidor ni los documentos reales.
const DEFAULT_PORT = Number(process.env.JAV_PORT ?? 4573);
const dev = !app.isPackaged;
const repo = app.getAppPath();
const docsDir = process.env.JAV_DOCS_DIR ?? (dev ? join(repo, "documents") : join(homedir(), "Documents", "Jav Design"));
const stateFile = () => join(app.getPath("userData"), "window.json");

let port = DEFAULT_PORT;
/** Id del servidor que lanza esta app: /api/health lo devuelve y así se sabe que responde el nuestro. */
const instanceId = randomUUID();
/** Reutilizar un servidor ya abierto (npm start) solo en desarrollo: en la app un proceso local podría suplantarlo. */
const allowReuse = dev && process.env.JAV_REUSE !== "0";
const MAX_IMPORT = 20 * 1024 * 1024;
let server: ChildProcess | null = null;
let win: BrowserWindow | null = null;
let quitting = false;
let serverReady = false;
let creatingWindow = false;
const pendingFiles: string[] = [];

app.setName("Jav Design");

// ── Entorno ──────────────────────────────────────────────────────────

/** Las apps abiertas desde el Finder no heredan el PATH de la terminal: sin él no se encuentran claude ni codex. */
async function loadShellPath() {
  // Development is launched from a terminal, whose PATH is already available.
  if (dev) return;
  const shellBin = process.env.SHELL ?? "/bin/zsh";
  const path = await new Promise<string>((resolve) => {
    execFile(shellBin, ["-ilc", 'printf "__JAV__%s__JAV__" "$PATH"'], { timeout: 4000 }, (err, stdout) => {
      const match = /__JAV__(.*)__JAV__/.exec(stdout ?? "");
      resolve(err || !match ? "" : match[1]!);
    });
  });
  const parts = new Set([...(path ? path.split(":") : []), ...(process.env.PATH ?? "").split(":"), "/opt/homebrew/bin", "/usr/local/bin"]);
  process.env.PATH = [...parts].filter(Boolean).join(":");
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

async function health(p: number): Promise<"ours" | "jav" | "other" | "none"> {
  try {
    const res = await fetch(`http://127.0.0.1:${p}/api/health`, { signal: AbortSignal.timeout(800) });
    const body = (await res.json().catch(() => null)) as { app?: string; instance?: string } | null;
    if (body?.app !== "Jav Design") return "other";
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
  const env = {
    ...process.env,
    JAV_PORT: String(port),
    JAV_INSTANCE_ID: instanceId,
    JAV_DOCS_DIR: docsDir,
    JAV_DIST_DIR: dev ? join(repo, "dist") : join(resources, "editor"),
    ...(dev ? {} : { JAV_MCP_BUNDLE: join(resources, "server", "mcp.mjs"), ELECTRON_RUN_AS_NODE: "1" }),
  };
  const log = dev ? undefined : serverLog();
  try {
    server = dev
      ? spawn("node", ["--import", "tsx", join(repo, "src/server/main.ts")], { cwd: repo, env, stdio: "inherit", detached: process.platform !== "win32" })
      : spawn(process.execPath, [join(resources, "server", "server.mjs")], { env, stdio: ["ignore", log!, log!], detached: process.platform !== "win32" });
  } finally {
    // spawn duplicates the descriptor; the parent must release its copy.
    if (log !== undefined) closeSync(log);
  }
  const child = server;
  let failure: Error | undefined;
  child.on("error", (err) => { failure = err; });
  child.on("exit", (code) => {
    failure = new Error(`el servidor terminó con código ${code}`);
    if (server === child) server = null;
    if (!quitting && serverReady) dialog.showErrorBox("Jav Design", `El servidor de Jav Design se detuvo (código ${code}). Cierra y vuelve a abrir la app.`);
  });

  const deadline = Date.now() + 12_000;
  while (Date.now() < deadline) {
    if (failure) throw failure;
    if ((await health(port)) === "ours") return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`no se pudo iniciar el servidor de Jav Design en el puerto ${port}`);
}

/** Registro del servidor en la app empaquetada: ~/Library/Application Support/Jav Design/server.log */
function serverLog(): number {
  return openSync(join(app.getPath("userData"), "server.log"), "a");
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

function sameOrigin(url: string): boolean {
  try {
    return new URL(url).origin === origin();
  } catch {
    return false;
  }
}

function isHttps(url: string): boolean {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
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
    backgroundColor: "#101014",
    title: "Jav Design",
    show: false,
    webPreferences: {
      // El editor es una página web normal: sin Node, aislada y en sandbox.
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
    },
  });
  creatingWindow = false;
  window.once("ready-to-show", () => window.show());
  window.on("close", () => {
    try {
      writeFileSync(stateFile(), JSON.stringify(window.getBounds()));
    } catch {
      // Sin permisos de escritura: se pierde solo la posición.
    }
  });
  window.on("closed", () => { if (win === window) win = null; });

  const contents = window.webContents;
  // Solo se navega dentro del editor (mismo origen exacto); los enlaces https se abren en el navegador.
  const guard = (event: Electron.Event, url: string) => {
    if (sameOrigin(url)) return;
    event.preventDefault();
    if (isHttps(url)) void shell.openExternal(url).catch(console.error);
  };
  contents.on("will-navigate", guard);
  contents.on("will-redirect", guard);
  contents.on("will-frame-navigate", (event) => {
    if (!sameOrigin(event.url)) event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (isHttps(url)) void shell.openExternal(url).catch(console.error);
    return { action: "deny" };
  });
  await window.loadURL(origin());
}

// ── Acciones del menú ────────────────────────────────────────────────

async function openFiles(paths: string[]) {
  for (const path of paths) {
    try {
      // Antes de leer: archivo normal (no enlace ni dispositivo), extensión .jav y tamaño razonable.
      if (!path.endsWith(".jav")) throw new Error("no es un archivo .jav");
      const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      let content: string;
      try {
        const info = await file.stat();
        if (!info.isFile()) throw new Error("no es un archivo .jav");
        if (info.size > MAX_IMPORT) throw new Error("el archivo es demasiado grande (máx. 20 MB)");
        content = await file.readFile("utf8");
      } finally { await file.close(); }
      const { dropped } = await rpc<{ id: string; dropped: string[] }>("importDocument", {
        content,
        name: basename(path, ".jav"),
      });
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

async function newDocument() {
  await rpc("createDocument", { name: "Sin título", template: "blank" });
}

/** Deshacer/rehacer: en un campo de texto actúan sobre el texto; si no, sobre el documento. */
async function undoRedo(kind: "undo" | "redo") {
  const contents = win?.webContents;
  if (!contents) return;
  const editing = await contents
    .executeJavaScript(`(() => { const el = document.activeElement; return !!el && (el.isContentEditable || ["INPUT", "TEXTAREA"].includes(el.tagName)); })()`)
    .catch(() => false);
  if (editing) return kind === "undo" ? contents.undo() : contents.redo();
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

function buildMenu() {
  const run = (fn: () => Promise<unknown>) => () => void fn().catch((err: unknown) => dialog.showErrorBox("Jav Design", err instanceof Error ? err.message : String(err)));
  const template: MenuItemConstructorOptions[] = [
    {
      label: "Jav Design",
      submenu: [
        { role: "about", label: "Acerca de Jav Design" },
        { type: "separator" },
        { role: "hide", label: "Ocultar Jav Design" },
        { role: "hideOthers", label: "Ocultar otros" },
        { role: "unhide", label: "Mostrar todo" },
        { type: "separator" },
        { role: "quit", label: "Salir de Jav Design" },
      ],
    },
    {
      label: "Archivo",
      submenu: [
        { label: "Nuevo documento", accelerator: "CmdOrCtrl+N", click: run(newDocument) },
        { label: "Abrir…", accelerator: "CmdOrCtrl+O", click: run(openDialog) },
        // Cadena fija, nada del usuario; sin preload ni IPC: el editor escucha el evento y abre su diálogo (spec 025 · D11).
        { label: "Importar web…", click: () => void win?.webContents.executeJavaScript('window.dispatchEvent(new CustomEvent("jav:import-web"))').catch(() => {}) },
        { label: "Mostrar documentos en el Finder", click: () => void shell.openPath(docsDir) },
        { type: "separator" },
        { label: "Exportar selección a React…", accelerator: "Shift+CmdOrCtrl+E", click: run(exportReactToFolder) },
        { label: "Exportar como HTML…", click: run(exportHtmlFile) },
        { type: "separator" },
        { role: "close", label: "Cerrar ventana" },
      ],
    },
    {
      label: "Edición",
      submenu: [
        { label: "Deshacer", accelerator: "CmdOrCtrl+Z", click: run(() => undoRedo("undo")) },
        { label: "Rehacer", accelerator: "Shift+CmdOrCtrl+Z", click: run(() => undoRedo("redo")) },
        { type: "separator" },
        // Roles nativos: disparan los eventos copy/cut/paste que maneja el editor.
        { role: "cut", label: "Cortar" },
        { role: "copy", label: "Copiar" },
        { role: "paste", label: "Pegar" },
        // Sin este rol, en macOS ⌘A no hace nada en campos de texto. Fuera de ellos el editor se queda la tecla
        // (seleccionar capas) y el menú no llega a dispararse.
        { role: "selectAll", label: "Seleccionar todo" },
      ],
    },
    {
      label: "Visualización",
      submenu: [
        ...(dev ? ([{ role: "reload", label: "Recargar" }, { role: "toggleDevTools", label: "Herramientas de desarrollo" }, { type: "separator" }] as MenuItemConstructorOptions[]) : []),
        { role: "togglefullscreen", label: "Pantalla completa" },
      ],
    },
    { role: "windowMenu", label: "Ventana" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ── Ciclo de vida ────────────────────────────────────────────────────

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

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    const files = argv.filter((a) => a.endsWith(".jav"));
    if (files.length) {
      if (serverReady) void openFiles(files);
      else pendingFiles.push(...files);
    }
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    // En la .app el icono lo pone electron-builder; con `electron .` el Dock mostraría el de Electron.
    if (dev) app.dock?.setIcon(join(repo, "desktop", "icon.png"));
    // Ningún permiso del navegador salvo escribir en el portapapeles (copiar variables, ids) y las
    // notificaciones del chat (spec 022 · D3), y solo para el origen exacto del editor (desktop/permissions.ts).
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) =>
      callback(allowPermissionRequest(permission, origin(), wc.getURL(), details.requestingUrl)),
    );
    session.defaultSession.setPermissionCheckHandler((_wc, permission, requestingOrigin) => allowPermissionCheck(permission, origin(), requestingOrigin));
    app.on("web-contents-created", (_e, contents) => contents.on("will-attach-webview", (event) => event.preventDefault()));
    try {
      await Promise.all([loadShellPath(), seedDocuments()]);
      if (quitting) return;
      await startServer();
      serverReady = true;
      buildMenu();
      await createWindow();
      if (pendingFiles.length) await openFiles(pendingFiles.splice(0));
    } catch (err) {
      dialog.showErrorBox("Jav Design no pudo arrancar", err instanceof Error ? err.message : String(err));
      app.quit();
      return;
    }
  });

  app.on("activate", () => {
    if (!win && serverReady) void createWindow().catch((err: unknown) => dialog.showErrorBox("Jav Design", String(err)));
  });

  app.on("window-all-closed", () => {
    // En macOS la app sigue viva sin ventanas, como el resto de apps del sistema.
    if (process.platform !== "darwin") app.quit();
  });

  app.on("before-quit", (event) => {
    if (quitting) {
      if (server?.pid) event.preventDefault();
      return;
    }
    quitting = true;
    const child = server;
    if (!child?.pid) return;
    event.preventDefault();
    const kill = (signal: NodeJS.Signals) => {
      try {
        if (process.platform !== "win32") process.kill(-child.pid!, signal);
        else child.kill(signal);
      } catch { child.kill(signal); }
    };
    // Wait for the server's atomic saves, with a bounded fallback for a stuck child.
    const timeout = setTimeout(() => { kill("SIGKILL"); server = null; app.quit(); }, 5000);
    child.once("exit", () => { clearTimeout(timeout); app.quit(); });
    kill("SIGTERM");
  });
}
