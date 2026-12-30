/**
 * Acreditación **manual** (macOS, nunca en CI) de que «Jav Design» y «Jav Design Nightly» empaquetadas conviven:
 *
 *   npm run desktop:build && npm run desktop:build -- --channel nightly
 *   CHROME_PATH=… npx tsx scripts/check-desktop-channels.ts [--out carpeta]
 *
 * 1. Rutas reales de cada canal calculadas con `channelPaths` (sin crear ni escribir nada en ellas).
 * 2. Las dos apps abiertas a la vez con documentos, `userData`, privados, fuentes, skills y modelos temporales y su
 *    puerto preferido (4573/4583) si está libre. Llavero simulado y CDP solo con `JAV_ALLOW_DEBUG=1`.
 * 3. Cada servidor responde con su canal; un documento creado en una no aparece en la otra; el MCP empaquetado de cada
 *    una (con el `JAV_PORT` de su registro) lee su propio servidor; importar una web desde cualquiera no alcanza
 *    ninguno de los dos puertos; cerrar una deja la otra funcionando. Capturas de ambas ventanas.
 *
 * Informe y capturas en `.factory/desktop-channels/`. Limpia procesos y carpetas temporales al terminar.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import WebSocket from "ws";
import { blankDocument } from "../src/core/library/starter.ts";
import { channelIdentity, channelPaths, type DesktopChannel } from "../desktop/channel.ts";
import { unpackedDir } from "./desktop-config.ts";
import { manifestChannel, readBuildManifest } from "./desktopBuild.ts";
import { waitForDesktop } from "./desktopRebuild.ts";
import { nativeSmokeArgs } from "./desktop-smoke-args.ts";

if (process.platform !== "darwin") throw new Error("Solo macOS.");
const ROOT = resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const outArg = args.indexOf("--out");
const OUT = outArg >= 0 ? resolve(args[outArg + 1]!) : join(ROOT, ".factory/desktop-channels");
await mkdir(OUT, { recursive: true });
const arch = process.arch === "arm64" ? "arm64" : "x64";

const freePort = () => new Promise<number>((r, j) => {
  const s = createServer(); s.once("error", j);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => r(port)); });
});
const portFree = (port: number) => new Promise<boolean>((r) => {
  const s = createServer(); s.once("error", () => r(false)); s.listen(port, "127.0.0.1", () => s.close(() => r(true)));
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const report: Record<string, unknown> = { checkedAt: new Date().toISOString() };

// ── 1 · Rutas reales, solo calculadas ────────────────────────────────
const real = Object.fromEntries((["production", "nightly"] as const).map((c) => [c, channelPaths(channelIdentity(c), {
  platform: "darwin", home: homedir(), documents: join(homedir(), "Documents"), appData: join(homedir(), "Library", "Application Support"), env: {},
})]));
const realPrivate = { production: join(homedir(), ".jav-design", "private"), nightly: real.nightly!.privateDir! };
for (const key of ["userData", "documents"] as const) assert.notEqual(real.production![key], real.nightly![key], key);
assert.notEqual(realPrivate.production, realPrivate.nightly);
report.realDefaultPaths = { production: { ...real.production, privateDir: realPrivate.production }, nightly: real.nightly, written: false };

// ── 2 · Las dos apps a la vez ────────────────────────────────────────
interface Running {
  channel: DesktopChannel; exe: string; resources: string; child: ChildProcess; port: number; cdpPort: number;
  dirs: Record<string, string>; env: NodeJS.ProcessEnv; output: string;
}
const tmp = await mkdtemp(join(tmpdir(), "jav-channels-"));
const apps: Running[] = [];
const HOME = join(tmp, "home");

async function launch(channel: DesktopChannel): Promise<Running> {
  const id = channelIdentity(channel);
  const app = join(ROOT, id.releaseDir, unpackedDir("mac", arch), `${id.productName}.app`);
  const exe = join(app, "Contents", "MacOS", id.productName);
  const resources = join(app, "Contents", "Resources");
  assert.ok(existsSync(exe), `falta ${exe}: npm run desktop:build -- --channel ${channel}`);
  assert.equal(manifestChannel(readBuildManifest(join(resources, "build-identity.json"))), channel);
  const dirs = Object.fromEntries(["docs", "userData", "fonts", "skills", "models"].map((d) => [d, join(tmp, channel, d)]));
  await mkdir(HOME, { recursive: true, mode: 0o700 });
  for (const d of Object.values(dirs)) await mkdir(d, { recursive: true });
  await mkdir(join(tmp, "channels"), { recursive: true, mode: 0o700 });
  await chmod(join(tmp, "channels"), 0o700);
  const cdpPort = await freePort();
  const env: NodeJS.ProcessEnv = {
    // Carpeta personal temporal compartida por las dos apps: privados, exportaciones y trabajo de agentes salen del
    // canal del paquete dentro de ella (sin JAV_PRIVATE_DIR/JAV_EXPORT_ROOT/JAV_AGENT_WORKDIR).
    ...process.env, HOME, JAV_DOCS_DIR: dirs.docs, JAV_USER_DATA_DIR: dirs.userData, JAV_CHANNELS_DIR: join(tmp, "channels"),
    JAV_FONTS_CACHE_DIR: dirs.fonts, JAV_FONTS_OFFLINE: "1", JAV_SKILLS_DIR: dirs.skills, JAV_MODELS_DIR: dirs.models, JAV_ALLOW_DEBUG: "1",
  };
  for (const key of ["ELECTRON_RUN_AS_NODE", "JAV_PORT", "JAV_PRIVATE_DIR", "JAV_EXPORT_ROOT", "JAV_AGENT_WORKDIR"]) delete env[key];
  const startup = join(tmp, channel, "startup.json");
  const child = spawn(exe, nativeSmokeArgs("mac", cdpPort), { env: { ...env, JAV_STARTUP_REPORT: startup }, stdio: ["ignore", "pipe", "pipe"] });
  const running: Running = { channel, exe, resources, child, port: 0, cdpPort, dirs, env, output: "" };
  child.stdout?.on("data", (d) => (running.output += String(d)));
  child.stderr?.on("data", (d) => (running.output += String(d)));
  apps.push(running);
  const build = readBuildManifest(join(resources, "build-identity.json"));
  const ready = await waitForDesktop(startup, { buildId: build.buildId, desktopPid: child.pid!, executable: exe }, 45_000);
  assert.equal(ready.status, "ready", `${channel}: ${JSON.stringify(ready)}\n${running.output.slice(-2000)}`);
  running.port = ready.report!.port;
  return running;
}

async function rpc<T>(app: Running, method: string, params: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch(`http://127.0.0.1:${app.port}/api/rpc`, {
    method: "POST", headers: { "content-type": "application/json", "x-jav-client": "smoke" }, body: JSON.stringify({ method, params }),
    signal: AbortSignal.timeout(60_000),
  });
  const body = (await res.json()) as { ok: boolean; result?: T; error?: string };
  if (!body.ok) throw new Error(`${method}: ${body.error}`);
  return body.result as T;
}
const health = async (port: number) => (await (await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) })).json()) as { app: string; channel: string; instance: string };

async function screenshot(app: Running, name: string) {
  const list = (await (await fetch(`http://127.0.0.1:${app.cdpPort}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const page = list.find((t) => t.type === "page" && t.url.startsWith(`http://127.0.0.1:${app.port}/`));
  assert.ok(page, `${app.channel}: sin ventana del editor`);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.once("open", r); ws.once("error", j); });
  let next = 0;
  const send = (method: string, params: object = {}) => new Promise<Record<string, unknown>>((r, j) => {
    const id = ++next;
    const onMessage = (data: WebSocket.RawData) => {
      const m = JSON.parse(String(data)) as { id?: number; result?: Record<string, unknown>; error?: unknown };
      if (m.id !== id) return;
      ws.off("message", onMessage);
      if (m.error) j(new Error(JSON.stringify(m.error))); else r(m.result ?? {});
    };
    ws.on("message", onMessage);
    ws.send(JSON.stringify({ id, method, params }));
  });
  for (let i = 0; i < 100; i++) {
    const ok = await send("Runtime.evaluate", { expression: "document.readyState === 'complete' && !!document.querySelector('[data-jav-home]')", returnByValue: true });
    if ((ok.result as { value?: boolean }).value) break;
    await sleep(100);
  }
  await sleep(800);
  const title = ((await send("Runtime.evaluate", { expression: "document.title", returnByValue: true })).result as { value: string }).value;
  const shot = await send("Page.captureScreenshot", { format: "png" });
  const file = join(OUT, name);
  await writeFile(file, Buffer.from(String(shot.data), "base64"));
  ws.close();
  return { file, title };
}

async function mcpState(app: Running) {
  // Igual que la entrada que registra cada app: el propio ejecutable como Node y, en Nightly, su puerto.
  const id = channelIdentity(app.channel);
  const mcp = new Client({ name: "channels", version: "1" });
  const transport = new StdioClientTransport({
    command: app.exe, args: [join(app.resources, "server", "mcp.mjs")], stderr: "pipe",
    env: { ...(app.env as Record<string, string>), ELECTRON_RUN_AS_NODE: "1", JAV_PORT: String(app.port === id.defaultPort ? id.defaultPort : app.port) },
  });
  await mcp.connect(transport);
  try {
    const res = await mcp.callTool({ name: "jav_list_documents", arguments: {} });
    assert.ok(!res.isError, JSON.stringify(res.content));
    return (res.content as { type: string; text?: string }[]).map((c) => c.text ?? "").join("\n");
  } finally { await mcp.close(); }
}

/** Archivos (rutas relativas) bajo una carpeta; vacía si no existe. */
async function tree(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  return (await readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => relative(dir, join(e.parentPath, e.name)));
}

const EXPECTED_FILES = ["html.html", "code.html", "image.png", "image.pdf", "deck.pdf"];

/**
 * Exporta con el MCP empaquetado de la app como lo lanzarían el chat (sandbox: `JAV_EXPORT_SANDBOX`, herramientas
 * acotadas; sin proveedor real) y un cliente externo (solo `ELECTRON_RUN_AS_NODE`), sin ninguna variable de carpeta:
 * la raíz sale del canal del paquete. Devuelve los resultados resumidos.
 */
async function exportsOf(app: Running) {
  // El documento de ejemplo (tiene frames); el activo puede ser el vacío que se creó antes.
  const list = await rpc<{ documents: { id: string; name: string }[] }>(app, "listDocuments");
  const docs = { active: list.documents.find((d) => d.name === "Jav Starter")!.id };
  await rpc(app, "openDocument", { id: docs.active }).catch(() => {});
  const state = await rpc<{ topLevel: { id: string }[] }>(app, "getState", { docId: docs.active });
  const id = state.topLevel[0]!.id;
  const base: Record<string, string> = { HOME, PATH: process.env.PATH ?? "/usr/bin:/bin", ELECTRON_RUN_AS_NODE: "1", JAV_PORT: String(app.port) };
  const c = app.channel;
  const run = async (env: Record<string, string>, calls: [string, Record<string, unknown>][]) => {
    const mcp = new Client({ name: "channels-export", version: "1" });
    await mcp.connect(new StdioClientTransport({ command: app.exe, args: [join(app.resources, "server", "mcp.mjs")], env, stderr: "pipe" }));
    const out: Record<string, string> = {};
    try {
      for (const [tool, args] of calls) {
        const res = await mcp.callTool({ name: tool, arguments: args });
        const text = (res.content as { type: string; text?: string }[]).map((x) => x.text ?? x.type).join(" ").slice(0, 160);
        assert.ok(!res.isError, `${c} ${tool}: ${text}`);
        out[`${tool}:${String(args.path ?? args.dir)}`] = "ok";
      }
    } finally { await mcp.close(); }
    return out;
  };
  const chat = await run({ ...base, JAV_EXPORT_SANDBOX: "1", JAV_AGENT_NAME: "Diseñador", JAV_ALLOWED_TOOLS: "jav_export_html,jav_export_react,jav_export_image,jav_export_presentation" }, [
    ["jav_export_html", { docId: docs.active, id, path: `chat/${c}-chat-html.html` }],
    ["jav_export_html", { docId: docs.active, id, format: "html-tailwind", path: `chat/${c}-chat-code.html` }],
    ["jav_export_react", { docId: docs.active, id, dir: `chat/${c}-chat-react` }],
    ["jav_export_image", { docId: docs.active, id, path: `chat/${c}-chat-image.png` }],
    ["jav_export_image", { docId: docs.active, id, format: "pdf", path: `chat/${c}-chat-image.pdf` }],
    ["jav_export_presentation", { docId: docs.active, path: `chat/${c}-chat-deck.pdf` }],
  ]);
  const external = await run(base, [
    ["jav_export_image", { docId: docs.active, id, path: `ext/${c}-ext-image.png` }],
    ["jav_export_image", { docId: docs.active, id, format: "pdf", path: `ext/${c}-ext-image.pdf` }],
    ["jav_export_presentation", { docId: docs.active, path: `ext/${c}-ext-deck.pdf` }],
  ]);
  return { chat, external };
}

/** `jav handoff` empaquetado sin JAV_PRIVATE_DIR: debe llegar a la instancia de su propio canal (no «Abre Jav Design»). */
function handoffOf(app: Running): string {
  const r = spawnSync(app.exe, [join(app.resources, "server", "handoff.mjs"), "reference", "00000000-0000-4000-8000-000000000000", "100"], {
    env: { HOME, PATH: process.env.PATH ?? "/usr/bin:/bin", ELECTRON_RUN_AS_NODE: "1" }, cwd: tmp, encoding: "utf8", timeout: 30_000,
  });
  return `${r.status}: ${(r.stdout + r.stderr).trim().slice(0, 200)}`;
}

const exited = (child: ChildProcess, ms: number) => new Promise<number | null>((r, j) => {
  if (child.exitCode !== null) return r(child.exitCode);
  const t = setTimeout(() => j(new Error("la app no terminó")), ms);
  child.once("exit", (code) => { clearTimeout(t); r(code); });
});

try {
  const preferredFree = { production: await portFree(4573), nightly: await portFree(4583) };
  // Con `--occupy-nightly`, 4583 está ocupado: Nightly cae a un puerto libre al azar que producción debe conocer.
  const occupy = args.includes("--occupy-nightly") ? createServer() : null;
  if (occupy) await new Promise<void>((r) => occupy.listen(4583, "127.0.0.1", r));
  const prod = await launch("production");
  const night = await launch("nightly");
  occupy?.close();
  if (occupy) assert.notEqual(night.port, 4583, "Nightly debía caer a un puerto libre");
  report.ports = { production: prod.port, nightly: night.port, preferredFree };
  if (preferredFree.production) assert.equal(prod.port, 4573);
  if (preferredFree.nightly && !occupy) assert.equal(night.port, 4583);
  // Descriptores verificados: cada servidor conoce el puerto vivo del otro (se refrescan cada 2 s).
  await sleep(2500);
  assert.notEqual(prod.port, night.port);

  const [hp, hn] = [await health(prod.port), await health(night.port)];
  assert.equal(hp.channel, "production");
  assert.equal(hn.channel, "nightly");
  assert.notEqual(hp.instance, hn.instance);
  report.health = { production: hp.channel, nightly: hn.channel };

  // Una edición en una no aparece en la otra.
  const marker = `Solo Nightly ${Date.now()}`;
  const { id: nightlyDoc } = await rpc<{ id: string }>(night, "importDocument", { content: JSON.stringify(blankDocument(marker)), name: marker });
  await rpc(night, "batch", { agent: "Tú", docId: nightlyDoc, ops: [{ op: "insert", node: { id: "solo-nightly", type: "rect", width: 10, height: 10 } }] });
  const prodMarker = `Solo producción ${Date.now()}`;
  await rpc(prod, "importDocument", { content: JSON.stringify(blankDocument(prodMarker)), name: prodMarker });
  await sleep(800);
  const listP = (await rpc<{ documents: { name: string }[] }>(prod, "listDocuments")).documents.map((d) => d.name);
  const listN = (await rpc<{ documents: { name: string }[] }>(night, "listDocuments")).documents.map((d) => d.name);
  assert.ok(listN.includes(marker) && !listP.includes(marker), "el documento de Nightly no debe verse en producción");
  assert.ok(listP.includes(prodMarker) && !listN.includes(prodMarker), "el documento de producción no debe verse en Nightly");
  const filesP = await readdir(prod.dirs.docs!);
  const filesN = await readdir(night.dirs.docs!);
  report.documents = { production: listP, nightly: listN, filesProduction: filesP.filter((f) => f.endsWith(".jav")), filesNightly: filesN.filter((f) => f.endsWith(".jav")) };

  // MCP de cada una: lee su servidor.
  const mp = await mcpState(prod);
  const mn = await mcpState(night);
  assert.ok(mp.includes(prodMarker) && !mp.includes(marker), "MCP de producción");
  assert.ok(mn.includes(marker) && !mn.includes(prodMarker), "MCP de Nightly");
  report.mcp = { production: "lee producción", nightly: "lee Nightly" };
  report.exports = { production: await exportsOf(prod), nightly: await exportsOf(night) };
  const roots = { production: join(HOME, ".jav-design", "exports"), nightly: join(HOME, ".jav-design-nightly", "exports") };
  const listed = { production: await tree(roots.production), nightly: await tree(roots.nightly) };
  report.exportRoots = listed;
  for (const c of ["production", "nightly"] as const) {
    const other = c === "production" ? "nightly" : "production";
    for (const kind of EXPECTED_FILES) {
      assert.ok(listed[c].some((f) => f.endsWith(`/${c}-chat-${kind}`) || f === `chat/${c}-chat-${kind}` || f.endsWith(`${c}-chat-${kind}`)), `${c}: falta chat ${kind}`);
      assert.ok(!listed[other].some((f) => f.includes(`${c}-`)), `${c}: nada en la raíz de ${other}`);
    }
    assert.ok(listed[c].some((f) => f.includes(`${c}-chat-react/`)), `${c}: falta chat React`);
    for (const kind of ["image.png", "image.pdf", "deck.pdf"]) assert.ok(listed[c].some((f) => f.endsWith(`${c}-ext-${kind}`)), `${c}: falta externo ${kind}`);
  }
  report.agentWorkdirs = { production: existsSync(join(HOME, ".jav-design", "agent")), nightly: existsSync(join(HOME, ".jav-design-nightly", "agent")) };
  report.handoff = { production: handoffOf(prod), nightly: handoffOf(night) };
  // Cada canal publica su perfil MCP (el que leen `jav handoff` y los clientes administrados) en su carpeta privada.
  const descriptorPort = (dir: string) => (JSON.parse(readFileSync(join(HOME, dir, "private", "mcp", "instance.json"), "utf8")) as { port: number }).port;
  report.mcpDescriptors = { production: descriptorPort(".jav-design"), nightly: descriptorPort(".jav-design-nightly") };
  assert.deepEqual(report.mcpDescriptors, { production: prod.port, nightly: night.port });
  for (const c of ["production", "nightly"] as const) assert.doesNotMatch((report.handoff as Record<string, string>)[c]!, /Abre Jav Design|no es privado|validar/, c);

  // Importar una web no alcanza ningún puerto de Jav (ni el propio ni el del otro canal).
  const blocked: Record<string, string> = {};
  for (const from of [prod, night]) {
    for (const port of [4573, 4583, prod.port, night.port]) {
      const key = `${from.channel}->${port}`;
      if (key in blocked) continue;
      try {
        await rpc(from, "importWeb", { url: `http://127.0.0.1:${port}/`, agent: "Tú" });
        blocked[key] = "ALCANZADO";
      } catch (error) { blocked[key] = (error as Error).message.slice(0, 160); }
      assert.match(blocked[key]!, /propio Jav Design/, key);
    }
  }
  report.webImport = blocked;
  report.channelDescriptors = await readdir(join(tmp, "channels"));

  // Nombres nativos (menú de la app y título de ventana) vistos por el sistema. Requiere permiso de Accesibilidad:
  // sin él se registra el error y no se da por comprobado.
  const native: Record<string, unknown> = {};
  for (const app of [prod, night]) {
    const name = channelIdentity(app.channel).productName;
    try {
      native[app.channel] = execFileSync("osascript", ["-e", `tell application "System Events" to tell (first process whose unix id is ${app.child.pid}) to get {name, name of every window, name of menu bar item 2 of menu bar 1}`], { encoding: "utf8", timeout: 10_000 }).trim();
    } catch (error) { native[app.channel] = `no verificado (${name}): ${(error as Error).message.split("\n")[0]}`; }
    // LaunchServices (sin permisos): nombre de la app en la barra de menús y bundle id del proceso en marcha.
    const asn = execFileSync("lsappinfo", ["find", `pid=${app.child.pid}`], { encoding: "utf8" }).trim();
    const info = execFileSync("lsappinfo", ["info", "-only", "name", "-only", "bundleid", asn], { encoding: "utf8" });
    const shown = /^"([^"]+)"/.exec(info.trim())?.[1];
    const bundle = /bundleID="([^"]+)"/.exec(info)?.[1];
    assert.equal(shown, name, `${app.channel}: nombre en la barra de menús`);
    assert.equal(bundle, channelIdentity(app.channel).appId, `${app.channel}: bundle id`);
    native[`${app.channel}LaunchServices`] = { name: shown, bundleId: bundle };
  }
  report.nativeNames = native;
  // Icono empaquetado de cada canal, extraído del .icns sin abrir la app.
  for (const app of [prod, night]) {
    try { execFileSync("sips", ["-s", "format", "png", "-Z", "256", join(app.resources, "icon.icns"), "--out", join(OUT, `${app.channel}-icon.png`)], { stdio: "ignore" }); } catch { /* sin .icns */ }
  }
  report.screenshots = { production: await screenshot(prod, "production.png"), nightly: await screenshot(night, "nightly.png") };

  // Cerrar producción deja Nightly funcionando.
  prod.child.kill("SIGTERM");
  assert.equal(await exited(prod.child, 15_000), 0);
  await assert.rejects(fetch(`http://127.0.0.1:${prod.port}/api/health`, { signal: AbortSignal.timeout(1000) }));
  assert.equal((await health(night.port)).channel, "nightly");
  assert.ok((await rpc<{ documents: { name: string }[] }>(night, "listDocuments")).documents.some((d) => d.name === marker));
  report.quitProductionKeepsNightly = true;
  night.child.kill("SIGTERM");
  assert.equal(await exited(night.child, 15_000), 0);
  report.result = "ok";
} catch (error) {
  report.result = "fallo";
  report.error = error instanceof Error ? error.stack : String(error);
  process.exitCode = 1;
} finally {
  for (const app of apps) if (app.child.exitCode === null) { app.child.kill("SIGTERM"); await exited(app.child, 15_000).catch(() => app.child.kill("SIGKILL")); }
  await rm(tmp, { recursive: true, force: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
}
