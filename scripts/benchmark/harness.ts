/**
 * Servidor y Chrome aislados para benchmark y QA headless: documentos, perfil y `JAV_PRIVATE_DIR` temporales,
 * puertos libres y el editor compilado de `dist` (o de `JAV_DIST_DIR`). Nada toca documentos reales.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { access, mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { JavDocument } from "../../src/core/model/types.ts";
import { findChrome } from "./chrome.ts";

export const ROOT = resolve(import.meta.dirname, "../..");
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((r) => server.close(() => r()));
  return port;
}

export async function until<T>(read: () => Promise<T>, timeoutMs = 60_000, stepMs = 50): Promise<NonNullable<T>> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const result = await read().catch(() => null);
    if (result) return result;
    await sleep(stepMs);
  }
  throw new Error("harness: tiempo de espera agotado");
}

// CDP: respuestas y eventos sin tipar (JSON externo).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

export interface Page {
  send(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<Json>;
  evaluate<T = Json>(expression: string, timeoutMs?: number): Promise<T>;
  errors: string[];
  console: string[];
}

export interface Session {
  runtime: SessionRuntime;
  port: number;
  /** Puerto CDP del navegador o de la app: permite abrir una segunda conexión para `Tracing`. */
  debugPort?: number;
  docsDir: string;
  page: Page;
  rpc(method: string, params?: Record<string, unknown>): Promise<Json>;
  /** Navega al editor y espera a que pinte el mundo y el árbol de capas. Devuelve ms desde la navegación. */
  open(initScript?: string): Promise<number>;
  close(): Promise<void>;
}

export interface SessionRuntime {
  kind: "chrome" | "electron";
  executable: string;
  editorDir: string;
  packaged: boolean;
  version: string;
  platform: string;
  arch: string;
  binaryArchitectures?: string[];
  viewport?: { width: number; height: number; devicePixelRatio: number };
  processIds?: { app: number; server: number };
}

export interface SessionOptions {
  docs: Record<string, JavDocument>;
  distDir?: string;
  width?: number;
  height?: number;
  /** Puerto fijo del servidor (y `port + 1` para CDP); sin él, puertos libres al azar. Compruébalo con `safePorts`. */
  port?: number;
  /** Checkout desde el que se arranca `src/server/main.ts` (A/B contra otra rama); por defecto, este repo. */
  serverRoot?: string;
  /** Bootstrap de fixtures que instrumentan el servidor de pruebas. */
  serverEntry?: string;
  serverEnv?: NodeJS.ProcessEnv;
  /** Descarga fuentes de Google (solo para juzgar diseños de agentes reales; los bancos van sin red). */
  onlineFonts?: boolean;
}

export async function startSession(opts: SessionOptions): Promise<Session> {
  if (process.env.JAV_BENCH_DESKTOP) {
    const { startDesktopSession } = await import("./desktopSession.ts");
    return startDesktopSession(opts, process.env.JAV_BENCH_DESKTOP);
  }
  const distDir = resolve(opts.distDir ?? join(ROOT, "dist"));
  await access(join(distDir, "index.html")).catch(() => { throw new Error(`harness: falta el editor compilado en ${distDir}`); });
  const tmp = await mkdtemp(join(tmpdir(), "jav-bench-"));
  const children: ChildProcess[] = [];
  let ws: WebSocket | undefined;
  let closing: Promise<void> | null = null;
  // Ctrl+C o una señal de parada a mitad de corrida: se limpia (servidor, Chrome, temporales) antes de salir con
  // 130/143, para no dejar Chrome con depuración remota abierto ni perfiles en /tmp. Una sola limpieza en curso.
  const onSignal = (signal: NodeJS.Signals) => {
    void close().finally(() => process.exit(signal === "SIGINT" ? 130 : 143));
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  const close = (): Promise<void> => (closing ??= closeOnce());
  const closeOnce = async () => {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    ws?.close();
    // Cada hijo es líder de su grupo: se mata el grupo entero (Chrome deja renderers huérfanos si no).
    const killGroup = (child: ChildProcess, signal: NodeJS.Signals) => {
      try {
        if (child.pid) process.kill(-child.pid, signal);
      } catch {
        child.kill(signal);
      }
    };
    for (const child of children.reverse()) {
      const exit = child.exitCode === null ? new Promise((r) => child.once("exit", r)) : Promise.resolve();
      killGroup(child, "SIGTERM");
      await Promise.race([exit, sleep(2000)]);
      killGroup(child, "SIGKILL");
    }
    await rm(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  };
  try {
    const port = opts.port ?? await freePort();
    const debugPort = opts.port ? opts.port + 1 : await freePort();
    const docsDir = join(tmp, "documents");
    await mkdir(docsDir);
    for (const [id, doc] of Object.entries(opts.docs)) await writeFile(join(docsDir, `${id}.jav`), JSON.stringify(doc));
    const env: NodeJS.ProcessEnv = {
      ...(opts.serverEnv ?? process.env), JAV_PORT: String(port), JAV_DOCS_DIR: docsDir, JAV_PRIVATE_DIR: join(tmp, "private"),
      JAV_FONTS_OFFLINE: opts.onlineFonts ? "0" : "1", JAV_FONTS_CACHE_DIR: join(tmp, "fonts"), JAV_SPAWN: "0", JAV_WEB_IMPORT: "0",
    };
    env.JAV_DIST_DIR = distDir;
    children.push(spawn(process.execPath, ["--import", "tsx", opts.serverEntry ?? "src/server/main.ts"], { cwd: resolve(opts.serverRoot ?? ROOT), env, stdio: "ignore", detached: process.platform !== "win32" }));
    await until(async () => (await fetch(`http://127.0.0.1:${port}/api/health`)).ok, 30_000, 100);
    const executable = findChrome();
    children.push(spawn(executable, [
      "--headless=new", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${join(tmp, "chrome")}`,
      `--window-size=${opts.width ?? 1440},${opts.height ?? 900}`, "--no-first-run", "--no-default-browser-check",
      "--disable-extensions", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "about:blank",
    ], { stdio: "ignore", detached: process.platform !== "win32" }));
    const target = await until(async () => {
      const list = (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
      return list.find((t) => t.type === "page");
    }, 30_000, 100);
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    ws = socket;
    await new Promise((r, j) => { socket.onopen = r; socket.onerror = j; });
    let seq = 0;
    const waiting = new Map<number, (value: Json) => void>();
    const errors: string[] = [];
    const consoleLines: string[] = [];
    socket.onmessage = (event) => {
      const m = JSON.parse(String(event.data));
      if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); }
      if (m.method === "Runtime.exceptionThrown") errors.push(JSON.stringify(m.params.exceptionDetails?.exception?.description ?? m.params).slice(0, 2000));
      if (m.method === "Runtime.consoleAPICalled" && (m.params.type === "error" || m.params.type === "warning")) {
        consoleLines.push(`${m.params.type}: ${m.params.args?.map((a: Json) => a.value ?? a.description).join(" ")}`.slice(0, 500));
      }
    };
    const send = async (method: string, params: Record<string, unknown> = {}, timeoutMs = 120_000) => {
      const id = ++seq;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const result = await new Promise<Json>((ok, fail) => {
        timer = setTimeout(() => { waiting.delete(id); fail(new Error(`CDP timeout: ${method}`)); }, timeoutMs);
        waiting.set(id, ok);
        socket.send(JSON.stringify({ id, method, params }));
      }).finally(() => clearTimeout(timer));
      if (result.error) throw new Error(JSON.stringify(result.error));
      return result.result;
    };
    const evaluate = async <T,>(expression: string, timeoutMs?: number): Promise<T> => {
      const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, timeoutMs);
      if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails).slice(0, 2000));
      return result.result.value as T;
    };
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Performance.enable");
    const page: Page = { send, evaluate, errors, console: consoleLines };
    const rpc = async (method: string, params: Record<string, unknown> = {}) => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rpc`, {
        method: "POST", headers: { "content-type": "application/json", "x-jav-client": "benchmark" }, body: JSON.stringify({ method, params }),
      });
      const body = (await res.json()) as { ok: boolean; result?: Json; error?: string };
      if (!body.ok) throw new Error(body.error ?? `rpc ${method} falló`);
      return body.result;
    };
    const open = async (initScript?: string) => {
      if (initScript) await send("Page.addScriptToEvaluateOnNewDocument", { source: initScript });
      await send("Page.navigate", { url: `http://127.0.0.1:${port}/?view=editor` });
      return until(() => evaluate<number | null>(`(() => {
        const world = document.querySelector('[data-jav-world]');
        return world && world.children.length > 0 && document.querySelector('[role="treeitem"]') ? performance.now() : null;
      })()`), 180_000, 25);
    };
    const runtime: SessionRuntime = { kind: "chrome", executable, editorDir: distDir, packaged: false,
      version: await evaluate<string>("navigator.userAgent"), platform: process.platform, arch: process.arch,
      viewport: await evaluate("({width:innerWidth,height:innerHeight,devicePixelRatio})") };
    return { runtime, port, debugPort, docsDir, page, rpc, open, close };
  } catch (err) {
    await close();
    throw err;
  }
}

export function median(values: number[]): number {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export function stats(values: number[]): { median: number; min: number; max: number; n: number } {
  const ok = values.filter(Number.isFinite);
  return { median: median(ok), min: Math.min(...ok), max: Math.max(...ok), n: ok.length };
}
