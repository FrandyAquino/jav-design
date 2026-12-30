/**
 * Acreditación con Electron real de la vista de captura integrada (spec 066 · fase 4, F4-T8). **Manual, nunca en CI.**
 *
 *   npx tsx scripts/check-desktop-capture.ts [--iterations 20] [--takes 3] [--out .factory/desktop-capture]
 *     [--skip-build] [--probe-only | --app-only | --selected-card | --navigation | --inspector | --browser-session | --web-frame]
 *
 * Dos partes, las dos con el Electron de `node_modules/electron` y en carpetas temporales (borradas al salir):
 *
 * 1. **Sonda** (`scripts/desktop-capture/probe.ts`, compilada con esbuild): un proceso principal de Electron que usa
 *    los módulos reales `createCaptureView`, `captureNet`, `localFolder` y `clearCaptureData` con las clases reales y
 *    solo **observa** (`onBeforeRequest` y permisos envueltos, sin cambiar decisiones). Comprueba: contrato del
 *    snapshot en Electron (`textBoxes`, columnas, `readSnapshot`), OOPIF con `Target.setAutoAttach`, puertos de Jav y
 *    link-local bloqueados (http y `ws:`), `initiatorOrigin` y `details.id` de las redirecciones tal como los asume
 *    `captureNet`, permisos, descargas y `window.open` denegados, DevTools → `devtools: true` → reconexión,
 *    `jav-local://` sin traversal ni enlaces y de clase pública, y «Cerrar sesión y borrar datos» real.
 * 2. **App** (`electron .`, la app de escritorio de verdad con `build/desktop/main.cjs` y `dist/`, servidor hijo con
 *    canal IPC): documentos, `userData`, `JAV_PRIVATE_DIR`, fuentes, skills y modelos temporales; llavero simulado.
 *    Por CDP (`--remote-debugging-port`, solo en desarrollo) se envuelve el WebSocket del editor para mandar `capture:*`
 *    por el socket del **renderer nativo** (dos saltos: editor → servidor → escritorio). Comprueba: el token del
 *    puente no está en el entorno del servidor (`ps eww`, con un canario `JAV_CAPTURE_TOKEN` en el del escritorio como
 *    control), `/desktop-capture` rechaza sin token / token malo / con `Origin`, la vista se abre integrada, navega a
 *    un fixture, captura (visible, página entera, «Elemento» tras «Elegir elemento» con un clic real por CDP), no
 *    navega ni pide nada a un puerto de Jav, el selector de dispositivo cambia el viewport, `viewRect` → `setBounds`
 *    (p50 de `--iterations`), y «Cerrar sesión y borrar datos» de punta a punta. El canario de la página no sale por
 *    las respuestas ni por la salida de la app.
 *
 * Puertos fijos del bloque 4910–4919 (`assertSafePorts`): 4910 servidor de la app, 4911 Jav simulado (sonda), 4912 y
 * 4913 fixtures (dos sitios: `127.0.0.1` y `localhost`), 4914 depuración remota de la app. Nunca red real: la página
 * solo pide a los fixtures locales; lo demás debe bloquearse. Sale con 1 si falla una comprobación, 2 si no se puede
 * arrancar (Electron ausente o argumentos inválidos). SIGINT y SIGTERM esperan la limpieza y salen con 130 y 143.
 * `--browser-session`: abre desde «Navegador web», cierra con la X y reabre la pestaña sin recargar con
 * «Recordar sesiones». Importa sus capas y verifica el borrado de cookies y almacenamiento en el perfil temporal.
 * Informe en `<out>/report.json`.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess, execFileSync } from "node:child_process";
import { addAbortListener, once } from "node:events";
import { existsSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { parseCaptureReadiness } from "../src/core/editorProtocol.ts";
import type { JavNode } from "../src/core/model/types.ts";
import type { DesktopStartup } from "../desktop/startup.ts";
import { build } from "esbuild";
import WebSocket, { WebSocketServer } from "ws";
import { environment, summarize, type Summary } from "./bench/stats.ts";
import type { ProbeConfig, ProbeReport } from "./desktop-capture/probe.ts";
import { assertSafePorts } from "./safePorts.ts";
import { FIXTURE_INTER_FILE, FIXTURE_ROOT } from "./web-capture/fixtureServer.ts";
import { checkFullPagePartial } from "./desktop-capture/fullPagePartial.ts";
import { checkFullPage, checkFullPageDecisionUI } from "./desktop-capture/fullPage.ts";
import { checkInspector } from "./desktop-capture/inspector.ts";
import { checkNavigation } from "./desktop-capture/navigation.ts";
import { browserSessionFixture, checkBrowserSession, SESSION_PAGE } from "./desktop-capture/browserSession.ts";
import { checkSelectedCard, reopenSelectedCard } from "./desktop-capture/selectedCard.ts";
import { checkWebFrame, WEB_FRAME_FIXTURE, WEB_FRAME_FIXTURE_B } from "./desktop-capture/webFrame.ts";
import { buildCaptureApp, captureBuildIdentity, verifiedCaptureBuild } from "./desktop-capture/buildEvidence.ts";
import { compareCatalogPair, PIXEL_PAIRS, type PixelPair, type RegionWitnesses, type RoundTripStage } from "./desktop-capture/roundTripEvidence.ts";
import { hashTree } from "./desktopBuild.ts";

const ROOT = resolve(import.meta.dirname, "..");
const argv = process.argv.slice(2);
const opt = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const flag = (name: string) => argv.includes(`--${name}`);
const iterations = Number(opt("iterations") ?? 20);
const takes = Number(opt("takes") ?? 3);
const outDir = resolve(ROOT, opt("out") ?? ".factory/desktop-capture");
const fullPageCheck = flag("full-page");
const inspectorCheck = flag("inspector");
const qualification = flag("release-evidence");
const fidelityPage = flag("fidelity-page");
const fidelity = flag("fidelity") || fidelityPage;
const selectedCard = flag("selected-card") || fidelity;
const navigationCheck = flag("navigation");
const browserSessionCheck = flag("browser-session");
const webFrameCheck = flag("web-frame");
const focusedApp = fullPageCheck || inspectorCheck || navigationCheck || selectedCard || browserSessionCheck || webFrameCheck;
const runProbe = !focusedApp && !flag("app-only");
const runApp = !flag("probe-only");
if (focusedApp && !runApp) throw new Error("El escenario seleccionado necesita la app de escritorio");
if (browserSessionCheck && (fullPageCheck || inspectorCheck || navigationCheck || selectedCard || qualification)) {
  throw new Error("--browser-session se ejecuta por separado");
}
if (webFrameCheck && (fullPageCheck || inspectorCheck || navigationCheck || selectedCard || browserSessionCheck || qualification)) {
  throw new Error("--web-frame se ejecuta por separado");
}
if (!Number.isInteger(iterations) || iterations < 1 || iterations > 500 || !Number.isInteger(takes) || takes < 1 || takes > 50) {
  console.error("--iterations (1–500) y --takes (1–50) deben ser enteros.");
  process.exit(2);
}

const PORTS = { app: 4910, javSim: 4911, fixtureA: 4912, fixtureB: 4913, debug: 4914 } as const;
assertSafePorts(PORTS);
for (const [name, port] of Object.entries(PORTS)) {
  if (port < 4910 || port > 4919) {
    console.error(`${name} (${port}) fuera del bloque 4910–4919 de la fase 4.`);
    process.exit(2);
  }
}

const require = createRequire(import.meta.url);
const ELECTRON = require("electron") as unknown as string;
if (typeof ELECTRON !== "string" || !existsSync(ELECTRON)) {
  console.error("No encuentro el binario de Electron (node_modules/electron). Ejecuta npm install.");
  process.exit(2);
}
const ELECTRON_VERSION = (JSON.parse(await readFile(join(ROOT, "node_modules/electron/package.json"), "utf8")) as { version: string }).version;

const CANARY_PAGE = "CANARIO-066";
const CANARY_TOKEN = `CANARIO-TOKEN-${process.pid}-F4T8`;
const interruption = new AbortController();
const { signal } = interruption;
let interruptCode: 130 | 143 | undefined;
function interrupt(name: "SIGINT" | "SIGTERM"): void {
  if (signal.aborted) return;
  interruptCode = name === "SIGINT" ? 130 : 143;
  const reason = new Error(`Captura de escritorio interrumpida (${name})`);
  console.error(reason.message);
  interruption.abort(reason);
}
process.on("SIGINT", interrupt);
process.on("SIGTERM", interrupt);

function expectedInterruption(error: unknown): boolean {
  return signal.aborted && (error === signal.reason || (error instanceof Error && error.cause === signal.reason));
}

// ── Utilidades ────────────────────────────────────────────────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, fn: () => Promise<T | undefined | null | false> | T | undefined | null | false, ms = 15_000, every = 25): Promise<T> {
  const end = Date.now() + ms;
  let last: unknown;
  while (Date.now() < end) {
    signal.throwIfAborted();
    try {
      const v = await fn();
      signal.throwIfAborted();
      if (v) return v;
    } catch (err) {
      last = err;
    }
    await delay(every, undefined, { signal });
  }
  throw new Error(`tiempo agotado: ${what}${last ? ` (${last instanceof Error ? last.message : String(last)})` : ""}`);
}

const portFree = (port: number) =>
  new Promise<boolean>((r) => {
    const s = createNetServer();
    s.once("error", () => r(false));
    s.listen(port, "127.0.0.1", () => s.close(() => r(true)));
  });

interface Check {
  part: "sonda" | "app";
  name: string;
  ok: boolean;
  detail: string;
}
const checks: Check[] = [];
const appCheck = (name: string, ok: boolean, detail = "") => {
  checks.push({ part: "app", name, ok, detail });
  console.log(`${ok ? "ok  " : "FALLA"} [app] ${name}${detail ? ` · ${detail}` : ""}`);
};

// ── Servidores locales ────────────────────────────────────────────────────────────────────────────────────────

const PNG_1PX = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const FIXTURE_FILES = new Set(["estado-vivo.html", "dialogo.html", "tabla.html", "browser-import.html", "inspector.html", "full-page.html", "m4-partial.html"]);
const hits = { jav: 0, local: 0, fixture: 0 };
let browserSessionDocuments = 0;
let webFrameDocuments = 0;

const html = (body: string, title = "Sonda") => `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;

let slowPageReleased = false;
let releaseNavigation = () => {};
function fixtureHandler(origin: string, otherOrigin: string) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", origin);
    hits.fixture += 1;
    if (url.searchParams.get("from") === "local") hits.local += 1;
    const send = (status: number, type: string, body: string | Buffer, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": type, "cache-control": "no-store", ...headers });
      res.end(body);
    };
    const path = url.pathname;
    if (browserSessionCheck && browserSessionFixture(path, req.headers.cookie, res)) {
      if (path === SESSION_PAGE) browserSessionDocuments++;
      return;
    }
    if (navigationCheck && path === "/m2-slow.html") {
      if (!slowPageReleased) await new Promise<void>(resolve => { releaseNavigation = resolve; res.once("close", resolve); });
      if (!res.destroyed) send(200, "text/html", html("<h1>Lista</h1>"));
      return;
    }
    if (navigationCheck && path === "/m2-events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
      res.write(": conexión abierta\n\n");
      return;
    }
    if (navigationCheck && path === "/m2-shell.html") return send(200, "text/html", html('<style>body,main{display:contents}</style><main></main><script>window.feed = new EventSource("/m2-events")</script>'));
    if (navigationCheck && path === "/m2-vector.html") return send(200, "text/html", html('<svg width="120" height="80" viewBox="0 0 120 80"><path fill="red" d="M0 0h120v80H0z"/></svg>'));
    if (navigationCheck && path === "/m2-entry") { res.writeHead(302, { location: "/m2-shell.html" }); res.end(); return; }
    if (navigationCheck && path === "/m2-app.html") return send(200, "text/html", html('<style>body{display:contents}</style><h1>Catálogo</h1><img src="/m2-missing.png" width="80" height="40">'));
    if (webFrameCheck && path === "/web-frame.html") {
      webFrameDocuments++;
      return send(200, "text/html; charset=utf-8", WEB_FRAME_FIXTURE);
    }
    if (webFrameCheck && (path === "/web-frame-b.html" || path === "/web-frame-b/ruta")) return send(200, "text/html; charset=utf-8", WEB_FRAME_FIXTURE_B);
    if (path === "/__hits") return send(200, "application/json", JSON.stringify(hits));
    if (path === "/probe.html")
      return send(200, "text/html; charset=utf-8", html(`<h1>Sonda ${CANARY_PAGE}</h1><p id="t">Texto de prueba</p><img src="/pixel.png" width="8" height="8" alt="x"><iframe src="${otherOrigin}/frame.html" width="300" height="80"></iframe>`));
    if (path === "/frame.html") return send(200, "text/html; charset=utf-8", html(`<p>IFRAME-066 de otro sitio</p>`));
    if (path === "/landing.html" || path === "/opened.html") return send(200, "text/html; charset=utf-8", html(`<p>${path}</p>`));
    if (path === "/cookie.html") return send(200, "text/html; charset=utf-8", html("<p>cookie</p>"), { "set-cookie": "jav_srv=1; Max-Age=3600; Path=/" });
    if (path === "/ok.txt") return send(200, "text/plain", "OK");
    if (path === "/m5-icon.svg") return send(200, "image/svg+xml", '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" viewBox="0 0 20 20"><defs><path id="mark" d="M2 10L8 16L18 3H14L8 11L5 8Z"/></defs><use xlink:href="#mark" fill="#226644"/></svg>');
    if (path === "/pixel.png") return send(200, "image/png", PNG_1PX);
    if (path === "/download.bin") return send(200, "application/octet-stream", Buffer.alloc(64, 1), { "content-disposition": 'attachment; filename="x.bin"' });
    if (path === "/redirect") {
      const to = url.searchParams.get("to") ?? "/ok.txt";
      res.writeHead(302, { location: to, "cache-control": "no-store" });
      return res.end();
    }
    if (path === "/fonts/inter.woff2" || path === "/fonts/propia.woff2") return send(200, "font/woff2", await readFile(FIXTURE_INTER_FILE));
    const name = path.slice(1);
    if (FIXTURE_FILES.has(name)) return send(200, "text/html; charset=utf-8", await readFile(join(FIXTURE_ROOT, name)));
    send(404, "text/plain", "no");
  };
}

async function listen(server: Server, port: number): Promise<void> {
  await new Promise<void>((r, j) => {
    server.once("error", j);
    server.listen(port, "127.0.0.1", () => r());
  });
}

const servers: Server[] = [];
async function startServers(): Promise<void> {
  const a = `http://127.0.0.1:${PORTS.fixtureA}`;
  const b = `http://localhost:${PORTS.fixtureB}`;
  const sa = createServer((req, res) => void fixtureHandler(a, b)(req, res).catch(() => res.destroy()));
  const wss = new WebSocketServer({ noServer: true });
  sa.on("upgrade", (req, socket, head) => {
    if (req.url !== "/sock") return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => ws.close());
  });
  const sb = createServer((req, res) => void fixtureHandler(b, a)(req, res).catch(() => res.destroy()));
  // Jav simulado: cuenta todo (HTTP y `upgrade`) y no responde nada útil.
  const jav = createServer((_req, res) => {
    hits.jav += 1;
    res.writeHead(200, { "content-type": "application/json" });
    res.end('{"app":"Jav Design (simulado)"}');
  });
  jav.on("upgrade", (_req, socket) => {
    hits.jav += 1;
    socket.destroy();
  });
  for (const [s, p] of [[sa, PORTS.fixtureA], [sb, PORTS.fixtureB], [jav, PORTS.javSim]] as const) {
    signal.throwIfAborted();
    await listen(s, p);
    servers.push(s);
  }
}

// ── CDP mínimo (depuración remota de la app) ──────────────────────────────────────────────────────────────────

interface Target {
  id: string;
  type: string;
  url: string;
  webSocketDebuggerUrl: string;
}
class Cdp {
  private next = 1;
  private pending = new Map<number, (v: { result?: unknown; error?: { message: string } }) => void>();
  private constructor(private ws: WebSocket) {
    ws.on("message", (raw) => {
      const msg = JSON.parse(String(raw)) as { id?: number; result?: unknown; error?: { message: string } };
      if (msg.id) {
        this.pending.get(msg.id)?.(msg);
        this.pending.delete(msg.id);
      }
    });
    ws.on("error", () => this.close());
    ws.once("close", () => {
      for (const reply of this.pending.values()) reply({ error: { message: "Canal CDP cerrado" } });
      this.pending.clear();
    });
  }
  static async open(url: string): Promise<Cdp> {
    signal.throwIfAborted();
    const ws = new WebSocket(url, { perMessageDeflate: false });
    const cdp = new Cdp(ws);
    const abort = addAbortListener(signal, () => cdp.close());
    ws.once("close", () => abort[Symbol.dispose]());
    try {
      await once(ws, "open", { signal });
      return cdp;
    } catch (error) {
      cdp.close();
      throw error;
    }
  }
  async send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    signal.throwIfAborted();
    if (this.ws.readyState !== WebSocket.OPEN) throw new Error("Canal CDP cerrado");
    const id = this.next++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((r, j) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        j(new Error(`${method}: sin respuesta`));
      }, 30_000);
      this.pending.set(id, (m) => {
        clearTimeout(timer);
        if (m.error) j(new Error(`${method}: ${m.error.message}`));
        else r(m.result as T);
      });
    });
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
  close(): void {
    this.ws.terminate();
  }
}
const targets = async (): Promise<Target[]> => (await (await fetch(`http://127.0.0.1:${PORTS.debug}/json/list`, { signal })).json()) as Target[];

// ── Procesos ──────────────────────────────────────────────────────────────────────────────────────────────────

function alive(pid: number | undefined | null): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
function killGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (!child.pid) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // Ya terminado.
    }
  }
}
function processClosed(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    child.on("error", (error) => console.error(error.message));
    child.once("close", () => resolve());
  });
}

async function waitForClose(closed: Promise<void>, ms: number, cancel?: AbortSignal): Promise<boolean> {
  const timer = new AbortController();
  const stop = cancel ? AbortSignal.any([cancel, timer.signal]) : timer.signal;
  try {
    return await Promise.race([closed.then(() => true), delay(ms, false, { signal: stop })]);
  } finally {
    timer.abort();
  }
}

function baseEnv(tmp: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  for (const key of Object.keys(env)) if (/CAPTURE_TOKEN/i.test(key)) delete env[key];
  env.TMPDIR = tmp;
  return env;
}

// ── Parte 1: sonda ────────────────────────────────────────────────────────────────────────────────────────────

async function probe(tmp: string): Promise<{ report: ProbeReport | null; wallMs: number; exit: number | null }> {
  const dir = join(tmp, "probe");
  const folder = join(dir, "carpeta");
  await mkdir(join(folder, "sub"), { recursive: true });
  await writeFile(join(dir, "secret.txt"), "SECRETO fuera de la carpeta");
  await writeFile(join(folder, "index.html"), html(`<h1>Carpeta local ${CANARY_PAGE}</h1>`));
  await writeFile(join(folder, "ok.txt"), "OK-LOCAL");
  await writeFile(join(folder, "sub", "nota.txt"), "nota");
  await symlink(join(dir, "secret.txt"), join(folder, "escape.txt"));
  await symlink(join(folder, "ok.txt"), join(folder, "inner.txt"));
  for (const d of ["userData", "downloads"]) await mkdir(join(dir, d), { recursive: true });
  const bundle = join(dir, "probe.cjs");
  await build({
    entryPoints: [join(ROOT, "scripts", "desktop-capture", "probe.ts")],
    outfile: bundle,
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    external: ["electron"],
    logLevel: "warning",
  });
  const cfg: ProbeConfig = {
    fixtureA: `http://127.0.0.1:${PORTS.fixtureA}`,
    fixtureB: `http://localhost:${PORTS.fixtureB}`,
    javPort: PORTS.javSim,
    folder,
    userData: join(dir, "userData"),
    downloads: join(dir, "downloads"),
    outFile: join(dir, "probe-report.json"),
    hitsUrl: `http://127.0.0.1:${PORTS.fixtureA}/__hits`,
  };
  const cfgFile = join(dir, "probe.json");
  await writeFile(cfgFile, JSON.stringify(cfg), { mode: 0o600 });
  signal.throwIfAborted();
  const started = performance.now();
  const child = spawn(ELECTRON, [bundle, "--use-mock-keychain"], {
    env: { ...baseEnv(tmp), JAV_CAPTURE_PROBE: cfgFile },
    stdio: ["ignore", "inherit", "inherit"],
    detached: true,
  });
  const closed = processClosed(child);
  try {
    if (!(await waitForClose(closed, 150_000, signal))) console.error("La sonda no terminó en 150 s: se cierra.");
  } finally {
    if (child.exitCode === null && child.signalCode === null && child.pid) {
      killGroup(child, "SIGKILL");
      assert.ok(await waitForClose(closed, 5000), "La sonda de Electron no cerró");
    }
  }
  signal.throwIfAborted();
  const wallMs = Math.round(performance.now() - started);
  let report: ProbeReport | null;
  try {
    report = JSON.parse(await readFile(cfg.outFile, "utf8")) as ProbeReport;
  } catch {
    report = null;
  }
  return { report, wallMs, exit: child.exitCode };
}

// ── Parte 2: app real ─────────────────────────────────────────────────────────────────────────────────────────

/** Envuelve el WebSocket del editor (`/ws`) para mandar por él y anotar lo que llega de `capture:*`. */
const WS_HOOK = `(() => {
  if (window.__f4) return;
  const Native = window.WebSocket;
  window.__f4 = { ws: null, msgs: [], downloads: [] };
  const fetchNative = window.fetch.bind(window);
  window.fetch = async (...args) => {
    const response = await fetchNative(...args);
    if (typeof args[0] === "string" && args[0].startsWith("/api/export?")) {
      const query = new URL(args[0], location.href).searchParams;
      if (query.get("format") === "site") window.__f4.downloads.push({
        node: query.get("node"), docId: query.get("docId"), requestedRevision: query.get("revision"),
        revision: response.headers.get("X-Jav-Revision"), status: response.status,
      });
    }
    return response;
  };
  window.WebSocket = class extends Native {
    constructor(url, protocols) {
      super(url, protocols);
      try {
        if (new URL(String(url), location.href).pathname === "/ws") {
          window.__f4.ws = this;
          this.addEventListener("message", (e) => {
            try {
              const m = JSON.parse(e.data);
              // Documento y página que muestra el editor (#15): \`capture:take\` los manda como esperados.
              if (m && (m.type === "doc" || m.type === "page") && typeof m.id === "string" && typeof m.page === "string") window.__f4.shown = { expectedDocId: m.id, expectedPageId: m.page };
              if (m && typeof m.type === "string" && (m.type.startsWith("capture:") || m.type === "doc:confirmed")) window.__f4.msgs.push({ at: performance.now(), m });
            } catch {}
          });
        }
      } catch {}
    }
  };
})();`;

interface Received {
  at: number;
  m: Record<string, unknown> & { type: string };
}

type StageRecorder = (stage: RoundTripStage, evidence?: unknown) => void;
async function app(tmp: string, metrics: Record<string, unknown>, buildId: string, stage: StageRecorder): Promise<void> {
  const dir = join(tmp, "app");
  const dirs = Object.fromEntries(["docs", "userData", "private", "fonts", "skills", "models"].map((d) => [d, join(dir, d)])) as Record<
    "docs" | "userData" | "private" | "fonts" | "skills" | "models",
    string
  >;
  for (const d of Object.values(dirs)) await mkdir(d, { recursive: true });
  const downloads = join(dir, "downloads");
  if (selectedCard) {
    await mkdir(downloads);
    const file = "a".repeat(32) + ".woff2";
    await mkdir(join(dirs.fonts, "css"));
    await mkdir(join(dirs.fonts, "files"));
    await writeFile(join(dirs.fonts, "files", file), await readFile(FIXTURE_INTER_FILE));
    await writeFile(join(dirs.fonts, "css", "inter.css"), `@font-face { font-family: "Inter"; font-weight: 100 900; font-style: normal; src: url(/api/fonts/google/files/${file}) format("woff2"); }`);
  }
  // Solo el servidor hijo de este arnés arranca con la barrera de pruebas.
  const nodeBin = join(dir, "bin");
  if (navigationCheck) {
    await mkdir(nodeBin);
    const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
    const shim = `#!/bin/sh\nif [ "$3" = ${quote(join(ROOT, "src/server/main.ts"))} ]; then\n  exec ${quote(process.execPath)} --import tsx ${quote(join(ROOT, "scripts/desktop-capture/commitBarrier.ts"))}\nfi\nexec ${quote(process.execPath)} "$@"\n`;
    await writeFile(join(nodeBin, "node"), shim, { mode: 0o700 });
  }
  const startupFile = join(dir, "startup.json");
  const origin = `http://127.0.0.1:${PORTS.app}`;
  const env: NodeJS.ProcessEnv = {
    ...baseEnv(tmp),
    ...(navigationCheck ? { PATH: nodeBin + ":" + process.env.PATH } : {}),
    ...(selectedCard ? { JAV_ALLOW_DEBUG: "1", JAV_SMOKE_DOWNLOAD_DIR: downloads } : {}),
    JAV_PORT: String(PORTS.app),
    JAV_REUSE: "0",
    JAV_DOCS_DIR: dirs.docs,
    JAV_USER_DATA_DIR: dirs.userData,
    JAV_PRIVATE_DIR: dirs.private,
    JAV_FONTS_CACHE_DIR: dirs.fonts,
    JAV_FONTS_OFFLINE: "1",
    JAV_SKILLS_DIR: dirs.skills,
    JAV_MODELS_DIR: dirs.models,
    JAV_STARTUP_REPORT: startupFile,
    JAV_SPAWN: "0",
    // Control: un token en el entorno del escritorio que nunca debe llegar al del servidor (`childServerEnv`).
    JAV_CAPTURE_TOKEN: CANARY_TOKEN,
  };
  let output = "";
  signal.throwIfAborted();
  const launched = performance.now();
  // El comparador lee RGB sin aplicar perfiles ICC. Usa el mismo espacio que el PNG del editor.
  const child = spawn(ELECTRON, [ROOT, `--remote-debugging-port=${PORTS.debug}`, "--use-mock-keychain", ...(selectedCard ? ["--force-color-profile=srgb"] : [])], {
    cwd: ROOT,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  const appClosed = processClosed(child);
  child.stdout?.on("data", (d) => (output += String(d)));
  child.stderr?.on("data", (d) => (output += String(d)));
  let serverPid: number | null = null;
  let editor: Cdp | null = null;
  let page: Cdp | null = null;
  try {
    const startup = await until(
      "renderer del editor cargado",
      async () => {
        const r = JSON.parse(await readFile(startupFile, "utf8")) as DesktopStartup;
        if (r.phase === "failed") throw new Error(`arranque fallido: ${JSON.stringify(r)}`);
        return r.phase === "renderer-loaded" ? r : null;
      },
      60_000,
      50,
    );
    assert.equal(startup.buildId, buildId, "El main de Electron cargó un build distinto");
    assert.equal(startup.desktopPid, child.pid);
    serverPid = startup.serverPid;
    metrics.runtimeIdentity = { buildId: startup.buildId, serverPid, desktopPid: startup.desktopPid, port: startup.port, server: "development-source" };
    metrics.appStartMs = Math.round(performance.now() - launched);
    appCheck("la app arranca con su servidor aislado en el puerto pedido", startup.port === PORTS.app && serverPid !== null, `servidor ${serverPid} · ${metrics.appStartMs} ms`);

    // ── Token: por IPC, nunca por el entorno ──
    const bridgeAt = performance.now();
    await until("puente de captura conectado", () => output.includes("puente:conectado"), 20_000, 25);
    metrics.bridgeConnectAfterRendererMs = Math.round(performance.now() - bridgeAt);
    const psServer = execFileSync("ps", ["eww", "-o", "command=", "-p", String(serverPid)], { encoding: "utf8" });
    const psDesktop = execFileSync("ps", ["eww", "-o", "command=", "-p", String(child.pid)], { encoding: "utf8" });
    appCheck("control: ps eww enseña el entorno del escritorio (canario visible ahí)", psDesktop.includes(CANARY_TOKEN));
    appCheck("token ausente de ps eww del servidor (ni el canario ni ninguna variable *CAPTURE_TOKEN*)", psServer.length > 0 && !psServer.includes(CANARY_TOKEN) && !/CAPTURE_TOKEN/i.test(psServer), `${psServer.length} caracteres leídos`);
    const tryBridge = async (headers: Record<string, string>) => {
      signal.throwIfAborted();
      return new Promise<string>((r) => {
        const ws = new WebSocket(`ws://127.0.0.1:${PORTS.app}/desktop-capture`, { headers, handshakeTimeout: 3000 });
        ws.on("open", () => {
          ws.terminate();
          r("open");
        });
        ws.on("unexpected-response", (_q, res) => {
          r(String(res.statusCode));
          ws.terminate();
        });
        ws.on("error", () => r("error"));
      });
    };
    const noToken = await tryBridge({});
    const badToken = await tryBridge({ "x-jav-capture-token": "A".repeat(43) });
    const withOrigin = await tryBridge({ "x-jav-capture-token": "A".repeat(43), origin });
    appCheck("/desktop-capture: sin token 401, token malo 401, con Origin 403", noToken === "401" && badToken === "401" && withOrigin === "403", `${noToken} · ${badToken} · ${withOrigin}`);
    appCheck("el puente sigue conectado tras los intentos ajenos", !/puente:(conectar|rechaz)/.test(output.split("puente:conectado").slice(1).join("")));

    // ── Editor por CDP: el socket del renderer nativo ──
    metrics.appBrowser = ((await (await fetch(`http://127.0.0.1:${PORTS.debug}/json/version`, { signal })).json()) as { Browser?: string }).Browser ?? null;
    const editorTarget = await until("ventana del editor por CDP", async () => (await targets()).find((t) => t.type === "page" && t.url.startsWith(`${origin}/`)));
    editor = await Cdp.open(editorTarget.webSocketDebuggerUrl);
    await editor.send("Page.enable");
    await editor.send("Runtime.enable");
    await editor.send("Page.addScriptToEvaluateOnNewDocument", { source: WS_HOOK });
    if (focusedApp) {
      const editorUrl = new URL(editorTarget.url);
      editorUrl.searchParams.set("view", "editor");
      await editor.send("Page.navigate", { url: editorUrl.href });
    } else await editor.send("Page.reload", { ignoreCache: false });
    await until("WS del editor envuelto y abierto", () => editor!.eval<boolean>("!!(window.__f4 && window.__f4.ws && window.__f4.ws.readyState === 1)").catch(() => false), 30_000, 100);
    appCheck("el WS del editor lleva el id del renderer nativo", await editor.eval<boolean>("new URL(window.__f4.ws.url).searchParams.has('nativeRenderer')"));
    const health = await fetch(origin + "/api/rpc", { method: "POST", headers: { "content-type": "application/json", "x-jav-client": "qa" },
      body: JSON.stringify({ method: "health", params: {} }), signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) });
    const live = (await health.json() as { result: { buildId: string; pid: number; desktopPid: number; nativeRendererConnected: boolean } }).result;
    assert.ok(health.ok && live?.nativeRendererConnected, "El servidor no confirmó el renderer nativo");
    assert.deepEqual([live.buildId, live.pid, live.desktopPid], [buildId, serverPid, child.pid]);
    let refN = 0;
    const ed = editor;
    const send = async (body: Record<string, unknown>): Promise<{ ref: string; sentAt: number }> => {
      // `capture:cancel` lleva el `ref` de lo que cancela.
      const ref = typeof body.ref === "string" ? body.ref : `f4t8-${++refN}`;
      // Una toma lleva el documento y la página que muestra el editor, como el editor real (#15).
      const shown = body.type === "capture:take" ? "...(window.__f4.shown ?? {}), " : "";
      const sentAt = await ed.eval<number>(`(() => { const t = performance.now(); window.__f4.ws.send(JSON.stringify({ ${shown}...${JSON.stringify({ ...body, ref })} })); return t; })()`);
      return { ref, sentAt };
    };
    const received = () => ed.eval<Received[]>("window.__f4.msgs");
    const reply = (type: string, ref: string, ms = 20_000) =>
      until(`${type} (${ref})`, async () => (await received()).find((x) => x.m.type === type && x.m.ref === ref), ms, 20);
    const lastState = async () => [...(await received())].reverse().find((x) => x.m.type === "capture:state")?.m;

    if (browserSessionCheck) {
      const url = `http://127.0.0.1:${PORTS.fixtureA}${SESSION_PAGE}`;
      await checkBrowserSession({
        editor: ed, url, until, send, reply, received, check: appCheck,
        documentRequests: () => browserSessionDocuments,
        async openPage() {
          const target = await until("pestaña del fixture de sesión", async () => (await targets()).find(t => t.type === "page" && t.url === url));
          const guest = await Cdp.open(target.webSocketDebuggerUrl);
          return { id: target.id, eval: guest.eval.bind(guest), close: () => guest.close() };
        },
        async capturedNodes(id) {
          const response = await fetch(origin + "/api/rpc", {
            method: "POST", headers: { "content-type": "application/json", "x-jav-client": "qa" },
            body: JSON.stringify({ method: "getNodes", params: { ids: [id], depth: 12 } }),
            signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
          });
          const body = await response.json() as { ok: boolean; result?: { nodes: JavNode[] }; error?: string };
          assert.ok(response.ok && body.ok && body.result, body.error ?? "No se encontraron las capas capturadas");
          return body.result.nodes;
        },
      });
      return;
    }
    if (webFrameCheck) {
      const url = `http://127.0.0.1:${PORTS.fixtureA}/web-frame.html`;
      metrics.webFrame = await checkWebFrame({
        editor: ed, url, out: outDir, until, check: appCheck, received, lastState,
        pageRequests: () => webFrameDocuments,
        async openGuest() {
          const target = await until("vista del frame web", async () => (await targets()).find(t => t.type === "page" && t.url.startsWith(`http://127.0.0.1:${PORTS.fixtureA}/web-frame`)));
          return Cdp.open(target.webSocketDebuggerUrl);
        },
        async nodes(ids) {
          const response = await fetch(origin + "/api/rpc", {
            method: "POST", headers: { "content-type": "application/json", "x-jav-client": "qa" },
            body: JSON.stringify({ method: "getNodes", params: { ids, depth: 0 } }),
            signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
          });
          const body = await response.json() as { ok: boolean; result?: { nodes: Record<string, unknown>[] } };
          return body.result?.nodes ?? [];
        },
        async rpc<T>(method: string, params: Record<string, unknown>) {
          const response = await fetch(origin + "/api/rpc", {
            method: "POST", headers: { "content-type": "application/json", "x-jav-client": "qa" },
            body: JSON.stringify({ method, params }),
            signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
          });
          const body = await response.json() as { ok: boolean; result?: T; error?: string };
          assert.ok(response.ok && body.ok, body.error ?? `${method} falló`);
          return body.result as T;
        },
      });
      return;
    }
    if (fullPageCheck) {
      const fullPageContext = {
        editor: ed, origin, fixture: `http://127.0.0.1:${PORTS.fixtureA}`, send, reply, lastState,
        async openPage(url: string) {
          const target = await until("catálogo de página completa", async () => (await targets()).find(t => t.url === url));
          return Cdp.open(target.webSocketDebuggerUrl);
        },
      };
      metrics.fullPage = await checkFullPage(fullPageContext);
      metrics.fullPageDecisionUI = await checkFullPageDecisionUI(fullPageContext, outDir);
      metrics.fullPagePartial = await checkFullPagePartial(fullPageContext);
      return;
    }
    if (inspectorCheck) {
      const url = `http://127.0.0.1:${PORTS.fixtureA}/inspector.html`;
      metrics.inspector = await checkInspector({
        editor: ed, url, send, reply, lastState,
        async openGuest() {
          const target = await until("fixture de inspección", async () => (await targets()).find(t => t.url === url));
          return Cdp.open(target.webSocketDebuggerUrl);
        },
      });
      return;
    }
    if (navigationCheck) {
      metrics.navigation = await checkNavigation({
        send, reply, lastState,
        async reconnect() {
          await ed.eval("window.__f4.previous = window.__f4.ws; window.__f4.ws.close(); true");
          await until("reconexión del editor", () => ed.eval<boolean>("window.__f4.ws !== window.__f4.previous && window.__f4.ws.readyState === WebSocket.OPEN"));
        },
        armCommit: () => writeFile(join(dirs.private, "capture.arm"), ""),
        waitCommit: () => until("barrera antes de aplicar", () => existsSync(join(dirs.private, "capture.entered"))),
        async releaseCommit() { await unlink(join(dirs.private, "capture.entered")); await writeFile(join(dirs.private, "capture.release"), ""); },
        fixture: `http://127.0.0.1:${PORTS.fixtureA}`, releaseNavigation: () => { slowPageReleased = true; releaseNavigation(); },
        async openPage(url) {
          const target = await until("vista del fixture", async () => (await targets()).find(t => t.url === url));
          return Cdp.open(target.webSocketDebuggerUrl);
        },
        async roots() {
          const r = await fetch(origin + "/api/rpc", { method: "POST", headers: { "content-type": "application/json", "x-jav-client": "qa" },
            body: JSON.stringify({ method: "getNodes", params: { depth: 0 } }) });
          const body = await r.json() as { result: { nodes: unknown[] } };
          return body.result.nodes.length;
        },
      });
      return;
    }
    if (selectedCard) {
      const url = `http://127.0.0.1:${PORTS.fixtureA}/browser-import.html${fidelityPage ? "?fidelity-page" : fidelity ? "?fidelity" : ""}`;
      metrics.selectedCard = await checkSelectedCard({
        editor: ed, origin, downloads, out: outDir, fullPage: fidelityPage, fidelity, stage, qualification,
        fontSheet: join(dirs.fonts, "css", "inter.css"), fixtureRequests: () => hits.fixture,
        async navigate() {
          const { ref } = await send({ type: "capture:navigate", url });
          if (!(await reply("capture:navigated", ref)).m.ok) throw new Error("No se abrió el catálogo");
        },
        async openGuest() {
          const target = await until("catálogo local", async () => (await targets()).find(t => t.url.split("#")[0] === url));
          if (!fidelityPage) await send({ type: "capture:viewRect", x: 80, y: 130, w: 540, h: 600 });
          return Cdp.open(target.webSocketDebuggerUrl);
        },
      });
      return;
    }

    // ── Abrir la vista integrada ──
    const opening = await send({ type: "capture:open" });
    const opened = await reply("capture:opened", opening.ref);
    metrics.openMs = Math.round(opened.at - opening.sentAt);
    appCheck("capture:open → vista integrada (sin aviso de Chrome con ventana)", opened.m.ok === true && opened.m.notice === undefined, JSON.stringify(opened.m));
    const st = await until("capture:state open + embedded", async () => {
      const s = await lastState();
      return s && s.state === "open" && s.embedded === true && s.source === "desktop" ? s : null;
    });
    appCheck("capture:state: source desktop, embedded true", st.embedded === true);
    await send({ type: "capture:viewRect", x: 300, y: 60, w: 900, h: 700 });

    // ── Navegar a un fixture ──
    const fixtureUrl = `http://127.0.0.1:${PORTS.fixtureA}/estado-vivo.html`;
    const nav = await send({ type: "capture:navigate", url: fixtureUrl });
    const navd = await reply("capture:navigated", nav.ref);
    await until("estado con la URL del fixture", async () => {
      const s = await lastState();
      return s && typeof s.url === "string" && s.url.endsWith("/estado-vivo.html") && s.canBack === true;
    });
    const navDone = (await received()).filter((x) => x.m.type === "capture:state" && typeof x.m.url === "string" && String(x.m.url).endsWith("/estado-vivo.html"))[0]!;
    metrics.navigateToStateMs = Math.round(navDone.at - nav.sentAt);
    appCheck("capture:navigate a un fixture loopback", navd.m.ok === true, JSON.stringify(navd.m));
    const viewTarget = await until("vista de captura por CDP", async () => (await targets()).find((t) => t.type === "page" && t.url === fixtureUrl));
    page = await Cdp.open(viewTarget.webSocketDebuggerUrl);
    await page.send("Runtime.enable");
    const pg = page;
    await until("fixture listo", () => pg.eval<boolean>("document.readyState === 'complete'"), 10_000, 50);

    // ── viewRect → setBounds (dos saltos) ──
    const samples: number[] = [];
    for (let i = 0; i <= iterations; i++) {
      const w = i % 2 === 0 ? 880 : 900;
      const h = i % 2 === 0 ? 680 : 700;
      await pg.eval("(window.__f4r = new Promise((r) => addEventListener('resize', () => r(innerWidth + 'x' + innerHeight), { once: true })), true)");
      const t0 = performance.now();
      await ed.eval(`(window.__f4.ws.send(${JSON.stringify(JSON.stringify({ type: "capture:viewRect", x: 300, y: 60, w, h }))}), true)`);
      const size = await Promise.race([pg.eval<string>("window.__f4r"), sleep(2000).then(() => "timeout")]);
      const ms = performance.now() - t0;
      if (size === "timeout") throw new Error(`viewRect ${i}: la vista no cambió de tamaño`);
      if (i > 0) samples.push(ms); // La primera es calentamiento.
      await sleep(60);
    }
    const rect = summarize(samples);
    metrics.viewRectToResize = rect;
    appCheck(`viewRect → setBounds visible en la página: p50 ≤ 33 ms (${iterations} iteraciones)`, rect.p50 <= 33, `p50 ${rect.p50} · p95 ${rect.p95} · máx ${rect.max} ms`);
    const zoom = await ed.eval<number>("window.devicePixelRatio");
    const inner = await pg.eval<string>("innerWidth + 'x' + innerHeight");
    // «Escritorio» con «Ajustar» por defecto: el ancho lógico es 1440 y el alto llena el panel a esa escala.
    const fitted = [[900, 700], [880, 680]].map(([w, h]) => `1440x${Math.round(h! / (w! / 1440))}`);
    appCheck("la vista se ajusta al rectángulo con el ancho de escritorio", fitted.includes(inner), `${inner}, esperaba ${fitted.join(" o ")} (dpr editor ${zoom})`);

    const waitCapturable = (after = -1) => until("vista capturable", async () => {
      const r = parseCaptureReadiness((await lastState())?.readiness);
      return r && r.generation > after && r.usable && (r.phase === "ready" || r.phase === "partial");
    });
    await waitCapturable();

    // ── Capturas ──
    const doTake = async (region: string) => {
      const t = await send({ type: "capture:take", region, delayMs: 0, componentize: false });
      const done = await reply("capture:done", t.ref, 30_000);
      return { done: done.m, ms: Math.round(done.at - t.sentAt) };
    };
    const takeMs: number[] = [];
    let nodes = 0;
    let leaked = false;
    let lastViewportId: string | null = null;
    for (let i = 0; i < takes; i++) {
      const r = await doTake("viewport");
      if (r.done.ok !== true) {
        appCheck(`capture:take visible #${i + 1}`, false, JSON.stringify(r.done));
        break;
      }
      takeMs.push(r.ms);
      lastViewportId = typeof r.done.id === "string" ? r.done.id : null;
      nodes = Number(r.done.nodes ?? 0);
      if (JSON.stringify(r.done).includes(CANARY_PAGE)) leaked = true;
    }
    metrics.takeViewport = summarize(takeMs);
    // Escala del árbol capturado: ninguna capa debería salirse del marco (en px CSS). En una pantalla con
    // devicePixelRatio 2 un árbol en px de dispositivo se ve como capas del doble de su tamaño.
    if (lastViewportId) {
      const res = await fetch(`${origin}/api/rpc`, { method: "POST", headers: { "content-type": "application/json", "x-jav-client": "check-desktop-capture" }, body: JSON.stringify({ method: "getNodes", params: { ids: [lastViewportId], depth: 12 } }) });
      const body = (await res.json()) as { ok: boolean; result?: { nodes: Record<string, unknown>[] } };
      type N = { x?: number; y?: number; width?: number | string; height?: number | string; children?: N[]; type?: string; name?: string };
      const frame = body.result?.nodes?.[0] as N | undefined;
      let maxRight = 0;
      let widest = 0;
      const walk = (n: N, ox: number, oy: number) => {
        for (const c of n.children ?? []) {
          const x = ox + (typeof c.x === "number" ? c.x : 0);
          const w = typeof c.width === "number" ? c.width : 0;
          maxRight = Math.max(maxRight, x + w);
          widest = Math.max(widest, w);
          walk(c, x, oy + (typeof c.y === "number" ? c.y : 0));
        }
      };
      if (frame) walk(frame, 0, 0);
      const fw = typeof frame?.width === "number" ? frame.width : NaN;
      const dpr = await pg.eval<number>("devicePixelRatio");
      const brief = (n: N, d: number): unknown => ({ t: n.type, x: n.x, y: n.y, w: n.width, h: n.height, ...(d > 0 && n.children?.length ? { c: n.children.slice(0, 6).map((k) => brief(k, d - 1)) } : {}) });
      metrics.viewportTreeScale = { frameWidth: fw, widestChild: widest, maxRight, viewDevicePixelRatio: dpr, tree: frame ? brief(frame, 3) : null,
        dom: await pg.eval("(() => { const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; }; return { scroll: [scrollX, scrollY], docH: document.documentElement.scrollHeight, top: r('.top'), main: r('main'), h1: r('h1'), panel: r('.panel') }; })()") };

    }
    appCheck(`capture:take «Lo visible» con la vista integrada (${takeMs.length}/${takes})`, takeMs.length === takes && nodes > 10, `nodos ${nodes} · p50 ${summarize(takeMs).p50} ms`);
    const pageTake = await doTake("page");
    metrics.takePageMs = pageTake.ms;
    metrics.takePage = pageTake.done;
    appCheck("capture:take «Página entera»", pageTake.done.ok === true && Number(pageTake.done.height) > 700, `alto ${pageTake.done.height} · ${pageTake.ms} ms`);
    // Unidades del árbol: el alto de «Página entera» es el del documento en px CSS (en una pantalla con
    // devicePixelRatio 2, un árbol en px de dispositivo sale del doble).
    const docH = await pg.eval<number>("document.documentElement.scrollHeight");
    const viewDpr = await pg.eval<number>("devicePixelRatio");
    appCheck("«Página entera» en px CSS: alto = scrollHeight del documento (±2 px)", Math.abs(Number(pageTake.done.height) - docH) <= 2, `captura ${pageTake.done.height} · documento ${docH} · devicePixelRatio de la vista ${viewDpr}`);
    const keys = Object.keys(pageTake.done).filter((k) => k !== "type" && k !== "ref" && k !== "ok").sort().join(",");
    appCheck("capture:done: solo las claves del resumen y sin canario", !leaked && !JSON.stringify(pageTake.done).includes(CANARY_PAGE), keys);

    // ── «Elegir elemento» con un clic real por CDP (el overlay de inspección del depurador lo recibe) ──
    /** Elige lo que haya bajo el centro de `selector` y captura «Elemento». */
    const pickAndTake = async (selector: string) => {
      const pick = await send({ type: "capture:pick" });
      // El primero de `selector` que se vea entero en la vista (el fixture se desplaza solo: estado vivo).
      const box = await pg.eval<{ x: number; y: number; w: number; h: number } | null>(
        `(() => { for (const e of document.querySelectorAll(${JSON.stringify(selector)})) { const r = e.getBoundingClientRect(); if (r.width < 8 || r.height < 8 || r.top < 10 || r.left < 10 || r.bottom > innerHeight - 10 || r.right > innerWidth - 10) continue; return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + Math.min(r.height / 2, 12)), w: r.width, h: r.height }; } return null; })()`,
      );
      if (!box) throw new Error(`sin ${selector} en el fixture`);
      await until("candidato visible antes de fijarlo", async () => {
        await page!.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y });
        const inspection = (await lastState())?.inspection as {locked?: boolean; activeKey?: string} | undefined;
        return inspection?.locked === false && !!inspection.activeKey;
      });
      await page!.send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 });
      await page!.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 });
      const picked = await reply("capture:picked", pick.ref, 8000).catch(() => null);
      if (!picked) await send({ type: "capture:cancel", ref: pick.ref });
      const label = String(picked?.m.label ?? "");
      const take = picked?.m.ok === true ? await doTake("element") : null;
      return { selector, box, picked: picked?.m ?? null, label, take: take?.done ?? null, ms: take?.ms ?? null };
    };
    const sizeOf = (label: string) => /(\d+)×(\d+)$/.exec(label)?.slice(1).map(Number) ?? [NaN, NaN];
    // Elemento normal: se cierra antes el diálogo modal del fixture (si no, el clic cae en la capa superior).
    await pg.eval("(document.querySelector('dialog[open]')?.close(), true)");
    await waitCapturable();
    const normal = await pickAndTake("main h2, main li, main b, main h1");
    metrics.pickNormal = normal;
    appCheck("«Elegir elemento»: clic → capture:picked con solo la etiqueta y el tamaño", normal.picked?.ok === true && /^[a-z0-9-]{1,32} · \d+×\d+$/.test(normal.label) && !normal.label.includes(CANARY_PAGE), JSON.stringify(normal.picked));
    const [lw, lh] = sizeOf(normal.label);
    appCheck(
      "capture:take «Elemento» tras elegir: misma caja que la etiqueta (±2 px)",
      normal.take?.ok === true && Math.abs(Number(normal.take.width) - lw!) <= 2 && Math.abs(Number(normal.take.height) - lh!) <= 2,
      `etiqueta ${normal.label} · captura ${normal.take?.width}×${normal.take?.height} · ${normal.ms} ms`,
    );
    metrics.takeElementMs = normal.ms;
    // Capa superior (`<dialog>` modal): se mide y se informa (no forma parte del contrato de la fase 4).
    await pg.eval("(document.querySelector('dialog')?.showModal(), true)");
    const inDialog = await pickAndTake("dialog p");
    const dialog = await pickAndTake("dialog footer");
    metrics.pickTopLayer = { inDialog, dialog };
    await pg.eval("(document.querySelector('dialog[open]')?.close(), true)");

    // ── Puertos de Jav: navegación y peticiones de la página ──
    const javNav = await send({ type: "capture:navigate", url: `${origin}/` });
    const javNavd = await reply("capture:navigated", javNav.ref);
    appCheck("capture:navigate al origen del editor rechazado (blocked jav)", javNavd.m.ok === false && javNavd.m.blocked === "jav", JSON.stringify(javNavd.m));
    const fromPage = await pg.eval<Record<string, string>>(`(async () => {
      const f = async (u) => { const c = new AbortController(); const t = setTimeout(() => c.abort(), 5000);
        try { const r = await fetch(u, { mode: "no-cors", cache: "no-store", signal: c.signal }); return "status:" + r.status + ":" + r.type; } catch (e) { return "error:" + e.name; } finally { clearTimeout(t); } };
      const w = (u) => new Promise((res) => { let s; try { s = new WebSocket(u); } catch (e) { return res("throw:" + e.name); }
        const t = setTimeout(() => { try { s.close(); } catch {} res("timeout"); }, 5000);
        s.onopen = () => { clearTimeout(t); s.close(); res("open"); }; s.onerror = () => { clearTimeout(t); res("error"); }; });
      return {
        control: await f(${JSON.stringify(`http://127.0.0.1:${PORTS.fixtureA}/ok.txt?c=app`)}),
        health: await f(${JSON.stringify(`${origin}/api/health`)}),
        healthLocalhost: await f(${JSON.stringify(`http://localhost:${PORTS.app}/api/health`)}),
        ws: await w(${JSON.stringify(`ws://127.0.0.1:${PORTS.app}/ws`)}),
        bridge: await w(${JSON.stringify(`ws://127.0.0.1:${PORTS.app}/desktop-capture`)}),
        linkLocal: await f("http://169.254.169.254/latest/meta-data/"),
        linkLocalWs: await w("ws://169.254.169.254/"),
      };
    })()`);
    appCheck("control: la página pide a su fixture", fromPage.control === "status:200:basic", fromPage.control);
    appCheck(
      "la vista no abre el servidor de Jav (http, localhost, /ws, /desktop-capture) ni link-local",
      ["health", "healthLocalhost", "linkLocal"].every((k) => String(fromPage[k]).startsWith("error:")) && ["ws", "bridge", "linkLocalWs"].every((k) => fromPage[k] === "error"),
      JSON.stringify(fromPage),
    );
    appCheck("el puente sigue conectado tras el intento de la página", !output.split("puente:conectado").slice(1).join("").includes("puente:conectar"));

    // La navegación bloqueada deja la barra en error. Recuperar la página antes de probar su emulación.
    const beforeRecovery = parseCaptureReadiness((await lastState())?.readiness)?.generation ?? -1;
    const valid = await send({ type: "capture:navigate", url: fixtureUrl });
    assert.equal((await reply("capture:navigated", valid.ref)).m.ok, true);
    await waitCapturable(beforeRecovery);
    // ── Dispositivo ──
    const dev = await send({ type: "capture:device", device: "tablet" });
    const devd = await reply("capture:deviceChanged", dev.ref);
    // Panel más ancho que el dispositivo: «Ajustar» usa el del panel, sin franja vacía a los lados.
    const tabletWidth = await until("viewport de tablet", async () => ([880, 900].includes(await pg.eval<number>("innerWidth")) ? true : null), 5000).catch(() => null);
    appCheck("capture:device tablet en un panel más ancho → ancho del panel", devd.m.ok === true && tabletWidth === true, `${JSON.stringify(devd.m)} · ${await pg.eval<number>("innerWidth")}`);
    await reply("capture:deviceChanged", (await send({ type: "capture:device", device: "desktop" })).ref);

    // ── «Cerrar sesión y borrar datos» de punta a punta ──
    await pg.eval(`(async () => { document.cookie = "jav_app=1; max-age=3600; path=/"; localStorage.setItem("jav_app", "1"); return true; })()`);
    appCheck("control: cookie puesta en la vista", (await pg.eval<string>("document.cookie")).includes("jav_app=1"));
    page.close();
    page = null;
    const clear = await send({ type: "capture:clearData" });
    const cleared = await reply("capture:cleared", clear.ref, 20_000);
    metrics.clearDataMs = Math.round(cleared.at - clear.sentAt);
    appCheck("capture:clearData → capture:cleared ok", cleared.m.ok === true, JSON.stringify(cleared.m));
    const reopen = await send({ type: "capture:open" });
    await reply("capture:opened", reopen.ref);
    await until("vista reabierta", async () => {
      const s = await lastState();
      return s && s.state === "open" && s.embedded === true;
    });
    const nav2 = await send({ type: "capture:navigate", url: fixtureUrl });
    await reply("capture:navigated", nav2.ref);
    const view2 = await until("vista reabierta por CDP", async () => (await targets()).find((t) => t.type === "page" && t.url === fixtureUrl));
    page = await Cdp.open(view2.webSocketDebuggerUrl);
    await page.send("Runtime.enable");
    const pg2 = page;
    await until("fixture listo tras borrar", () => pg2.eval<boolean>("document.readyState === 'complete'"), 10_000, 50);
    const after = await pg2.eval<string>(`document.cookie + "|" + localStorage.getItem("jav_app")`);
    appCheck("tras borrar: sin cookie ni localStorage en la vista integrada", after === "|null", after);

    const close = await send({ type: "capture:close" });
    const closed = await reply("capture:closed", close.ref);
    appCheck("capture:close", closed.m.ok === true);
    appCheck("el canario de la página no sale por la salida de la app ni del servidor", !output.includes(CANARY_PAGE));
  } finally {
    page?.close();
    editor?.close();
    // Cierre como el de la persona: SIGTERM al proceso principal → `before-quit` cierra el servidor.
    try {
      child.kill("SIGTERM");
    } catch {
      // Ya terminado.
    }
    // `close` espera también las tuberías heredadas del servidor, aun si su PID todavía no fue publicado.
    const clean = await waitForClose(appClosed, 15_000);
    if (!clean && !serverPid) {
      // El recibo puede haberse publicado después de cancelar la espera del renderer.
      const receipt = await readFile(startupFile, "utf8").then(raw => JSON.parse(raw) as DesktopStartup).catch(() => null);
      if (receipt?.buildId === buildId && receipt.desktopPid === child.pid && receipt.port === PORTS.app &&
          receipt.serverPid !== null && Number.isSafeInteger(receipt.serverPid) && receipt.serverPid > 1) serverPid = receipt.serverPid;
    }
    if (!clean) killGroup(child, "SIGKILL");
    if (serverPid && alive(serverPid)) {
      await sleep(1000);
      if (alive(serverPid)) {
        try {
          process.kill(-serverPid, "SIGKILL");
        } catch {
          // Ya terminado.
        }
      }
    }
    const closed = clean || await waitForClose(appClosed, 5000);
    metrics.closure = { desktopPid: child.pid, appExited: clean && !alive(child.pid), serverPid, serverExited: !!serverPid && !alive(serverPid) };
    appCheck("la app se cierra con SIGTERM y no deja el servidor vivo", clean && !(serverPid && alive(serverPid)));
    metrics.appOutputChars = output.length;
    await writeFile(join(outDir, "app-output.log"), output.replaceAll(CANARY_TOKEN, "<canario-token>"), { mode: 0o600 }).catch(() => {});
    assert.ok(closed, "Los procesos de escritorio no cerraron sus tuberías");
  }
}

// ── Principal ─────────────────────────────────────────────────────────────────────────────────────────────────

async function main(): Promise<number> {
  await mkdir(outDir, { recursive: true });
  await rm(join(outDir, "report.json"), { force: true });
  const metrics: Record<string, unknown> = {};
  const checkpoints: Partial<Record<RoundTripStage, unknown>> = {};
  const comparisons: Partial<Record<PixelPair, Awaited<ReturnType<typeof compareCatalogPair>>>> = {};
  const errors: { stage: string; message: string }[] = [];
  let currentStage = "setup";
  let probeReport: ProbeReport | null = null;
  let tmp: string | undefined;
  const record: StageRecorder = (stage, evidence) => {
    currentStage = stage;
    if (evidence !== undefined) checkpoints[stage] = evidence;
    writeFileSync(join(outDir, "round-trip-progress.json"), JSON.stringify({ currentStage, checkpoints }, null, 2) + "\n", { mode: 0o600 });
  };
  const failure = (stage: string, err: unknown) => {
    const message = err instanceof Error ? err.stack ?? err.message : String(err);
    errors.push({ stage, message });
    console.error(`[${stage}] ${message}`);
  };
  let identity: ReturnType<typeof captureBuildIdentity> | undefined;
  const fixturePath = join(FIXTURE_ROOT);
  const fixturesAtStart = hashTree(fixturePath);
  const fontSha256 = hashTree(FIXTURE_INTER_FILE);
  try {
    for (const [name, port] of Object.entries(PORTS)) {
      signal.throwIfAborted();
      if (!(await portFree(port))) throw new Error(`El puerto ${port} (${name}) está ocupado.`);
    }
    currentStage = "build";
    if (runApp) {
      const t = performance.now();
      identity = flag("skip-build")
        ? (qualification ? verifiedCaptureBuild(ROOT) : captureBuildIdentity(ROOT))
        : buildCaptureApp(ROOT);
      metrics.buildMs = Math.round(performance.now() - t);
    }
    currentStage = "startup";
    signal.throwIfAborted();
    tmp = await mkdtemp(join(tmpdir(), "jav-desktop-capture-"));
    await startServers();
    if (runProbe) {
      const p = await probe(tmp);
      probeReport = p.report;
      metrics.probeWallMs = p.wallMs;
      if (!p.report) checks.push({ part: "sonda", name: "la sonda escribe su informe", ok: false, detail: `salida ${p.exit}` });
      else {
        for (const c of p.report.checks) checks.push({ part: "sonda", ...c });
        if (p.report.error) checks.push({ part: "sonda", name: "la sonda termina sin error", ok: false, detail: p.report.error });
        Object.assign(metrics, Object.fromEntries(Object.entries(p.report.metrics).map(([k, v]) => [`probe.${k}`, v])));
      }
    }
    if (runApp) {
      currentStage = webFrameCheck ? "web-frame" : browserSessionCheck ? "browser-session" : inspectorCheck ? "inspector" : navigationCheck ? "navigation" : fullPageCheck ? "full-page" : "native-app";
      await app(tmp, metrics, identity!.manifest.buildId, record);
    }
  } catch (error) {
    if (!expectedInterruption(error)) failure(currentStage, error);
  } finally {
    try {
      const closures = await Promise.allSettled(servers.map((server) => new Promise<void>((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
        server.closeAllConnections();
      })));
      for (const closure of closures) if (closure.status === "rejected") failure("cleanup", closure.reason);
      if (tmp) await rm(tmp, { recursive: true, force: true });
    } catch (error) {
      failure("cleanup", error);
    }
  }
  if (interruptCode) return interruptCode;
  if (selectedCard && checkpoints.download && !errors.some(error => error.stage === "cleanup")) {
    try {
      record("offline");
      const ports = [PORTS.app, PORTS.fixtureA, PORTS.fixtureB];
      const closed = await Promise.all(ports.map(portFree));
      signal.throwIfAborted();
      assert.ok(closed.every(Boolean), "Los servidores deben estar cerrados antes de abrir el archivo");
      const closure = metrics.closure as { appExited?: boolean; serverExited?: boolean } | undefined;
      assert.ok(closure?.appExited && closure.serverExited, "Los procesos del escritorio y del servidor deben haber cerrado");
      const source = checkpoints.source as { width: number; height: number };
      const offline = { ...(await reopenSelectedCard(outDir, fidelity, fidelityPage, { width: source.width, height: source.height }, signal)),
        closure: { ...closure, portsClosedBeforeOpen: ports } };
      signal.throwIfAborted();
      record("offline", offline);
      metrics.roundTrip = offline;
    } catch (error) {
      if (!expectedInterruption(error)) failure("offline", error);
    }
  }
  if (interruptCode) return interruptCode;
  if (selectedCard) {
    for (const pair of Object.keys(PIXEL_PAIRS) as PixelPair[]) {
      if (interruptCode) return interruptCode;
      const ready = pair === "sourceToCanvas" ? checkpoints.source && checkpoints["canvas-before"] : checkpoints["canvas-edited"] && checkpoints.offline;
      if (!ready) continue;
      try {
        const reference = checkpoints[pair === "sourceToCanvas" ? "source" : "canvas-edited"] as { witnesses: RegionWitnesses };
        const comparison = await compareCatalogPair(outDir, pair, fidelityPage, fidelity, reference.witnesses);
        comparisons[pair] = comparison;
        for (const error of comparison.failures) failure(pair, error);
      } catch (error) { failure(pair, error); }
    }
    if (metrics.roundTrip) Object.assign(metrics.roundTrip, comparisons);
  }
  try {
    if (identity) assert.deepEqual(captureBuildIdentity(ROOT).manifest, identity.manifest, "El build cambió durante la prueba");
    assert.equal(hashTree(fixturePath), fixturesAtStart, "El fixture cambió durante la prueba");
    assert.equal(hashTree(FIXTURE_INTER_FILE), fontSha256, "La fuente del fixture cambió durante la prueba");
  } catch (error) { failure("provenance", error); }

  const failed = checks.filter((c) => !c.ok);
  const fatal = errors[0]?.message ?? null;
  const out = {
    script: "check-desktop-capture",
    electron: ELECTRON_VERSION,
    chrome: probeReport?.chrome ?? (typeof metrics.appBrowser === "string" ? metrics.appBrowser : null),
    environment: environment(),
    iterations,
    takes,
    ports: PORTS,
    metrics,
    provenance: { build: identity ?? null, fixturesSha256: fixturesAtStart, fontSha256, electronBinarySha256: hashTree(ELECTRON) },
    checkpoints, comparisons, errors,
    checks,
    failed: failed.length,
    fatal,
    probe: probeReport ? { requests: probeReport.requests, permissions: probeReport.permissions, logs: probeReport.logs } : null,
  };
  await writeFile(join(outDir, "report.json"), `${JSON.stringify(out, null, 2)}\n`, { mode: 0o600 });
  console.log(`\n${checks.length - failed.length}/${checks.length} comprobaciones · Electron ${ELECTRON_VERSION} (${probeReport?.chrome ? `Chromium ${probeReport.chrome}` : String(metrics.appBrowser ?? "?")})`);
  for (const f of failed) console.log(`  FALLA [${f.part}] ${f.name}${f.detail ? ` · ${f.detail}` : ""}`);
  const rect = metrics.viewRectToResize as Summary | undefined;
  if (rect) console.log(`viewRect → setBounds: p50 ${rect.p50} ms · p95 ${rect.p95} ms (n=${rect.n})`);
  console.log(`Informe: ${join(outDir, "report.json")}`);
  if (fatal) return 1;
  return failed.length ? 1 : 0;
}

const code = await main();
process.exit(interruptCode ?? code);
