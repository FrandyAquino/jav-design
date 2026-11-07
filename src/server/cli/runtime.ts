// Runtime aislado de `jav` (Sprint 7 · R4): un servidor de Jav propio (el `main.ts` de siempre, desde las fuentes con
// tsx o empaquetado) en un puerto libre de loopback, con documentos, ajustes privados, fuentes, modelos y skills en
// una carpeta temporal 0700. Nunca se conecta a un servidor que ya estuviera escuchando: solo acepta el que responde
// en `/api/health` con el `JAV_INSTANCE_ID` aleatorio que le pasó al lanzarlo.
import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { JAV_FIXED_PORTS } from "../../core/web/urlPolicy.ts";
import { CliError } from "./errors.ts";

declare const __JAV_CLI_BUNDLE__: boolean | undefined;

export interface RuntimeLayout {
  kind: "source" | "bundle";
  command: string;
  args: string[];
  /** Editor compilado (`index.html`). */
  dist: string;
  /** MCP empaquetado (solo `bundle`); en `source` el servidor lanza `mcp.ts` con tsx. */
  mcpBundle?: string;
}

/** Dónde está el servidor: el paquete de `scripts/build-cli.ts` (junto a `jav.mjs`) o las fuentes del repositorio. */
export function runtimeLayout(): RuntimeLayout {
  if (typeof __JAV_CLI_BUNDLE__ !== "undefined" && __JAV_CLI_BUNDLE__) {
    const dir = dirname(fileURLToPath(import.meta.url));
    return {
      kind: "bundle",
      command: process.execPath,
      args: [join(dir, "server", "server.mjs")],
      dist: join(dir, "editor"),
      mcpBundle: join(dir, "server", "mcp.mjs"),
    };
  }
  const root = fileURLToPath(new URL("../../..", import.meta.url));
  return {
    kind: "source",
    command: process.execPath,
    args: ["--import", import.meta.resolve("tsx"), join(root, "src", "server", "main.ts")],
    dist: join(root, "dist"),
  };
}

export function assertLayout(layout: RuntimeLayout): void {
  const server = layout.kind === "bundle" ? layout.args[0]! : layout.args[2]!;
  if (!existsSync(server)) throw new CliError("runtime", `no encontré el servidor de Jav (${layout.kind})`);
  if (layout.mcpBundle && !existsSync(layout.mcpBundle)) throw new CliError("runtime", "no encontré el MCP empaquetado");
  if (!existsSync(join(layout.dist, "index.html"))) {
    throw new CliError("runtime", layout.kind === "source" ? "falta el editor compilado (dist/index.html): ejecuta npm run build" : "falta el editor empaquetado junto al CLI");
  }
}

export interface IsolatedDirs {
  root: string;
  docs: string;
  privateDir: string;
  fonts: string;
  models: string;
  skills: string;
}

/**
 * Entorno del servidor aislado. Del padre se quita TODO `JAV_*` (documentos, puertos, sandbox, claves de assets…),
 * `NODE_OPTIONS` (nada se inyecta en el servidor) y `ELECTRON_RUN_AS_NODE`. Se conservan PATH, HOME y el resto: los
 * CLI de agentes necesitan su sesión (`~/.claude`, `~/.codex`, `ANTHROPIC_API_KEY`/`OPENAI_API_KEY`), que el runner
 * ya filtra (`agentProcessEnv`). Importar webs, generar assets y lanzar grupos quedan apagados.
 */
export function serverEnv(parent: NodeJS.ProcessEnv, o: { port: number; instance: string; dirs: IsolatedDirs; layout: RuntimeLayout; offlineFonts: boolean }): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(parent)) {
    if (v === undefined || k.startsWith("JAV_") || k === "NODE_OPTIONS" || k === "ELECTRON_RUN_AS_NODE") continue;
    env[k] = v;
  }
  Object.assign(env, {
    JAV_PORT: String(o.port),
    JAV_INSTANCE_ID: o.instance,
    JAV_DOCS_DIR: o.dirs.docs,
    JAV_PRIVATE_DIR: o.dirs.privateDir,
    JAV_FONTS_CACHE_DIR: o.dirs.fonts,
    JAV_MODELS_DIR: o.dirs.models,
    JAV_SKILLS_DIR: o.dirs.skills,
    JAV_DIST_DIR: o.layout.dist,
    JAV_WEB_IMPORT: "0",
    JAV_ASSETS: "0",
    JAV_SPAWN: "0",
  });
  if (o.layout.mcpBundle) env.JAV_MCP_BUNDLE = o.layout.mcpBundle;
  if (o.offlineFonts) env.JAV_FONTS_OFFLINE = "1";
  return env;
}

const RESERVED = new Set([...JAV_FIXED_PORTS]);

/** Puerto libre de 127.0.0.1 que no sea uno de los fijos de Jav. El servidor puede perderlo entretanto: se reintenta. */
export async function freePort(): Promise<number> {
  for (let i = 0; i < 20; i++) {
    const port = await new Promise<number>((resolve, reject) => {
      const s = createServer();
      s.once("error", reject);
      s.listen(0, "127.0.0.1", () => {
        const a = s.address();
        const p = a && typeof a === "object" ? a.port : 0;
        s.close(() => resolve(p));
      });
    });
    if (port > 1024 && !RESERVED.has(port)) return port;
  }
  throw new CliError("runtime", "no encontré un puerto libre en 127.0.0.1");
}

export interface ServerProcess {
  port: number;
  instance: string;
  pid: number;
  origin: string;
  /** Últimas líneas del servidor (diagnóstico; nunca el entorno). */
  tail(): string;
  /** Parada ordenada (SIGTERM: detiene agentes y guarda) y, si no basta, el grupo entero. Idempotente. */
  stop(): Promise<{ exited: boolean; forced: boolean }>;
}

/** Mata el árbol de un proceso: el grupo en POSIX (`detached`), `taskkill /T` en Windows. */
export function killTree(child: ChildProcess, signal: NodeJS.Signals = "SIGKILL"): void {
  if (child.pid === undefined) return;
  if (process.platform === "win32") {
    try {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => {});
    } catch {
      /* ya no existe */
    }
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      /* ya no existe */
    }
  }
}

export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function health(port: number): Promise<{ instance: string | null } | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return null;
    const body = (await res.json()) as { app?: unknown; instance?: unknown };
    if (body.app !== "Jav Design") return { instance: null };
    return { instance: typeof body.instance === "string" ? body.instance : null };
  } catch {
    return null;
  }
}

export interface StartOptions {
  layout: RuntimeLayout;
  parentEnv: NodeJS.ProcessEnv;
  dirs: IsolatedDirs;
  offlineFonts: boolean;
  /** Tiempo máximo por intento. */
  bootMs?: number;
  attempts?: number;
  signal: AbortSignal;
  log: (m: string) => void;
}

export async function startServer(o: StartOptions): Promise<ServerProcess> {
  const attempts = o.attempts ?? 3;
  let last = "";
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (o.signal.aborted) throw o.signal.reason;
    const port = await freePort();
    const instance = `jav-cli-${randomUUID()}`;
    const env = serverEnv(o.parentEnv, { port, instance, dirs: o.dirs, layout: o.layout, offlineFonts: o.offlineFonts });
    const child = spawn(o.layout.command, o.layout.args, {
      cwd: o.dirs.root,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
      windowsHide: true,
    });
    let tail = "";
    const keep = (chunk: Buffer) => {
      tail = (tail + chunk.toString("utf8")).slice(-8000);
    };
    child.stdout?.on("data", keep);
    child.stderr?.on("data", keep);
    let exited = child.exitCode !== null;
    const exitedP = new Promise<void>((r) => {
      child.once("exit", () => ((exited = true), r()));
      child.once("error", () => ((exited = true), r()));
    });
    const proc: ServerProcess = {
      port,
      instance,
      pid: child.pid ?? -1,
      origin: `http://127.0.0.1:${port}`,
      tail: () => tail,
      stop: once(async () => {
        if (exited) {
          killTree(child);
          return { exited: true, forced: false };
        }
        // POSIX: SIGTERM al líder; main.ts para a los agentes (sus grupos), cierra Chrome de importación y guarda.
        // Windows no tiene señales ordenadas: el árbol entero con taskkill.
        if (process.platform === "win32") killTree(child);
        else child.kill("SIGTERM");
        await Promise.race([exitedP, sleep(8000)]);
        const forced = !exited;
        // Restos del grupo (o el líder si no paró a tiempo).
        killTree(child);
        await Promise.race([exitedP, sleep(2000)]);
        return { exited, forced };
      }),
    };
    const deadline = Date.now() + (o.bootMs ?? 45_000);
    let outcome: "ok" | "conflict" | "dead" | "timeout" | "aborted" = "timeout";
    while (Date.now() < deadline) {
      if (o.signal.aborted) {
        outcome = "aborted";
        break;
      }
      if (exited) {
        outcome = /ya está en uso|EADDRINUSE/.test(tail) ? "conflict" : "dead";
        break;
      }
      const h = await health(port);
      if (h && h.instance === instance) {
        outcome = "ok";
        break;
      }
      if (h && h.instance !== instance) {
        // Otro proceso tiene ese puerto: nunca se usa; se para el nuestro y se prueba otro.
        outcome = "conflict";
        break;
      }
      await sleep(150);
    }
    if (outcome === "ok") {
      o.log(`servidor aislado en ${proc.origin} (pid ${proc.pid}, intento ${attempt})`);
      return proc;
    }
    await proc.stop();
    if (outcome === "aborted") throw o.signal.reason;
    if (outcome === "conflict") {
      o.log(`el puerto ${port} estaba ocupado; reintento`);
      last = `puerto ${port} ocupado`;
      continue;
    }
    last = outcome === "dead" ? `el servidor salió al arrancar: ${lastLines(tail)}` : "el servidor no respondió a tiempo";
    break;
  }
  throw new CliError("runtime", `no se pudo arrancar el servidor aislado (${last})`);
}

const lastLines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-3)
    .join(" | ")
    .slice(0, 500);

export function once<T>(fn: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | null = null;
  return () => (p ??= fn());
}
