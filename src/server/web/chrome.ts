// Chrome del sistema para importar webs (spec 025 · D1, D5, S8). Se lanza con un perfil temporal nuevo, sin
// cuentas ni extensiones, hablando CDP solo por pipe (descriptores 3 y 4: nunca un puerto que otro proceso local
// pudiera usar), con el entorno mínimo y un proxy sumidero propio para que nada salga a la red por su cuenta.
import { type ChildProcess, spawn } from "node:child_process";
import { statSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { type Server, type Socket, createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, isAbsolute, join, posix, win32 } from "node:path";
import type { Readable, Writable } from "node:stream";

export const CHROME_MISSING_MESSAGE =
  "No encontré Google Chrome. Instálalo o indica la ruta del ejecutable con la variable CHROME_PATH al arrancar Jav.";

type Env = Readonly<Record<string, string | undefined>>;

/** ¿Existe y es un archivo regular? (sigue enlaces: los ejecutables de Homebrew/Linux suelen serlo). */
export function isRegularFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * Ruta del ejecutable de Chrome (o Chromium/Edge/Brave por `CHROME_PATH`). `CHROME_PATH` sale del entorno
 * **del servidor** y solo vale si es absoluta y es un archivo; si no, rutas conocidas de la plataforma.
 * `null` = no hay navegador (`chromeMissing`).
 */
export function findChrome(env: Env, platform: NodeJS.Platform, exists: (path: string) => boolean = isRegularFile): string | null {
  const own = env.CHROME_PATH?.trim();
  const abs = platform === "win32" ? win32.isAbsolute : platform === "darwin" || platform === "linux" ? posix.isAbsolute : isAbsolute;
  if (own && abs(own) && !/[\0\r\n]/.test(own) && exists(own)) return own;
  for (const candidate of knownPaths(env, platform)) if (exists(candidate)) return candidate;
  return null;
}

function knownPaths(env: Env, platform: NodeJS.Platform): string[] {
  if (platform === "darwin") {
    const apps = ["/Applications"];
    if (env.HOME && posix.isAbsolute(env.HOME)) apps.push(posix.join(env.HOME, "Applications"));
    return apps.flatMap((dir) => [
      posix.join(dir, "Google Chrome.app/Contents/MacOS/Google Chrome"),
      posix.join(dir, "Chromium.app/Contents/MacOS/Chromium"),
    ]);
  }
  if (platform === "win32") {
    const roots = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter(
      (r): r is string => typeof r === "string" && win32.isAbsolute(r),
    );
    return roots.map((r) => win32.join(r, "Google", "Chrome", "Application", "chrome.exe"));
  }
  const dirs = (env.PATH ?? "").split(delimiter).filter((d) => posix.isAbsolute(d));
  const names = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"];
  return names.flatMap((name) => dirs.map((d) => posix.join(d, name)));
}

export interface WindowSize {
  width: number;
  height: number;
}

/**
 * Argumentos fijos (D5). Nada del usuario: la URL se navega por CDP. Nunca `--no-sandbox`,
 * `--remote-debugging-port`, `--remote-allow-origins` ni `--disable-web-security`.
 */
export function chromeArgs(profile: string, sinkPort: number, size: WindowSize): string[] {
  const w = Math.round(size.width), h = Math.round(size.height);
  return [
    "--headless=new",
    "--remote-debugging-pipe",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-component-extensions-with-background-pages",
    "--disable-sync",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-default-apps",
    "--disable-domain-reliability",
    "--disable-client-side-phishing-detection",
    "--disable-breakpad",
    "--no-pings",
    "--mute-audio",
    "--hide-scrollbars",
    "--deny-permission-prompts",
    "--use-mock-keychain",
    "--password-store=basic",
    "--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication,InterestFeedContentSuggestions",
    `--proxy-server=http://127.0.0.1:${sinkPort}`,
    // Quita la excepción implícita de localhost: tampoco hay atajo a puertos locales sin pasar por el sumidero.
    "--proxy-bypass-list=<-loopback>",
    // Chrome no resuelve DNS por su cuenta (sería un canal de salida por consultas).
    "--host-resolver-rules=MAP * ~NOTFOUND",
    "--dns-prefetch-disable",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    `--window-size=${w},${h}`,
    "about:blank",
  ];
}

/** Entorno mínimo: nada de `ANTHROPIC_*`, tokens ni variables de Jav llega al navegador. */
export function chromeEnv(profile: string, platform: NodeJS.Platform, base: Env): Record<string, string> {
  const env: Record<string, string> = {
    HOME: profile,
    TMPDIR: join(profile, "tmp"),
    LANG: "es_ES.UTF-8",
    PATH: base.PATH ?? (platform === "win32" ? "" : "/usr/bin:/bin"),
  };
  if (platform === "win32") {
    if (base.SystemRoot) env.SystemRoot = base.SystemRoot;
    env.LOCALAPPDATA = profile;
    env.TEMP = env.TMP = join(profile, "tmp");
  }
  return env;
}

/** Proxy sumidero: acepta y cierra al instante. Cuenta los intentos (lo que se escapó de la interceptación). */
export interface Sink {
  port: number;
  hits(): number;
  close(): Promise<void>;
}

export function startSink(): Promise<Sink> {
  return new Promise((resolve, reject) => {
    let hits = 0;
    const sockets = new Set<Socket>();
    const server: Server = createServer((socket) => {
      hits += 1;
      sockets.add(socket);
      socket.on("error", () => {});
      socket.destroy();
      sockets.delete(socket);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address !== "object") return reject(new Error("sumidero sin puerto"));
      resolve({
        port: address.port,
        hits: () => hits,
        close: () =>
          new Promise<void>((done) => {
            for (const s of sockets) s.destroy();
            server.close(() => done());
          }),
      });
    });
  });
}

export interface LaunchOptions {
  chromePath: string;
  size: WindowSize;
  /** Carpeta donde crear el perfil (`jav-web-*`). Por defecto `os.tmpdir()`. */
  tmpRoot?: string;
  /** Variables de las que se copian solo `PATH` (y `SystemRoot` en Windows). Por defecto `process.env`. */
  baseEnv?: Env;
  platform?: NodeJS.Platform;
}

export interface ChromeProcess {
  child: ChildProcess;
  profile: string;
  sink: Sink;
  /** fd 3 del hijo: lo que escribimos (comandos CDP). */
  input: Writable;
  /** fd 4 del hijo: lo que lee el servidor (respuestas y eventos). */
  output: Readable;
  /** Resuelve cuando el proceso ha salido (o ya había salido). */
  exited: Promise<void>;
  /** Mata el grupo de procesos, espera ≤ 2 s, cierra el sumidero y borra el perfil. Idempotente. */
  kill(): Promise<void>;
}

const EXIT_WAIT_MS = 2000;

/** Mata el grupo de procesos del hijo (líder por `detached`); en Windows, el árbol con `taskkill`. */
export function killGroup(child: ChildProcess, platform: NodeJS.Platform): void {
  if (child.pid === undefined) return;
  if (platform === "win32") {
    try {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => {});
    } catch {
      /* ya no existe */
    }
    return;
  }
  try {
    // Grupo entero (renderers, GPU, utilidades): el hijo es líder de su grupo por `detached`.
    process.kill(-child.pid, "SIGKILL");
  } catch {
    try {
      child.kill("SIGKILL");
    } catch {
      /* ya no existe */
    }
  }
}

/** Lanza Chrome. Si algo falla al arrancar, no deja perfil, sumidero ni proceso. */
export async function launchChrome(options: LaunchOptions): Promise<ChromeProcess> {
  const platform = options.platform ?? process.platform;
  const profile = await mkdtemp(join(options.tmpRoot ?? tmpdir(), "jav-web-"));
  let sink: Sink | null = null;
  try {
    await chmod(profile, 0o700);
    await mkdir(join(profile, "tmp"), { mode: 0o700 });
    sink = await startSink();
    const child = spawn(options.chromePath, chromeArgs(profile, sink.port, options.size), {
      stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
      detached: platform !== "win32",
      env: chromeEnv(profile, platform, options.baseEnv ?? process.env),
      windowsHide: true,
    });
    const input = child.stdio[3] as Writable | null;
    const output = child.stdio[4] as Readable | null;
    let done = false;
    const exited = new Promise<void>((resolve) => {
      child.once("exit", () => ((done = true), resolve()));
      // Un spawn fallido (ENOENT, EACCES) no emite `exit`.
      child.once("error", () => ((done = true), resolve()));
    });
    input?.on("error", () => {});
    output?.on("error", () => {});
    const ownSink = sink;
    let killing: Promise<void> | null = null;
    const kill = () => {
      killing ??= (async () => {
        if (!done) killGroup(child, platform);
        await Promise.race([exited, new Promise<void>((r) => setTimeout(r, EXIT_WAIT_MS).unref())]);
        // Los nietos que sobrevivieran al líder siguen en el grupo: segunda pasada.
        if (platform !== "win32" && child.pid !== undefined) {
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {
            /* grupo vacío */
          }
        }
        input?.destroy();
        output?.destroy();
        await ownSink.close();
        await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      })();
      return killing;
    };
    if (!input || !output) {
      await kill();
      throw new Error("el navegador no abrió el canal de depuración");
    }
    return { child, profile, sink: ownSink, input, output, exited, kill };
  } catch (err) {
    await sink?.close();
    await rm(profile, { recursive: true, force: true });
    throw err;
  }
}
