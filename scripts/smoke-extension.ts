/**
 * Prueba la extensión en hosts reales instalados (Sprint 7), con estado aislado:
 *   npx tsx scripts/smoke-extension.ts                      → compila y prueba en Cursor y VS Code Insiders (modo desarrollo)
 *   npx tsx scripts/smoke-extension.ts --host insiders      → solo un host (cursor | insiders)
 *   npx tsx scripts/smoke-extension.ts --vsix               → además instala el VSIX en un extensions-dir temporal y repite
 *   npx tsx scripts/smoke-extension.ts --skip-build         → usa extension/dist y el VSIX ya compilados
 *   … --probe                                               → depuración remota en el perfil desechable: si una captura falla, la suite
 *                                                             guarda el DOM real de webviews e iframe (solo lectura) en results.json
 *
 * Cada ejecución usa `--user-data-dir` y `--extensions-dir` temporales (nunca los del usuario), documentos de prueba
 * temporales y `--disable-workspace-trust` solo en ese perfil desechable. Evidencia en `.factory/extension/<host>-<modo>/`
 * (results.json y capturas del canvas). Rutas de los ejecutables: `JAV_CURSOR_BIN`, `JAV_INSIDERS_BIN`.
 * El lanzador `code-insiders` de /usr/local/bin puede apuntar a otra versión: se usa la app de /Applications.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { blankDocument } from "../src/core/library/starter.ts";

const ROOT = resolve(import.meta.dirname, "..");
const EXT = join(ROOT, "extension");
const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(name);
const hostArg = argv[argv.indexOf("--host") + 1];
const RUN_TIMEOUT_MS = 8 * 60_000;

interface Host {
  id: "cursor" | "insiders" | "stable";
  bin: string;
  cli: string;
}

const HOSTS: Host[] = [
  {
    id: "cursor",
    bin: process.env.JAV_CURSOR_BIN ?? "/Applications/Cursor.app/Contents/MacOS/Cursor",
    cli: "/Applications/Cursor.app/Contents/Resources/app/bin/code",
  },
  {
    id: "insiders",
    bin: process.env.JAV_INSIDERS_BIN ?? "/Applications/Visual Studio Code - Insiders.app/Contents/MacOS/Code - Insiders",
    cli: "/Applications/Visual Studio Code - Insiders.app/Contents/Resources/app/bin/code",
  },
  // VS Code estable oficial descargado a .factory/hosts/vscode-stable (no instalado globalmente); `JAV_STABLE_BIN`/`JAV_STABLE_CLI` lo sustituyen.
  // Es opcional: solo entra con `--host stable` (o `--stable` junto a los demás) y si el binario existe.
  {
    id: "stable",
    bin: process.env.JAV_STABLE_BIN ?? join(ROOT, ".factory", "hosts", "vscode-stable", "Visual Studio Code.app", "Contents", "MacOS", "Code"),
    cli: process.env.JAV_STABLE_CLI ?? join(ROOT, ".factory", "hosts", "vscode-stable", "Visual Studio Code.app", "Contents", "Resources", "app", "bin", "code"),
  },
];

const version = (JSON.parse(await readFile(join(EXT, "package.json"), "utf8")) as { version: string }).version;
const vsix = join(ROOT, "build", "extension", `jav-design-ide-${version}.vsix`);

if (!flag("--skip-build")) {
  execFileSync(process.execPath, ["--import", "tsx", join(ROOT, "scripts", "build-extension.ts"), ...(flag("--vsix") ? ["--vsix"] : [])], { cwd: ROOT, stdio: "inherit" });
}
const suite = join(EXT, "dist", "test", "suite.cjs");
if (!existsSync(suite)) throw new Error("falta extension/dist/test/suite.cjs: ejecuta scripts/build-extension.ts");

/** Procesos de servidor de sesión vivos que salen de una carpeta de extensión dada. */
function sessionServers(marker: string): string[] {
  const out = execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" });
  return out.split("\n").filter((line) => line.includes(marker) && line.includes("server.mjs"));
}

function sessionDirs(): Set<string> {
  return new Set(readdirSync(tmpdir()).filter((n) => n.startsWith("jav-ide-")));
}


/**
 * Empaqueta una extensión «conductora» (carpeta con package.json + driver.cjs) como VSIX local y la instala en el
 * `extensions-dir` temporal. Hot exit real exige una ventana SIN `--extensionDevelopmentPath`: el host desactiva las
 * copias de seguridad en ventanas de desarrollo, así que en modo VSIX tanto Jav como el conductor van instalados.
 */
function installDriver(host: Host, dir: string, tmp: string, extensions: string, userData: string): void {
  const out = join(tmp, "driver.vsix");
  execFileSync(join(EXT, "node_modules", ".bin", "vsce"), ["package", "--allow-missing-repository", "--skip-license", "--no-dependencies", "--allow-star-activation", "-o", out], { cwd: dir, stdio: "pipe" });
  execFileSync(host.cli, ["--install-extension", out, "--extensions-dir", extensions, "--user-data-dir", userData, "--force"], { stdio: "inherit", env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } });
}

async function runHost(host: Host, mode: "dev" | "vsix"): Promise<{ host: string; mode: string; ok: boolean; detail: string }> {
  if (!existsSync(host.bin)) return { host: host.id, mode, ok: false, detail: `no instalado (${host.bin})` };
  const tmp = await mkdtemp(join(tmpdir(), "jav-ext-smoke-"));
  const userData = join(tmp, "user-data");
  const extensions = join(tmp, "extensions");
  const fixtures = join(tmp, "workspace");
  // `--history-only`: solo el ciclo de historial duradero (paso 11), sin las capturas; evidencia aparte.
  const evidence = join(ROOT, ".factory", "extension", `${host.id}-${mode}${flag("--history-only") ? "-history" : ""}`);
  await rm(evidence, { recursive: true, force: true });
  await mkdir(evidence, { recursive: true });
  for (const dir of [userData, extensions, fixtures]) await mkdir(dir, { recursive: true });
  await writeFile(join(fixtures, "a.jav"), JSON.stringify(blankDocument("Prueba IDE A"), null, 2) + "\n");
  await writeFile(join(fixtures, "b.jav"), JSON.stringify(blankDocument("Prueba IDE B"), null, 2) + "\n");
  // Sin hot exit hacia el perfil desechable más allá de esta ejecución; sin telemetría ni actualizaciones.
  await mkdir(join(userData, "User"), { recursive: true });
  await writeFile(join(userData, "User", "settings.json"), JSON.stringify({ "telemetry.telemetryLevel": "off", "update.mode": "none", "extensions.autoUpdate": false, "workbench.startupEditor": "none" }));

  let development = EXT;
  let marker = join(EXT, "dist", "server");
  if (mode === "vsix") {
    if (!existsSync(vsix)) return { host: host.id, mode, ok: false, detail: "falta el VSIX (usa --vsix sin --skip-build)" };
    execFileSync(host.cli, ["--install-extension", vsix, "--extensions-dir", extensions, "--user-data-dir", userData, "--force"], {
      stdio: "inherit",
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    });
    // El runner de pruebas exige una extensión de desarrollo: un arnés vacío; la de Jav es la instalada del VSIX.
    development = join(tmp, "harness");
    await mkdir(development);
    await writeFile(join(development, "package.json"), JSON.stringify({ name: "jav-ide-harness", publisher: "jav-local", version: "0.0.0", engines: { vscode: "^1.100.0" } }));
    marker = extensions;
  }

  const dirsBefore = sessionDirs();
  // `--probe`: depuración remota en el perfil desechable para que la suite lea (solo lectura) el DOM real de los
  // webviews cuando una captura falla. No cambia lo que se acepta; queda anotado en summary.json.
  const probePort = flag("--probe") ? 9700 + Math.floor(Math.random() * 250) : 0;
  const env: NodeJS.ProcessEnv = { ...process.env, JAV_IDE_TEST: "1", JAV_IDE_FIXTURES: fixtures, JAV_IDE_EVIDENCE: evidence, JAV_IDE_USERDATA: userData, ...(flag("--history-only") ? { JAV_IDE_ONLY: "history" } : {}), ...(probePort ? { JAV_IDE_CDP: String(probePort) } : {}) };
  delete env.ELECTRON_RUN_AS_NODE;
  for (const key of Object.keys(env)) if (key.startsWith("VSCODE_")) delete env[key];
  const args = [
    fixtures,
    "--user-data-dir", userData,
    "--extensions-dir", extensions,
    `--extensionDevelopmentPath=${development}`,
    `--extensionTestsPath=${suite}`,
    "--disable-workspace-trust",
    "--skip-welcome",
    "--skip-release-notes",
    "--disable-telemetry",
    "--new-window",
    ...(probePort ? [`--remote-debugging-port=${probePort}`] : []),
  ];
  console.log(`\n▶ ${host.id} (${mode})${probePort ? ` CDP ${probePort}` : ""}`);
  const code = await new Promise<number>((resolveCode) => {
    const child = spawn(host.bin, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolveCode(124);
    }, RUN_TIMEOUT_MS);
    const pipe = (chunk: Buffer) => {
      for (const line of String(chunk).split("\n")) if (line.includes("[jav-ide-test]") || /Error|FAIL|assert/i.test(line)) console.log(`  ${line.trim().slice(0, 400)}`);
    };
    child.stdout.on("data", pipe);
    child.stderr.on("data", pipe);
    child.on("exit", (c) => {
      clearTimeout(timer);
      resolveCode(c ?? 1);
    });
  });

  // Tras salir el host: ningún servidor de sesión vivo ni carpeta de sesión nueva.
  await new Promise((r) => setTimeout(r, 1500));
  const leftovers = sessionServers(marker);
  const newDirs = [...sessionDirs()].filter((d) => !dirsBefore.has(d));
  const results = existsSync(join(evidence, "results.json")) ? (JSON.parse(await readFile(join(evidence, "results.json"), "utf8")) as { result?: string; host?: string; version?: string; error?: string; steps?: string[] }) : null;
  const summary = {
    host: host.id,
    hostName: results?.host,
    hostApiVersion: results?.version,
    mode,
    exitCode: code,
    suite: results?.result ?? "sin resultados",
    leftoverServers: leftovers.length,
    leftoverSessionDirs: newDirs.length,
    probe: probePort > 0,
  };
  await writeFile(join(evidence, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
  await rm(tmp, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  const ok = code === 0 && results?.result === "ok" && leftovers.length === 0 && newDirs.length === 0;
  return { host: host.id, mode, ok, detail: ok ? `${results?.steps?.length ?? 0} pasos · ${results?.host} ${results?.version}` : `código ${code}; suite ${summary.suite}; servidores vivos ${leftovers.length}; carpetas ${newDirs.length}${results?.error ? `; ${results.error.split("\n")[0]}` : ""}` };
}

/**
 * Hot exit REAL en dos fases (`--hot-exit`): el host se lanza SIN `--extensionTestsPath` (con él desactiva las copias),
 * con un perfil temporal y una extensión de desarrollo «conductora» (JS plano, generado aquí) que, en la fase 1,
 * abre `a.jav`, lo edita por RPC, espera a que el host escriba la copia de seguridad en `<user-data>/Backups` (válida:
 * un `.jav` con la edición) y sale con `workbench.action.quit`. La fase 2 relanza con el mismo perfil: el host debe
 * restaurar la pestaña con `backupId`, sucia, con la edición sin guardar y el archivo del disco intacto. Después
 * revierte, cierra y sale (sin servidores ni carpetas de sesión nuevas). Evidencia en `.factory/extension/<host>-<modo>-hotexit/`.
 */
const DRIVER = String.raw`
const vscode = require("vscode");
const fs = require("fs");
const path = require("path");
const phase = process.env.JAV_IDE_PHASE;
const out = process.env.JAV_IDE_EVIDENCE;
const fixtures = process.env.JAV_IDE_FIXTURES;
const userData = process.env.JAV_IDE_USERDATA;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const state = { phase, steps: [] };
const save = () => fs.writeFileSync(path.join(out, "hotexit-phase" + phase + ".json"), JSON.stringify(state, null, 2));
const step = (s) => { state.steps.push(s); save(); };
async function until(what, fn, ms = 60000) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch (e) { last = e; } await delay(200); }
  throw new Error("tiempo agotado esperando: " + what + (last ? " (" + last.message + ")" : ""));
}
async function rpc(port, method, params) {
  const res = await fetch("http://127.0.0.1:" + port + "/api/rpc", { method: "POST", headers: { "content-type": "application/json", "x-jav-client": "ide-test" }, body: JSON.stringify({ method, params }) });
  const body = await res.json(); if (!body.ok) throw new Error(body.error); return body.result;
}
function walk(dir, hit, acc = []) {
  let entries = []; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return acc; }
  for (const e of entries) { const f = path.join(dir, e.name); if (e.isDirectory()) walk(f, hit, acc); else if (e.isFile() && fs.statSync(f).size < 5e6) { try { if (hit(fs.readFileSync(f, "utf8"))) acc.push(f); } catch {} } }
  return acc;
}
const MARK = "hot-frame-ide";
async function run() {
  const ext = vscode.extensions.getExtension("jav-local.jav-design-ide");
  if (!ext) throw new Error("la extensión de Jav no está disponible");
  const api = await ext.activate();
  if (!api) throw new Error("falta la API de pruebas (JAV_IDE_TEST=1)");
  const uri = vscode.Uri.file(path.join(fixtures, "a.jav"));
  const docFor = () => api.documents().find((d) => d.uri.toString() === uri.toString());
  state.host = vscode.env.appName + " " + vscode.version;
  if (phase === "1") {
    await vscode.commands.executeCommand("vscode.openWith", uri, "javDesign.canvas", vscode.ViewColumn.One);
    const doc = await until("documento A", docFor);
    await until("editor conectado", async () => (await doc.session.status()).editors >= 1, 60000);
    await rpc(doc.session.port, "batch", { agent: "hot-exit", ops: [{ op: "insert", node: { type: "frame", id: MARK, name: "Marco sin guardar", x: 0, y: 0, width: 240, height: 160, fill: "#3355FF" } }] });
    await until("A sucio", () => doc.dirty && vscode.window.tabGroups.all.flatMap((g) => g.tabs).some((t) => t.isDirty));
    step("A abierto y editado sin guardar (pestaña sucia)");
    if (fs.readFileSync(uri.fsPath, "utf8").includes(MARK)) throw new Error("la edición llegó al archivo sin guardar");
    step("El .jav del disco sigue sin la edición; se sale con la pestaña sucia (hot exit al salir)");
    await delay(2500);
    state.result = "ok"; save();
    // Cursor puede vetar el quit («Canceled»): el resultado ya está escrito y el lanzador termina el host si no sale.
    try { await vscode.commands.executeCommand("workbench.action.quit"); } catch (e) { state.quitError = String(e && e.message || e); save(); }
    return;
  }
  const doc = await until("documento A restaurado por el host", docFor, 90000);
  state.restoredDirty = doc.dirty;
  const snap = await until("sesión restaurada", async () => (await doc.session.snapshot()).text.includes(MARK) ? (await doc.session.snapshot()).text : null, 60000);
  const tab = vscode.window.tabGroups.all.flatMap((g) => g.tabs).find((t) => t.input && t.input.uri && t.input.uri.toString() === uri.toString());
  state.restoredTabDirty = !!(tab && tab.isDirty);
  state.diskHasEdit = fs.readFileSync(uri.fsPath, "utf8").includes(MARK);
  if (!doc.dirty || !state.restoredTabDirty) throw new Error("el documento restaurado no está sucio (dirty=" + doc.dirty + ", pestaña=" + state.restoredTabDirty + ")");
  if (state.diskHasEdit) throw new Error("el archivo del disco ya tenía la edición");
  step("Restaurado por el host: pestaña sucia, edición «" + MARK + "» en la sesión, disco intacto");
  await until("editor del iframe conectado", async () => (await doc.session.status()).editors >= 1, 60000);
  // Como en la suite: la pestaña restaurada puede estar en segundo plano (webview sin tamaño); se activa antes de capturar.
  await vscode.commands.executeCommand("vscode.openWith", uri, "javDesign.canvas");
  state.tabsAfterOpen = vscode.window.tabGroups.all.map((g) => ({ col: g.viewColumn, active: g.isActive, tabs: g.tabs.map((t) => (t.isActive ? "*" : "") + t.label + (t.isDirty ? " (sucio)" : "")) })); save();
  // Cursor restaura además un panel «New Agent» como grupo activo: basta con que la pestaña sea la visible de SU grupo.
  await until("pestaña restaurada visible en su grupo", () => vscode.window.tabGroups.all.some((g) => g.activeTab && g.activeTab.input && g.activeTab.input.uri && g.activeTab.input.uri.toString() === uri.toString()), 15000);
  // Aceptación estricta (no «hay bytes»): se decodifica el PNG y casi todos los píxeles visibles son del relleno #3355FF.
  const zlib = require("zlib");
  const pixels = (b64) => {
    const buf = Buffer.from(b64, "base64"); let off = 8, w = 0, h = 0, ct = 0; const idat = [];
    while (off < buf.length) { const len = buf.readUInt32BE(off); const type = buf.toString("ascii", off + 4, off + 8); const body = buf.subarray(off + 8, off + 8 + len); if (type === "IHDR") { w = body.readUInt32BE(0); h = body.readUInt32BE(4); ct = body[9]; } else if (type === "IDAT") idat.push(body); off += 12 + len; }
    const bpp = ct === 6 ? 4 : 3; const raw = zlib.inflateSync(Buffer.concat(idat)); const stride = w * bpp; let prev = new Uint8Array(stride); let visible = 0, near = 0;
    for (let y = 0; y < h; y++) { const f = raw[y * (stride + 1)]; const line = new Uint8Array(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
      for (let i = 0; i < stride; i++) { const a = i >= bpp ? line[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0; let add = 0; if (f === 1) add = a; else if (f === 2) add = b; else if (f === 3) add = (a + b) >> 1; else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; } line[i] = (line[i] + add) & 255; }
      for (let x = 0; x < w; x++) { const al = bpp === 4 ? line[x * 4 + 3] : 255; if (al < 16) continue; visible++; if (Math.abs(line[x * bpp] - 0x33) + Math.abs(line[x * bpp + 1] - 0x55) + Math.abs(line[x * bpp + 2] - 0xff) <= 48) near++; }
      prev = line; }
    return { w, h, visible, near };
  };
  let lastShot = "sin intentos";
  const shot = await until("captura del marco restaurado", async () => { try { const r = await rpc(doc.session.port, "screenshot", { id: MARK }); if (!r || !r.data) { lastShot = "sin datos"; return null; } const px = pixels(r.data); lastShot = px.w + "x" + px.h + ", visibles " + px.visible + ", cercanos al relleno " + px.near; state.lastShot = lastShot; save(); return px.w >= 40 && px.visible >= 1000 && px.near / px.visible >= 0.6 ? { data: r.data, width: px.w, height: px.h } : null; } catch (e) { lastShot = String(e && e.message || e); state.lastShot = lastShot; save(); return null; } }, 45000);
  state.restoredCapture = { base64Chars: shot.data.length, width: shot.width, height: shot.height };
  step("El marco restaurado se pinta en el canvas (captura " + shot.width + "×" + shot.height + ")");
  state.result = "ok"; save();
  // Limpieza best effort: el resultado ya está escrito; un veto de quit («Canceled») no lo invalida.
  try {
    await vscode.commands.executeCommand("workbench.action.files.revert");
    await until("revertido", () => !doc.dirty, 20000).catch(() => {});
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    await delay(1500);
    await vscode.commands.executeCommand("workbench.action.quit");
  } catch (e) { state.cleanupError = String(e && e.message || e); save(); }
}
exports.activate = function activate() {
  run().catch((err) => { state.result = "fail"; state.error = String(err && err.stack || err); save(); setTimeout(() => vscode.commands.executeCommand("workbench.action.quit"), 500); });
};
`;

async function runHotExit(host: Host, mode: "dev" | "vsix"): Promise<{ host: string; mode: string; ok: boolean; detail: string }> {
  const label = `${mode}-hotexit`;
  if (!existsSync(host.bin)) return { host: host.id, mode: label, ok: false, detail: `no instalado (${host.bin})` };
  const tmp = await mkdtemp(join(tmpdir(), "jav-ext-hot-"));
  const userData = join(tmp, "user-data");
  const extensions = join(tmp, "extensions");
  const fixtures = join(tmp, "workspace");
  const driver = join(tmp, "driver");
  const evidence = join(ROOT, ".factory", "extension", `${host.id}-${label}`);
  await rm(evidence, { recursive: true, force: true });
  for (const dir of [userData, extensions, fixtures, driver, evidence, join(userData, "User")]) await mkdir(dir, { recursive: true });
  await writeFile(join(fixtures, "a.jav"), JSON.stringify(blankDocument("Prueba hot exit"), null, 2) + "\n");
  await writeFile(join(userData, "User", "settings.json"), JSON.stringify({ "telemetry.telemetryLevel": "off", "update.mode": "none", "extensions.autoUpdate": false, "workbench.startupEditor": "none", "files.hotExit": "onExit", "window.restoreWindows": "all", "window.confirmBeforeClose": "never" }));
  await writeFile(join(driver, "package.json"), JSON.stringify({ name: "jav-ide-hotexit-driver", publisher: "jav-local", version: "0.0.0", main: "./driver.cjs", engines: { vscode: "^1.100.0" }, activationEvents: ["onStartupFinished"], extensionDependencies: ["jav-local.jav-design-ide"] }));
  await writeFile(join(driver, "driver.cjs"), DRIVER);
  const dirsBefore = sessionDirs();
  const devPaths = [driver];
  let marker = join(EXT, "dist", "server");
  if (mode === "vsix") {
    if (!existsSync(vsix)) return { host: host.id, mode: label, ok: false, detail: "falta el VSIX (usa --vsix sin --skip-build)" };
    execFileSync(host.cli, ["--install-extension", vsix, "--extensions-dir", extensions, "--user-data-dir", userData, "--force"], { stdio: "inherit", env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } });
    installDriver(host, driver, tmp, extensions, userData);
    devPaths.length = 0; // sin ventana de desarrollo: el host sí escribe copias de hot exit
    marker = extensions;
  } else devPaths.unshift(EXT);
  const hungQuits: string[] = [];
  /** Señales que hizo falta mandar (quit colgado) y cómo terminó cada fase: distingue salida ordenada de forzada. */
  const forced: { phase: string; signal: "SIGTERM" | "SIGKILL" }[] = [];
  const exits: { phase: string; code: number | null; signal: NodeJS.Signals | null }[] = [];
  /** Carpetas de sesión nuevas tras cada fase (con SIGKILL quedan: `deactivate` no corre). */
  const dirsAfter: Record<string, string[]> = {};
  const launch = (phase: "1" | "2") =>
    new Promise<number>((resolveCode) => {
      const env: NodeJS.ProcessEnv = { ...process.env, JAV_IDE_TEST: "1", JAV_IDE_PHASE: phase, JAV_IDE_FIXTURES: fixtures, JAV_IDE_EVIDENCE: evidence, JAV_IDE_USERDATA: userData };
      delete env.ELECTRON_RUN_AS_NODE;
      for (const key of Object.keys(env)) if (key.startsWith("VSCODE_")) delete env[key];
      const args = [fixtures, "--user-data-dir", userData, "--extensions-dir", extensions, ...devPaths.map((d) => `--extensionDevelopmentPath=${d}`), "--disable-workspace-trust", "--skip-welcome", "--skip-release-notes", "--disable-telemetry", "--new-window"];
      console.log(`\n▶ ${host.id} (${label}) fase ${phase}`);
      const child = spawn(host.bin, args, { env, stdio: ["ignore", "pipe", "pipe"] });
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        resolveCode(124);
      }, 4 * 60_000);
      // `workbench.action.quit` se queda colgado en algunos hosts (Cursor): con el resultado de la fase ya escrito se
      // espera 30 s a que salga solo y, si no, SIGTERM (y SIGKILL 10 s después). Se registra como «quit colgado».
      const resultFile = join(evidence, `hotexit-phase${phase}.json`);
      const watcher = setInterval(() => {
        try {
          if (!existsSync(resultFile) || !(JSON.parse(readFileSync(resultFile, "utf8")) as { result?: string }).result) return;
        } catch { return; }
        clearInterval(watcher);
        setTimeout(() => {
          if (child.exitCode !== null || child.signalCode !== null) return;
          hungQuits.push(`fase ${phase}`);
          forced.push({ phase, signal: "SIGTERM" });
          child.kill("SIGTERM");
          setTimeout(() => {
            if (child.exitCode !== null || child.signalCode !== null) return;
            // SIGKILL: el host no ejecuta `deactivate`; no es una salida ordenada y se anota así.
            forced.push({ phase, signal: "SIGKILL" });
            child.kill("SIGKILL");
          }, 10_000);
        }, 30_000);
      }, 1000);
      child.on("exit", (c, signal) => {
        clearTimeout(timer);
        clearInterval(watcher);
        exits.push({ phase, code: c, signal });
        resolveCode(c ?? 1);
      });
    });
  const read = async (phase: string) => {
    const f = join(evidence, `hotexit-phase${phase}.json`);
    return existsSync(f) ? (JSON.parse(await readFile(f, "utf8")) as { result?: string; error?: string; steps?: string[]; backupFiles?: string[] }) : null;
  };
  const code1 = await launch("1");
  const r1 = await read("1");
  await new Promise((r) => setTimeout(r, 1500));
  dirsAfter.phase1 = [...sessionDirs()].filter((d) => !dirsBefore.has(d));
  // La copia de seguridad debe seguir ahí tras salir: se conserva para la fase 2 y como evidencia.
  const backupsDir = join(userData, "Backups");
  const backupFiles = existsSync(backupsDir) ? (readdirSync(backupsDir, { recursive: true }) as string[]).map((f) => join(backupsDir, f)) : [];
  const keptBackups = backupFiles.length;
  // El host guarda en `Backups/` solo la ficha del editor personalizado; el contenido lo escribe `backupCustomDocument`
  // en el destino que el host elige (almacenamiento del perfil). Se busca por contenido en todo el perfil `User/` + `Backups/`.
  const scan = (dir: string, acc: string[] = []): string[] => {
    let entries: import("node:fs").Dirent[] = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return acc; }
    for (const e of entries) {
      const f = join(dir, e.name);
      if (e.isDirectory()) scan(f, acc);
      else if (e.isFile()) acc.push(f);
    }
    return acc;
  };
  const candidates = [...scan(backupsDir), ...scan(join(userData, "User"))];
  // Copia válida: algún archivo es un .jav con la edición sin guardar (lo escribió el contrato de copia del proveedor).
  const validBackup = candidates.filter((f) => { try { if (statSync(f).size > 5e6) return false; const t = readFileSync(f, "utf8"); return t.includes("hot-frame-ide") && (JSON.parse(t) as { format?: string }).format === "jav"; } catch { return false; } }).map((f) => f.replace(userData, "<user-data>"));
  if (existsSync(backupsDir)) await cp(backupsDir, join(evidence, "backups-raw"), { recursive: true }).catch(() => undefined);
  await writeFile(join(evidence, "backup-candidates.json"), JSON.stringify(candidates.filter((f) => !/\/(Cache|CachedData|GPUCache|Code Cache|Local Storage|Session Storage|Network|Service Worker|logs)\//.test(f)).map((f) => f.replace(userData, "<user-data>")), null, 1) + "\n");
  await writeFile(join(evidence, "backup-valid.json"), JSON.stringify({ validBackup, filesInBackups: keptBackups }, null, 2) + "\n");
  let code2 = -1;
  let r2: Awaited<ReturnType<typeof read>> = null;
  if (r1?.result === "ok" && validBackup.length > 0) {
    await new Promise((r) => setTimeout(r, 1500));
    code2 = await launch("2");
    r2 = await read("2");
  }
  await new Promise((r) => setTimeout(r, 1500));
  const leftovers = sessionServers(marker);
  const newDirs = [...sessionDirs()].filter((d) => !dirsBefore.has(d));
  const summary = { host: host.id, mode: label, hungQuits, forced, exits, sessionDirsAfterPhase1: dirsAfter.phase1?.length ?? 0, exitPhase1: code1, exitPhase2: code2, phase1: r1?.result ?? "sin resultados", phase2: r2?.result ?? "sin resultados", backupsKeptAfterQuit: keptBackups, validBackup, leftoverServers: leftovers.length, leftoverSessionDirs: newDirs.length, errors: [r1?.error, r2?.error].filter(Boolean) };
  await writeFile(join(evidence, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
  await rm(tmp, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  const ok = r1?.result === "ok" && validBackup.length > 0 && r2?.result === "ok" && leftovers.length === 0 && newDirs.length === 0;
  return { host: host.id, mode: label, ok, detail: ok ? `fase 1 → copia válida del host; fase 2 → restaurado sucio con la edición (${r2?.steps?.length ?? 0} pasos)` : `fase1 ${summary.phase1} (código ${code1}; copias válidas del host al salir: ${validBackup.length}, archivos en Backups: ${keptBackups}); fase2 ${summary.phase2} (código ${code2}); servidores vivos ${leftovers.length}; carpetas ${newDirs.length}${summary.errors.length ? `; ${String(summary.errors[0]).split("\n")[0]}` : ""}` };
}

/**
 * ⌘S REAL dentro del canvas (`--canvas-save`): sin permiso de Accesibilidad no hay teclado de sistema hacia el host,
 * así que el host se lanza con `--remote-debugging-port` y la pulsación (clic en el canvas + ⌘S/Ctrl+S) se manda por
 * CDP al **target del iframe del editor** (`http://127.0.0.1:<puerto>/?ide=1`, dentro del webview real). Eso ejercita
 * el manejador real del editor (`useShortcuts` → `saveInIde` → `postMessage` al shell) y el shell de la extensión
 * (`jav-ide:save` → `workbench.action.files.save`). Una extensión «conductora» (sin runner de pruebas) abre `a.jav`,
 * lo ensucia y espera a que se limpie. Para distinguir NUESTRA ruta de un reenvío nativo del host se observa el
 * `postMessage` del iframe (se envuelve `Window.prototype.postMessage`) y `defaultPrevented` del keydown.
 * Se repite con Ctrl+S (Windows/Linux) y se comprueba que Mayús+⌘S no guarda. Evidencia en `.factory/extension/<host>-<modo>-canvassave/`.
 */
const SAVE_DRIVER = String.raw`
const vscode = require("vscode");
const fs = require("fs");
const path = require("path");
const out = process.env.JAV_IDE_EVIDENCE;
const fixtures = process.env.JAV_IDE_FIXTURES;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const state = { steps: [] };
const save = () => fs.writeFileSync(path.join(out, "driver.json"), JSON.stringify(state, null, 2));
const step = (s) => { state.steps.push(s); save(); };
async function until(what, fn, ms = 90000) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch (e) { last = e; } await delay(150); }
  throw new Error("tiempo agotado esperando: " + what + (last ? " (" + last.message + ")" : ""));
}
async function rpc(port, method, params) {
  const res = await fetch("http://127.0.0.1:" + port + "/api/rpc", { method: "POST", headers: { "content-type": "application/json", "x-jav-client": "ide-test" }, body: JSON.stringify({ method, params }) });
  const body = await res.json(); if (!body.ok) throw new Error(body.error); return body.result;
}
const signal = (name, data) => fs.writeFileSync(path.join(out, name + ".json"), JSON.stringify(data));
async function waitFile(name, ms = 120000) { return until("señal " + name, () => { const f = path.join(out, name + ".json"); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null; }, ms); }
async function run() {
  const ext = vscode.extensions.getExtension("jav-local.jav-design-ide");
  if (!ext) throw new Error("la extensión de Jav no está disponible");
  const api = await ext.activate();
  if (!api) throw new Error("falta la API de pruebas (JAV_IDE_TEST=1)");
  const uri = vscode.Uri.file(path.join(fixtures, "a.jav"));
  state.host = vscode.env.appName + " " + vscode.version;
  await vscode.commands.executeCommand("vscode.openWith", uri, "javDesign.canvas", vscode.ViewColumn.One);
  const doc = await until("documento A", () => api.documents().find((d) => d.uri.toString() === uri.toString()));
  await until("editor conectado", async () => (await doc.session.status()).editors >= 1);
  const tabDirty = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).some((t) => t.input && t.input.uri && t.input.uri.toString() === uri.toString() && t.isDirty);
  const disk = () => fs.readFileSync(uri.fsPath, "utf8");
  signal("ready", { port: doc.session.port });
  for (const round of ["cmd", "ctrl", "shift"]) {
    const id = "canvas-save-" + round;
    await rpc(doc.session.port, "batch", { agent: "save-driver", ops: [{ op: "insert", node: { type: "frame", id, name: "Marco " + round, x: 0, y: 0, width: 120, height: 80, fill: "#3355FF" } }] });
    await until("A sucio (" + round + ")", () => doc.dirty && tabDirty());
    step("ronda " + round + ": A sucio, el disco no tiene " + id + ": " + !disk().includes(id));
    if (disk().includes(id)) throw new Error("el disco ya tenía la edición antes de pulsar la tecla");
    signal("dirty-" + round, { id });
    await waitFile("pressed-" + round);
    if (round === "shift") {
      await delay(3000);
      if (!doc.dirty || disk().includes(id)) throw new Error("Mayús+⌘S guardó (no debía)");
      step("Mayús+⌘S NO guardó: sigue sucio y el disco intacto");
      // Se limpia con el comando del IDE para dejar el documento coherente.
      await vscode.commands.executeCommand("workbench.action.files.save");
      await until("limpio", () => !doc.dirty);
    } else {
      await until("limpio tras " + round, () => !doc.dirty && !tabDirty(), 20000);
      if (!disk().includes(id)) throw new Error("tras la tecla el pestaña quedó limpia pero el disco no tiene " + id);
      step("ronda " + round + ": la pulsación en el canvas guardó (pestaña limpia, el disco tiene " + id + ")");
    }
  }
  state.result = "ok"; save();
  signal("done", {});
  await delay(500);
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  await delay(1500);
  // Las comprobaciones ya terminaron: que el host rechace el quit (Cursor: «Canceled», P4) no cambia el resultado; se anota.
  try { await vscode.commands.executeCommand("workbench.action.quit"); state.quit = "aceptado"; }
  catch (err) { state.quit = "rechazado: " + String(err && err.message || err); }
  save();
}
exports.activate = function activate() {
  run().catch((err) => { state.result = "fail"; state.error = String(err && err.stack || err); save(); signal("done", { error: true }); setTimeout(() => vscode.commands.executeCommand("workbench.action.quit"), 500); });
};
`;

async function runCanvasSave(host: Host, mode: "dev" | "vsix"): Promise<{ host: string; mode: string; ok: boolean; detail: string }> {
  const label = `${mode}-canvassave`;
  if (!existsSync(host.bin)) return { host: host.id, mode: label, ok: false, detail: `no instalado (${host.bin})` };
  const { default: WebSocket } = await import("ws");
  const tmp = await mkdtemp(join(tmpdir(), "jav-ext-save-"));
  const userData = join(tmp, "user-data");
  const extensions = join(tmp, "extensions");
  const fixtures = join(tmp, "workspace");
  const driver = join(tmp, "driver");
  const evidence = join(ROOT, ".factory", "extension", `${host.id}-${label}`);
  await rm(evidence, { recursive: true, force: true });
  for (const dir of [userData, extensions, fixtures, driver, evidence, join(userData, "User")]) await mkdir(dir, { recursive: true });
  await writeFile(join(fixtures, "a.jav"), JSON.stringify(blankDocument("Prueba ⌘S canvas"), null, 2) + "\n");
  await writeFile(join(userData, "User", "settings.json"), JSON.stringify({ "telemetry.telemetryLevel": "off", "update.mode": "none", "extensions.autoUpdate": false, "workbench.startupEditor": "none" }));
  await writeFile(join(driver, "package.json"), JSON.stringify({ name: "jav-ide-save-driver", publisher: "jav-local", version: "0.0.0", main: "./driver.cjs", engines: { vscode: "^1.100.0" }, activationEvents: ["onStartupFinished"], extensionDependencies: ["jav-local.jav-design-ide"] }));
  await writeFile(join(driver, "driver.cjs"), SAVE_DRIVER);
  const dirsBefore = sessionDirs();
  const devPaths = [driver];
  let marker = join(EXT, "dist", "server");
  if (mode === "vsix") {
    if (!existsSync(vsix)) return { host: host.id, mode: label, ok: false, detail: "falta el VSIX (usa --vsix sin --skip-build)" };
    execFileSync(host.cli, ["--install-extension", vsix, "--extensions-dir", extensions, "--user-data-dir", userData, "--force"], { stdio: "inherit", env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } });
    installDriver(host, driver, tmp, extensions, userData);
    devPaths.length = 0;
    marker = extensions;
  } else devPaths.unshift(EXT);
  const cdpPort = 9300 + Math.floor(Math.random() * 400);
  const env: NodeJS.ProcessEnv = { ...process.env, JAV_IDE_TEST: "1", JAV_IDE_FIXTURES: fixtures, JAV_IDE_EVIDENCE: evidence, JAV_IDE_USERDATA: userData };
  delete env.ELECTRON_RUN_AS_NODE;
  for (const key of Object.keys(env)) if (key.startsWith("VSCODE_")) delete env[key];
  const args = [fixtures, "--user-data-dir", userData, "--extensions-dir", extensions, ...devPaths.map((d) => `--extensionDevelopmentPath=${d}`), `--remote-debugging-port=${cdpPort}`, "--disable-workspace-trust", "--skip-welcome", "--skip-release-notes", "--disable-telemetry", "--new-window"];
  console.log(`\n▶ ${host.id} (${label}) CDP ${cdpPort}`);
  const child = spawn(host.bin, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  const exited = new Promise<number>((r) => child.on("exit", (c) => r(c ?? 1)));
  const timer = setTimeout(() => child.kill("SIGKILL"), 5 * 60_000);
  const notes: string[] = [];
  let failure = "";
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const waitSignal = async (name: string, ms = 120_000) => {
    const f = join(evidence, `${name}.json`);
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (existsSync(f)) return JSON.parse(await readFile(f, "utf8")) as Record<string, unknown>;
      if (existsSync(join(evidence, "done.json")) && name !== "done") throw new Error("el conductor terminó antes de la señal " + name);
      await sleep(200);
    }
    throw new Error(`tiempo agotado esperando la señal ${name}`);
  };
  try {
    const ready = (await waitSignal("ready")) as { port: number };
    // Navegador CDP del host.
    let wsUrl = "";
    for (let i = 0; i < 50 && !wsUrl; i++) {
      try {
        wsUrl = ((await (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl;
      } catch {
        await sleep(300);
      }
    }
    if (!wsUrl) throw new Error("el host no abrió el puerto de depuración remota");
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((res, rej) => { ws.once("open", () => res()); ws.once("error", rej); });
    let seq = 0;
    const pending = new Map<number, (m: { result?: unknown; error?: { message: string } }) => void>();
    ws.on("message", (raw) => {
      const m = JSON.parse(String(raw)) as { id?: number; result?: unknown; error?: { message: string } };
      if (m.id !== undefined) pending.get(m.id)?.(m);
    });
    const cdp = <T>(method: string, params: Record<string, unknown> = {}, sessionId?: string) =>
      new Promise<T>((res, rej) => {
        const id = ++seq;
        pending.set(id, (m) => (m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result as T)));
        ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });
    const frameUrl = `http://127.0.0.1:${ready.port}/`;
    let target: { targetId: string; url: string; type: string } | undefined;
    for (let i = 0; i < 60 && !target; i++) {
      const { targetInfos } = await cdp<{ targetInfos: { targetId: string; url: string; type: string }[] }>("Target.getTargets");
      target = targetInfos.find((t) => t.url.startsWith(frameUrl) && t.url.includes("ide=1"));
      if (!target) await sleep(500);
    }
    if (!target) {
      const { targetInfos } = await cdp<{ targetInfos: { url: string; type: string }[] }>("Target.getTargets");
      throw new Error(`el iframe del editor (${frameUrl}?ide=1) no es un target CDP; targets: ${targetInfos.map((t) => `${t.type}:${t.url.slice(0, 60)}`).join(" | ")}`);
    }
    const { sessionId } = await cdp<{ sessionId: string }>("Target.attachToTarget", { targetId: target.targetId, flatten: true });
    notes.push(`target CDP del iframe: tipo ${target.type}`);
    const ev = <T>(expression: string) => cdp<{ result: { value: T }; exceptionDetails?: { text: string } }>("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId).then((r) => r.result.value);
    await cdp("Runtime.enable", {}, sessionId);
    // Esperar a que el editor haya montado el canvas.
    for (let i = 0; i < 60 && !(await ev<boolean>(`!!document.querySelector('[aria-label="Canvas de diseño"]')`)); i++) await sleep(300);
    await ev(`(() => { window.__kd = []; addEventListener("keydown", (e) => { if (e.key.toLowerCase() === "s") window.__kd.push({ meta: e.metaKey, ctrl: e.ctrlKey, shift: e.shiftKey, prevented: e.defaultPrevented }); }); return true; })()`);
    const press = async (round: string, modifiers: number, key: string) => {
      await waitSignal(`dirty-${round}`);
      // Clic real en una zona vacía del canvas (foco dentro del iframe) y la pulsación.
      const pt = await ev<{ x: number; y: number }>(`(() => { const r = document.querySelector('[aria-label="Canvas de diseño"]').getBoundingClientRect(); return { x: r.left + r.width * 0.8, y: r.top + r.height * 0.85 }; })()`);
      await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y, button: "none" }, sessionId);
      await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", clickCount: 1 }, sessionId);
      await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", clickCount: 1 }, sessionId);
      await sleep(400);
      const focused = await ev<boolean>(`document.hasFocus()`);
      await cdp("Input.dispatchKeyEvent", { type: "keyDown", key, code: "KeyS", windowsVirtualKeyCode: 83, modifiers }, sessionId);
      await cdp("Input.dispatchKeyEvent", { type: "keyUp", key, code: "KeyS", windowsVirtualKeyCode: 83, modifiers }, sessionId);
      await sleep(500);
      const seen = await ev<{ kd: unknown[] }>(`({ kd: window.__kd.slice(-1) })`);
      notes.push(`ronda ${round}: iframe con foco=${focused}; keydown=${JSON.stringify(seen.kd)}`);
      await ev(`(window.__kd = [], true)`);
      await writeFile(join(evidence, `pressed-${round}.json`), JSON.stringify({ focused, ...seen }));
      return seen;
    };
    // macOS: ⌘S (Meta = 4); Ctrl+S (2) para Windows/Linux; Mayús+⌘S (no debe guardar).
    const cmd = await press("cmd", 4, "s");
    const ctrl = await press("ctrl", 2, "s");
    const shift = await press("shift", 4 | 8, "S");
    // `postMessage` al padre no se puede observar desde el iframe (es el de otro realm); la prueba es el manejador real del
    // editor (keydown cancelado = lo interceptó) más el efecto en el host (la pestaña se limpia y el disco cambia: lo
    // comprueba el conductor). Un reenvío nativo es imposible: el keydown ocurre en un iframe de otro origen dentro del webview.
    const last = (r: { kd: unknown[] }) => r.kd[0] as { prevented?: boolean } | undefined;
    if (last(cmd)?.prevented !== true) failure += "⌘S no fue interceptado por el editor. ";
    if (last(ctrl)?.prevented !== true) failure += "Ctrl+S no fue interceptado por el editor. ";
    if (last(shift)?.prevented !== false) failure += "Mayús+⌘S fue interceptado (no debía). ";
    await waitSignal("done", 60_000);
    ws.close();
  } catch (err) {
    failure += err instanceof Error ? err.message : String(err);
  }
  // Como en hot exit (P4): Cursor rechaza `workbench.action.quit`. Tras 30 s, SIGTERM (Electron sale y el host ejecuta
  // `deactivate`); SIGKILL solo si tampoco sale en 10 s. Las señales mandadas se anotan en `summary.forced`.
  const forced: ("SIGTERM" | "SIGKILL")[] = [];
  const code = await Promise.race([
    exited,
    sleep(30_000).then(async () => {
      forced.push("SIGTERM");
      child.kill("SIGTERM");
      return Promise.race([exited, sleep(10_000).then(() => { forced.push("SIGKILL"); child.kill("SIGKILL"); return -9; })]);
    }),
  ]);
  clearTimeout(timer);
  const driverState = existsSync(join(evidence, "driver.json")) ? (JSON.parse(await readFile(join(evidence, "driver.json"), "utf8")) as { result?: string; error?: string; steps?: string[]; quit?: string }) : null;
  await sleep(1500);
  const leftovers = sessionServers(marker);
  const newDirs = [...sessionDirs()].filter((d) => !dirsBefore.has(d));
  const summary = { host: host.id, mode: label, exitCode: code, forced, driver: driverState?.result ?? "sin resultados", quit: driverState?.quit, steps: driverState?.steps, notes, failure: failure || undefined, driverError: driverState?.error, leftoverServers: leftovers.length, leftoverSessionDirs: newDirs.length };
  await writeFile(join(evidence, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
  await rm(tmp, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  const ok = !failure && driverState?.result === "ok" && leftovers.length === 0 && newDirs.length === 0;
  return { host: host.id, mode: label, ok, detail: ok ? `⌘S y Ctrl+S dentro del canvas guardaron (CDP al iframe); Mayús+⌘S no. ${notes.join(" · ")}` : `${failure || ""} conductor ${summary.driver}${driverState?.error ? `: ${driverState.error.split("\n")[0]}` : ""}; servidores vivos ${leftovers.length}; carpetas ${newDirs.length}` };
}

// Por defecto Cursor e Insiders (como siempre); el estable es opcional: `--host stable` o `--stable` lo añade.
const selected = HOSTS.filter((h) => (argv.includes("--host") ? h.id === hostArg : h.id !== "stable" || flag("--stable")));
const modes: ("dev" | "vsix")[] = flag("--vsix") ? ["dev", "vsix"] : ["dev"];
const report = [];
if (flag("--hot-exit")) {
  // Hot exit real solo existe en una ventana sin `--extensionDevelopmentPath`: únicamente modo VSIX instalado.
  if (!flag("--vsix")) throw new Error("--hot-exit requiere --vsix (el host no hace hot exit en ventanas de desarrollo)");
  for (const host of selected) report.push(await runHotExit(host, "vsix"));
} else if (flag("--canvas-save")) {
  for (const host of selected) for (const mode of modes) report.push(await runCanvasSave(host, mode));
} else for (const host of selected) for (const mode of modes) report.push(await runHost(host, mode));
console.log("\nResultado:");
for (const r of report) console.log(`  ${r.ok ? "✓" : "✗"} ${r.host} (${r.mode}): ${r.detail}`);
process.exitCode = report.every((r) => r.ok) ? 0 : 1;
