/**
 * Prueba nativa de la app de escritorio **empaquetada** (no `electron .`): arranque, archivos `.jav` por argumentos
 * (primer arranque y segunda instancia), persistencia tras cerrar y reabrir, exportación (editor empaquetado y MCP
 * empaquetado por ELECTRON_RUN_AS_NODE), snapshot en ventana propia y su descarga, y, con `--agent claude|codex`,
 * un turno REAL de ese CLI (cuenta del usuario, documento temporal, solo lectura, modelo económico).
 *
 *   npx tsx scripts/package-desktop.ts && npx tsx scripts/smoke-desktop-packaged.ts [--agent claude] [--app <ruta>]
 *
 * Todo en una carpeta temporal: documentos, perfil (userData), privados, fuentes, skills, modelos, snapshots y
 * descargas; en macOS, además, llavero simulado (`desktop-smoke-args.ts`). La app se controla por CDP, que solo
 * acepta con `JAV_ALLOW_DEBUG=1`. Al final no queda ningún proceso de la app ni del MCP empaquetado y la carpeta se
 * borra. Solo corre en la plataforma del artefacto: no hay emulación ni Rosetta aquí.
 */
import assert from "node:assert/strict";
import { NATIVE_EDIT_SCOPE } from "../desktop/editScope.ts";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { arch, platform, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import WebSocket from "ws";
import { blankDocument } from "../src/core/library/starter.ts";
import { managedLaunch } from "../src/server/mcpInstance.ts";
import { unpackedDir } from "./desktop-config.ts";
import { channelFromArgs, channelIdentity } from "../desktop/channel.ts";
import { nativeSmokeArgs } from "./desktop-smoke-args.ts";
import { manifestChannel, readBuildManifest } from "./desktopBuild.ts";
import { readChannelPort } from "../src/server/web/channelPorts.ts";
import { waitForDesktop } from "./desktopRebuild.ts";
import { STARTUP_MESSAGES, startupStatus, type DesktopStartup } from "../desktop/startup.ts";
import { assertSafePorts } from "./safePorts.ts";

const ROOT = resolve(import.meta.dirname, "..");
const argv = process.argv.slice(2);
const opt = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const agent = opt("agent") as "claude" | "codex" | undefined;
const hostArch = arch() === "arm64" ? "arm64" : "x64";
const os = platform() === "darwin" ? "mac" : platform() === "win32" ? "win" : "linux";
// `--channel nightly`: prueba «Jav Design Nightly» de release-nightly/ (producción por defecto).
const channel = channelFromArgs(argv);
const channelId = channelIdentity(channel);
const PRODUCT_NAME = channelId.productName;

function appPaths(): { exe: string; resources: string } {
  const out = opt("app") ?? join(ROOT, channelId.releaseDir, unpackedDir(os, hostArch));
  if (os === "mac") {
    const app = out.endsWith(".app") ? out : join(out, `${PRODUCT_NAME}.app`);
    return { exe: join(app, "Contents", "MacOS", PRODUCT_NAME), resources: join(app, "Contents", "Resources") };
  }
  if (os === "win") return { exe: join(out, `${PRODUCT_NAME}.exe`), resources: join(out, "resources") };
  return { exe: join(out, channelId.executableName), resources: join(out, "resources") };
}

const freePort = () =>
  new Promise<number>((r, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => r(port));
    });
  });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, fn: () => Promise<T | undefined | null | false>, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (err) {
      last = err;
    }
    await sleep(100);
  }
  throw new Error(`tiempo agotado: ${what}${last ? ` (${String(last)})` : ""}`);
}

interface Target { id: string; type: string; url: string; webSocketDebuggerUrl: string }
class Cdp {
  readonly errors: string[] = [];
  readonly events: string[] = [];
  private next = 1;
  private pending = new Map<number, (v: { result?: unknown; error?: { message: string } }) => void>();
  private constructor(private ws: WebSocket) {
    ws.on("message", (raw) => {
      const msg = JSON.parse(String(raw)) as { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: { exceptionDetails?: { text?: string; exception?: { description?: string } } } };
      if (msg.id) { this.pending.get(msg.id)?.(msg); this.pending.delete(msg.id); }
      if (msg.method && /^(Page|Network)\./.test(msg.method)) this.events.push(`${msg.method} ${JSON.stringify(msg.params).slice(0, 300)}`);
      if (msg.method === "Runtime.exceptionThrown") this.errors.push(msg.params?.exceptionDetails?.exception?.description ?? msg.params?.exceptionDetails?.text ?? "error del renderer");
    });
  }
  static async open(url: string) {
    const ws = new WebSocket(url);
    await new Promise((r, j) => (ws.once("open", r), ws.once("error", j)));
    return new Cdp(ws);
  }
  send<T = unknown>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    const id = this.next++;
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((r, j) =>
      this.pending.set(id, (m) => (m.error ? j(new Error(`${method}: ${m.error.message}`)) : r(m.result as T))),
    );
  }
  async eval<T>(expression: string): Promise<T> {
    const out = await this.send<{ result: { value?: T }; exceptionDetails?: { exception?: { description?: string }; text: string } }>("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description ?? out.exceptionDetails.text);
    return out.result.value as T;
  }
  close() {
    this.ws.close();
  }
}
const targets = async (cdpPort: number) => (await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()) as Target[];

// ── Entorno aislado ──────────────────────────────────────────────────

const { exe, resources } = appPaths();
assert.ok(existsSync(exe), `no existe ${exe}: ejecuta antes scripts/package-desktop.ts`);
const buildIdentity = readBuildManifest(join(resources, "build-identity.json"));
assert.equal(manifestChannel(buildIdentity), channel, `el paquete es del canal ${manifestChannel(buildIdentity)}, no de ${channel}`);
const tmp = await mkdtemp(join(tmpdir(), "jav-desktop-native-"));
const dirs = Object.fromEntries(
  ["docs", "userData", "private", "fonts", "skills", "models", "downloads", "exports", "inbox", "agent", "channels"].map((d) => [d, join(tmp, d)]),
) as Record<"docs" | "userData" | "private" | "fonts" | "skills" | "models" | "downloads" | "exports" | "inbox" | "agent" | "channels", string>;
for (const d of Object.values(dirs)) await mkdir(d, { recursive: true });
// Carpeta privada como la real (`channelPorts.ts` exige 0700): si no, la app no publica su puerto.
await chmod(dirs.channels, 0o700);
// Snapshots incrustan sus fuentes: la caché temporal empieza vacía y el servidor pide a Google Fonts solo lo que use el
// documento (Inter). `--offline-fonts` lo impide (el snapshot fallará sin la fuente en caché).
const fontsOffline = argv.includes("--offline-fonts");
const port = await freePort();
const cdpPort = await freePort();
assertSafePorts({ server: port, cdp: cdpPort });
const origin = `http://127.0.0.1:${port}`;
const env: NodeJS.ProcessEnv = {
  ...process.env,
  JAV_PORT: String(port),
  JAV_DOCS_DIR: dirs.docs,
  JAV_USER_DATA_DIR: dirs.userData,
  JAV_PRIVATE_DIR: dirs.private,
  JAV_FONTS_CACHE_DIR: dirs.fonts,
  ...(fontsOffline ? { JAV_FONTS_OFFLINE: "1" } : {}),
  JAV_SKILLS_DIR: dirs.skills,
  JAV_MODELS_DIR: dirs.models,
  JAV_SMOKE_DOWNLOAD_DIR: dirs.downloads,
  // Exportaciones de agentes, carpeta de trabajo y descriptores de canal también temporales.
  JAV_EXPORT_ROOT: dirs.exports,
  JAV_AGENT_WORKDIR: dirs.agent,
  JAV_CHANNELS_DIR: dirs.channels,
  JAV_ALLOW_DEBUG: "1",
};
delete env.ELECTRON_RUN_AS_NODE;

const first = join(dirs.inbox, "Primero.jav");
const second = join(dirs.inbox, "Segundo.JAV");
await writeFile(first, JSON.stringify(blankDocument("Primero")));
await writeFile(second, JSON.stringify(blankDocument("Segundo")));

const report: Record<string, unknown> = { platform: platform(), arch: arch(), exe, nativeArtifact: true };
const children: ChildProcess[] = [];
let output = "";
let cleanStart = false;

const startupFiles = new Map<ChildProcess, string>();
function launch(extra: string[]): ChildProcess {
  // macOS: llavero simulado (ver desktop-smoke-args.ts); sin él, tras cada firma ad hoc un diálogo del llavero real
  // bloquea el arranque y la prueba tocaría las credenciales de la persona.
  const startupFile = join(tmp, `desktop-startup-${children.length}.json`);
  const child = spawn(exe, nativeSmokeArgs(os, cdpPort, extra), { env: { ...env, JAV_STARTUP_REPORT: startupFile }, stdio: ["ignore", "pipe", "pipe"] });
  startupFiles.set(child, startupFile);
  child.stdout?.on("data", (d) => (output += String(d)));
  child.stderr?.on("data", (d) => (output += String(d)));
  children.push(child);
  return child;
}
const exited = (child: ChildProcess, ms: number) =>
  new Promise<number | null>((r, j) => {
    if (child.exitCode !== null) return r(child.exitCode);
    const t = setTimeout(() => j(new Error("la app no terminó")), ms);
    child.once("exit", (code) => (clearTimeout(t), r(code)));
  });

async function rpc<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch(`${origin}/api/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-jav-client": "smoke" },
    body: JSON.stringify({ method, params }),
  });
  const body = (await res.json()) as { ok: boolean; result?: T; error?: string };
  if (!body.ok) throw new Error(`${method}: ${body.error}`);
  return body.result as T;
}

async function editorPage(): Promise<Cdp> {
  const child = children.at(-1);
  assert.ok(child?.pid, "la app debe haberse lanzado antes de esperar al renderer");
  const readiness = await waitForDesktop(startupFiles.get(child)!, { buildId: buildIdentity.buildId, desktopPid: child.pid, executable: exe }, 30_000);
  assert.equal(readiness.status, "ready", `${STARTUP_MESSAGES[readiness.status]} ${JSON.stringify(readiness)}`);
  const page = await until("ventana del editor", async () => (await targets(cdpPort)).find((t) => t.type === "page" && t.url.startsWith(`${origin}/`) && !t.url.includes("/s/")));
  const cdp = await Cdp.open(page.webSocketDebuggerUrl);
  await cdp.send("Runtime.enable");
  await cdp.send("Page.enable").catch(() => {});
  await cdp.send("Network.enable").catch(() => {});
  try {
    await until("editor cargado", () => cdp.eval<boolean>("document.readyState === 'complete' && !!document.querySelector('#root *')"));
  } catch (error) {
    const state = await cdp.eval("({ url: location.href, ready: document.readyState, title: document.title, html: document.documentElement.outerHTML.slice(0, 1500) })");
    const frames = await cdp.send("Page.getFrameTree").catch((e: unknown) => String(e));
    const history = await cdp.send("Page.getNavigationHistory").catch((e: unknown) => String(e));
    const all = await targets(cdpPort).catch((e: unknown) => String(e));
    const response = await fetch(origin);
    const html = await response.text();
    const log = await readFile(join(dirs.userData, "server.log"), "utf8").catch(() => "");
    // Navegación sin confirmar con HTTP sano admite varias causas, incluido un diálogo nativo pendiente.
    // Este dato por sí solo no diagnostica un fallo del frontend ni prueba bloqueo del hilo principal.
    const uncommitted = typeof frames === "object" && (frames as { frameTree?: { frame?: { url?: string } } }).frameTree?.frame?.url === "" && response.ok;
    console.error("Diagnóstico del renderer:", JSON.stringify({ uncommitted, picked: page, state, frames, history, targets: all, events: cdp.events.slice(-60), errors: cdp.errors, http: { status: response.status, bytes: html.length, head: html.slice(0, 200) }, serverLog: log.slice(-3000) }, null, 1));
    throw error;
  }
  return cdp;
}

/** Abre un WS del editor desde la propia página (mismo origen) y espera la respuesta que cumpla `match`. */
const wsCall = (msg: object, match: string, ms = 20_000) => `new Promise((resolve, reject) => {
  const ws = new WebSocket(location.origin.replace("http", "ws") + "/ws");
  const t = setTimeout(() => { ws.close(); reject(new Error("sin respuesta")); }, ${ms});
  ws.onopen = () => ws.send(${JSON.stringify(JSON.stringify(msg))});
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (${match}) { clearTimeout(t); ws.close(); resolve(m); } };
  ws.onerror = () => reject(new Error("ws"));
})`;

async function processesOfApp(): Promise<string[]> {
  if (os === "win") return [];
  const appRoot = os === "mac" ? resolve(exe, "..", "..", "..") : resolve(exe, "..");
  try {
    return execFileSync("pgrep", ["-fl", appRoot], { encoding: "utf8" }).trim().split("\n").filter(Boolean);
  } catch {
    return [];
  }
}

try {
  assert.deepEqual(await processesOfApp(), [], "ya hay procesos de este artefacto abiertos: ciérralos antes");
  cleanStart = true;

  // 1 · Primer arranque con un .jav en los argumentos (Windows/Linux: así llega el doble clic).
  const t0 = performance.now();
  const app = launch([first]);
  let cdp = await editorPage();
  report.firstWindowMs = Math.round(performance.now() - t0);
  const channelHealth = (await (await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(2000) })).json()) as { channel?: string; instance?: string };
  assert.equal(channelHealth.channel, channel, "el servidor debe ser del canal del paquete");
  const title = await cdp.eval<string>("document.title");
  // La app publica su puerto vivo para el otro canal (descriptor privado verificado por instancia).
  const published = readChannelPort(dirs.channels, channel);
  assert.ok(published && published.port === port && published.instance === channelHealth.instance, `descriptor del canal: ${JSON.stringify(published)}`);
  report.channel = { channel, product: PRODUCT_NAME, serverChannel: channelHealth.channel, title, descriptor: { port: published.port } };
  const prefs = await cdp.eval<{ req: string; node: boolean }>("({ req: typeof require, node: typeof process })");
  assert.deepEqual(prefs, { req: "undefined", node: "undefined" }, "el editor no debe tener Node");
  const docs1 = await until("documento del primer arranque", async () => {
    const { documents } = await rpc<{ documents: { id: string; name: string }[] }>("listDocuments");
    return documents.some((d) => d.name === "Primero") ? documents : null;
  });
  report.argvFirstLaunch = docs1.map((d) => d.name);
  assert.equal(await cdp.eval("!!document.querySelector('[data-jav-home]')"), false, "un archivo explícito entra directamente al editor");
  // Orden de eventos alrededor del clic en Inicio: una apertura nativa tardía (`jav:open-editor`) no debe deshacerlo.
  await cdp.eval(`(() => { const log = window.__javOrder = []; addEventListener("jav:open-editor", (e) => log.push(["jav:open-editor", Math.round(performance.now()), e.detail]), true); })()`);
  const openedAt = await cdp.eval<number>("Date.now()");
  await cdp.eval("window.__javOrder.push(['clic Inicio', Math.round(performance.now())]); document.querySelector('[data-jav-home-trigger]').click()");
  try {
    await until("Inicio antes de abrir otro archivo", () => cdp.eval("!!document.querySelector('[data-jav-home]')"));
    // Repetición determinista de la carrera: la misma orden que manda `openFiles` (desktop/main.ts), pedida antes
    // del clic pero entregada después. La navegación más reciente de la persona gana.
    const primero = docs1.find((d) => d.name === "Primero")!.id;
    await cdp.eval(`window.dispatchEvent(new CustomEvent("jav:open-editor", { detail: { docId: ${JSON.stringify(primero)}, requestedAt: ${openedAt} } }))`);
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(await cdp.eval("!!document.querySelector('[data-jav-home]')"), true, "Inicio debe seguir abierto tras una apertura tardía");
  } catch (error) {
    console.error("Orden de eventos:", JSON.stringify(await cdp.eval("window.__javOrder")));
    throw error;
  }
  report.homeAfterOpen = await cdp.eval("window.__javOrder");

  // 2 · Segunda instancia con otro .jav: sale sola y la primera lo importa (additionalData).
  const again = launch([second]);
  assert.equal(await exited(again, 15_000), 0, "la segunda instancia debe salir con 0");
  await until("documento de la segunda instancia", async () => {
    const { documents } = await rpc<{ documents: { name: string }[] }>("listDocuments");
    return documents.some((d) => d.name === "Segundo");
  });
  report.secondInstance = "ok";
  await until("abrir archivo nativo sale de Inicio", () => cdp.eval("!document.querySelector('[data-jav-home]')"));
  report.nativeFileLeavesHome = true;

  // 3 · Contenido con iconos de las tres familias (trazados empaquetados en el servidor).
  const { active: activeId } = await rpc<{ active: string }>("listDocuments");
  report.activeAfterImports = activeId;
  await rpc("batch", {
    agent: "Tú",
    ops: [
      { op: "insert", node: { id: "smoke-frame", type: "frame", name: "Smoke", x: 0, y: 0, width: 320, height: 200, fill: "#ffffff", layout: "horizontal", gap: 12, padding: 24,
        children: [
          { id: "smoke-text", type: "text", text: "Hola escritorio", fontSize: 20, color: "#111111" },
          { id: "smoke-lucide", type: "icon", icon: "star", width: 24, height: 24 },
          { id: "smoke-material", type: "icon", icon: "home", iconSet: "material", width: 24, height: 24 },
          { id: "smoke-phosphor", type: "icon", icon: "house", iconSet: "phosphor", width: 24, height: 24 },
        ] } },
    ],
  });

  // 4 · Exportar: PNG renderizado por el editor empaquetado y HTML/React del servidor empaquetado.
  const png = await rpc<{ data: string; width: number; height: number; format: string }>("exportImage", { id: "smoke-frame", format: "png" });
  assert.equal(Buffer.from(png.data, "base64").subarray(1, 4).toString("latin1"), "PNG");
  const html = await rpc<{ html: string }>("exportHtml", { id: "smoke-frame" });
  assert.match(html.html, /Hola escritorio/);
  assert.match(html.html, /<svg/);
  report.exportEditor = { png: `${png.width}x${png.height}`, htmlBytes: html.html.length };

  // MCP empaquetado (el que reciben Claude/Codex): el propio ejecutable como Node.
  const mcp = new Client({ name: "smoke", version: "1" });
  const transport = new StdioClientTransport({
    command: exe,
    args: [join(resources, "server", "mcp.mjs")],
    env: { ...(env as Record<string, string>), ELECTRON_RUN_AS_NODE: "1" },
    stderr: "pipe",
  });
  await mcp.connect(transport);
  const tools = await mcp.listTools();
  assert.ok(tools.tools.some((t) => t.name === "jav_export_react"));
  const react = await mcp.callTool({ name: "jav_export_react", arguments: { id: "smoke-frame", dir: dirs.exports } });
  assert.ok(!react.isError, JSON.stringify(react.content));
  const written = await readdir(dirs.exports);
  assert.ok(written.some((f) => f.endsWith(".tsx")) && written.some((f) => f.endsWith(".css")), written.join(","));
  const tsx = await readFile(join(dirs.exports, written.find((f) => f.endsWith(".tsx"))!), "utf8");
  assert.match(tsx, /lucide-react/);
  assert.match(tsx, /@phosphor-icons\/react/);
  const img = await mcp.callTool({ name: "jav_export_image", arguments: { id: "smoke-frame" } });
  assert.ok((img.content as { type: string }[]).some((c) => c.type === "image"));
  await mcp.close();
  report.exportMcp = { tools: tools.tools.length, files: written };

  // El perfil real del paquete debe apuntar a esta instancia, incluso fuera del puerto predeterminado.
  const mcpLaunch = { command: exe, args: [join(resources, "server", "mcp.mjs")], env: {ELECTRON_RUN_AS_NODE:"1"} };
  const managed = managedLaunch({privateDir:dirs.private,launch:mcpLaunch},"codex");
  const reader = new Client({name:"smoke-managed",version:"1"});
  await reader.connect(new StdioClientTransport({...managed,stderr:"pipe"}));
  try {
    const catalog=(await reader.listTools()).tools.map(tool=>tool.name).sort();
    assert.deepEqual(catalog,["jav_get_design_context","jav_get_state"]);
    const reply=await reader.callTool({name:"jav_get_design_context",arguments:{id:"smoke-frame"}});
    const content=reply.content as {type:string;text?:string}[];
    const payload=JSON.parse(content.find(c=>c.type==="text")?.text??"{}");
    assert.equal(payload.frameId,"smoke-frame");
    assert.equal(payload.capture.status,"ready");
    assert.ok(content.some(c=>c.type==="image"));
    assert.match(payload.code.code,/Hola escritorio/);
    report.managedMcp={catalog,frame:payload.frameId,revision:payload.revision,capture:payload.capture.status};
  } finally { await reader.close(); }
  const help=execFileSync(exe,[join(resources,"server","handoff.mjs"),"--help"],{env:{...env,...mcpLaunch.env},encoding:"utf8"});
  assert.ok(JSON.parse(help).help.some((line:string)=>line.includes("handoff adapt")));

  // 5 · Snapshot: crear (WS del editor), abrir en su ventana (target=_blank) y descargar.
  const created = await cdp.eval<{ ok?: boolean; info?: { url: string; downloadUrl: string; fileName: string }; error?: string }>(
    wsCall({ type: "share:request", ref: "smoke", action: "create", id: activeId }, 'm.type === "share:result" && m.ref === "smoke"'),
  );
  assert.ok(created.info, JSON.stringify(created));
  const info = created.info!;
  const pagesBefore = (await targets(cdpPort)).filter((t) => t.type === "page").length;
  // Ninguna otra ruta local abre ventana.
  await cdp.eval(`(() => { for (const u of ["${origin}/api/health", "${origin}/s/corto", "http://127.0.0.1:1/", "file:///etc/hosts"]) window.open(u, "_blank"); })()`);
  await sleep(600);
  assert.equal((await targets(cdpPort)).filter((t) => t.type === "page").length, pagesBefore, "solo un snapshot propio abre ventana");
  await cdp.eval(`(() => { const a = document.createElement("a"); a.href = ${JSON.stringify(info.url)}; a.target = "_blank"; a.rel = "noopener noreferrer"; document.body.append(a); a.click(); a.remove(); })()`);
  const snapTarget = await until("ventana del snapshot", async () => (await targets(cdpPort)).find((t) => t.type === "page" && t.url === info.url));
  const snap = await Cdp.open(snapTarget.webSocketDebuggerUrl);
  const doc = await until("snapshot cargado", async () => {
    const r = await snap.send<{ root: { nodeId: number } }>("DOM.getDocument", { depth: -1 });
    const { outerHTML } = await snap.send<{ outerHTML: string }>("DOM.getOuterHTML", { nodeId: r.root.nodeId });
    return outerHTML.includes("Hola escritorio") ? outerHTML : null;
  });
  // La página no trae scripts (y la ventana los tiene desactivados; `Runtime.evaluate` de DevTools no sirve para
  // comprobarlo porque se salta `javascript: false`). El botón de descarga sí está en la vista.
  assert.doesNotMatch(doc, /<script/i);
  assert.ok(doc.includes(`/s/${info.url.split("/s/")[1]}/download`), "la vista lleva su botón de descarga");
  snap.close();
  report.snapshotWindow = { url: info.url.replace(/[A-Za-z0-9_-]{43}/, "<token>"), htmlBytes: doc.length, scripts: 0 };
  await cdp.eval(`(() => { const a = document.createElement("a"); a.href = ${JSON.stringify(info.downloadUrl)}; a.download = ${JSON.stringify(info.fileName)}; document.body.append(a); a.click(); a.remove(); })()`);
  const saved = await until("descarga del snapshot", async () => {
    const f = (await readdir(dirs.downloads)).filter((n) => !n.endsWith(".crdownload"));
    return f.length ? f : null;
  });
  const downloaded = await readFile(join(dirs.downloads, saved[0]!), "utf8");
  assert.match(downloaded, /Hola escritorio/);
  assert.ok(!downloaded.includes(`/s/${info.url.split("/s/")[1]}`), "el archivo descargado no lleva el enlace del snapshot");
  report.snapshotDownload = { file: saved[0], bytes: downloaded.length };

  // 6 · Agente real (opcional): un turno de solo lectura en el documento temporal.
  if (agent) {
    const model = opt("model") ?? (agent === "claude" ? "claude-haiku-5-5" : "gpt-6.1-sol");
    const started = await cdp.eval<{ type: string; threadId?: string; message?: string }>(
      wsCall(
        {
          type: "agent:send",
          ref: "smoke-agent",
          provider: agent,
          ...(model ? { model } : {}),
          settings: { ...(model ? { model } : {}), effort: "medium", permissions: { level: "read" }, ...(agent === "claude" ? { budgetUsd: 0.25 } : {}) },
          prompt: "Prueba de humo: llama una vez a la herramienta jav_get_state y responde solo con la palabra OK.",
        },
        '(m.type === "agent:started" || m.type === "agent:error") && m.ref === "smoke-agent"',
      ),
    );
    assert.equal(started.type, "agent:started", started.message ?? "El agente no inició el turno.");
    await cdp.eval(`[...document.querySelectorAll('[role="tab"]')].find(e=>e.textContent==='Agente').click()`);
    await until("selector del chat", () => cdp.eval<boolean>(`!!document.querySelector('button[aria-label="Cambiar de conversación"]')`));
    await cdp.eval(`document.querySelector('button[aria-label="Cambiar de conversación"]').click()`);
    await until("hilo real en la lista", () => cdp.eval<boolean>(`document.querySelectorAll('[role="menuitemradio"]').length===1`));
    await cdp.eval(`document.querySelector('[role="menuitemradio"]').click()`);
    const thread = await until(
      "turno del agente",
      () =>
        cdp.eval<{ status: string; items: { kind: string; tool?: string; text: string }[] } | null>(
          wsCall({ type: "agent:skills" }, `m.type === "agents" && m.threads.some((t) => t.id === ${JSON.stringify(started.threadId)} && t.status !== "running")`).replace(
            "resolve(m)",
            `resolve(m.threads.find((t) => t.id === ${JSON.stringify(started.threadId)}))`,
          ),
        ),
      240_000,
    );
    const tools = thread.items.filter((i) => i.kind === "tool").map((i) => i.tool);
    const said = thread.items.filter((i) => i.kind === "assistant").map((i) => i.text).join(" ");
    const replied = /\bOK\b/.test(said);
    await until("respuesta del agente visible", () => cdp.eval<boolean>(`[...document.querySelectorAll('[data-text-region] .border-l-2')].some(e=>/\\bOK\\b/.test(e.textContent??''))`));
    const deltaFrames = cdp.events.filter(event => event.startsWith('Network.webSocketFrameReceived ') && event.includes('agent:thread-delta')).length;
    report.realAgent = { provider: agent, model, status: thread.status, tools, replied, visibleResponse: true, deltaFrames, errors: thread.items.filter((i) => i.kind === "error").map((i) => i.text.slice(0, 200)) };
    assert.equal(thread.status, "idle", JSON.stringify(report.realAgent));
    assert.ok(tools.includes("jav_get_state"), JSON.stringify(report.realAgent));
    assert.ok(replied && deltaFrames > 0, "La respuesta debe conservarse y llegar al editor por el transporte incremental");
  }

  // 7 · Cerrar con cambios pendientes (dentro del debounce de 250 ms) y comprobar que se guardan.
  await rpc("batch", { agent: "Tú", docId: activeId, ops: [{ op: "insert", node: { id: "shutdown-save", type: "rect", width: 10, height: 10 } }] });
  cdp.close();
  app.kill("SIGTERM");
  assert.equal(await exited(app, 15_000), 0, "la app debe cerrar con 0");
  await assert.rejects(fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(1000) }), "el servidor debe parar con la app");
  report.quit = "ok";

  // 8 · Reabrir: el documento y la ventana persisten.
  const reopened = launch([]);
  cdp = await editorPage();
  await until("Inicio en arranque normal", () => cdp.eval("!!document.querySelector('[data-jav-home]')"));
  await cdp.eval("document.querySelector('[data-jav-home] button').focus()");
  assert.equal(await cdp.eval(NATIVE_EDIT_SCOPE), "blocked", "el menú nativo no edita el documento oculto detrás de Inicio");
  report.homeOnNormalLaunch = true;
  report.nativeEditScopeInHome = "blocked";
  await until("miniatura real en Inicio nativo", () => cdp.eval(`!!document.querySelector('[data-home-preview="${activeId}"] iframe[data-preview-loaded="true"]')`));
  assert.equal(await cdp.eval(`document.querySelector('[data-home-preview="${activeId}"] iframe').contentDocument===null`), true, "la miniatura nativa conserva origen opaco");
  if (opt("screenshots")) {
    const screenshotDir = resolve(opt("screenshots")!);
    await mkdir(screenshotDir, { recursive: true });
    const capture = await cdp.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
    await writeFile(join(screenshotDir, "native-home.png"), Buffer.from(capture.data, "base64"));
  }
  // Opaque srcdoc frames can be OOPIFs: do not assume they are in the parent's Page frame tree.
  const frameTargets = await cdp.send<{ targetInfos: { targetId: string; type: string; url: string }[] }>("Target.getTargets");
  report.previewTargets = frameTargets.targetInfos.filter(target => target.type === "iframe").map(target => target.url);
  let previewReadable = false;
  for (const target of frameTargets.targetInfos.filter(target => target.type === "iframe" && target.url === "about:srcdoc")) {
    const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId: target.targetId, flatten: true });
    try {
      const text = await cdp.send<{ result: { value?: string } }>("Runtime.evaluate", { expression: "document.body?.innerText", returnByValue: true }, sessionId);
      if (text.result.value?.includes("Hola escritorio")) previewReadable = true;
    } finally { await cdp.send("Target.detachFromTarget", { sessionId }); }
  }
  if (!previewReadable) {
    const frames = await cdp.send<{ frameTree: { childFrames?: { frame: { id: string; url: string } }[] } }>("Page.getFrameTree");
    for (const frame of frames.frameTree.childFrames ?? []) {
      if (frame.frame.url !== "about:srcdoc") continue;
      const world = await cdp.send<{ executionContextId: number }>("Page.createIsolatedWorld", { frameId: frame.frame.id, worldName: "jav-preview-qa" });
      const text = await cdp.send<{ result: { value?: string } }>("Runtime.evaluate", { expression: "document.body?.innerText", returnByValue: true, contextId: world.executionContextId });
      if (text.result.value?.includes("Hola escritorio")) previewReadable = true;
    }
  }
  assert.ok(previewReadable, "la miniatura nativa renderiza el contenido real del documento");
  report.nativeHomePreview = "real content, opaque srcdoc";
  // El primer «ready» llega antes de las miniaturas. Una navegación de iframe no debe revocarlo.
  const afterPreview = JSON.parse(await readFile(startupFiles.get(reopened)!, "utf8")) as DesktopStartup;
  const health = await (await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(2000) })).json();
  report.afterHomePreview = startupStatus(afterPreview, health, {
    buildId: buildIdentity.buildId, desktopPid: reopened.pid!, executable: exe,
  });
  assert.equal(report.afterHomePreview, "ready", "la carga de miniaturas no debe desmarcar el editor nativo");
  const after = await rpc<{ nodes: { id: string; error?: string }[] }>("getNodes", { docId: activeId, ids: ["shutdown-save", "smoke-frame"] });
  assert.deepEqual(after.nodes.map((n) => [n.id, n.error ?? null]), [["shutdown-save", null], ["smoke-frame", null]], "cambios guardados al cerrar");
  assert.ok(existsSync(join(dirs.userData, "window.json")), "posición de la ventana guardada en el perfil aislado");
  assert.ok(existsSync(join(dirs.userData, "server.log")));
  report.persistence = "ok";
  cdp.close();
  reopened.kill("SIGTERM");
  assert.equal(await exited(reopened, 15_000), 0);
  await sleep(500);
  const leftovers = await processesOfApp();
  assert.deepEqual(leftovers, [], `procesos huérfanos: ${leftovers.join(" | ")}`);
  report.orphans = 0;
  console.log(JSON.stringify(report, null, 2));
} catch (err) {
  console.error(output.slice(-4000));
  console.error(JSON.stringify(report, null, 2));
  throw err;
} finally {
  // Primero el cierre normal (la app para su servidor); si no, a la fuerza. El servidor va en su propio grupo, así
  // que matar solo la app lo dejaría huérfano: al empezar se comprobó que no había procesos de este artefacto, así
  // que todo lo que quede con su ruta es de esta prueba.
  for (const c of children) if (c.exitCode === null && c.signalCode === null) c.kill("SIGTERM");
  await Promise.all(children.map((c) => exited(c, 8000).catch(() => c.kill("SIGKILL"))));
  for (const line of cleanStart ? await processesOfApp() : []) {
    const pid = Number(line.split(" ")[0]);
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Ya terminó.
    }
  }
  await sleep(300);
  await rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
