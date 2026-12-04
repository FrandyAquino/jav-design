// Chrome con ventana para el navegador de captura (spec 066 · D10, D11, C7; F2-T3). Navega la persona, así que,
// a diferencia de `chrome.ts` (025), no hay sumidero ni `--host-resolver-rules`: la red la decide `Fetch` por CDP
// (`liveNet.ts`). CDP solo por pipe (fd 3 y 4), nunca un puerto. El perfil lo da `captureProfile.ts`: persistente
// (cookies cifradas con el almacén del sistema, D10) o temporal 0700 que se borra siempre.
import { type ChildProcess, spawn } from "node:child_process";
import { lstat, mkdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, sep } from "node:path";
import type { Readable, Writable } from "node:stream";
import { type WindowSize, chromeEnv, killGroup } from "./chrome.ts";

type Env = Readonly<Record<string, string | undefined>>;

export interface HeadedArgsOptions {
  /** Perfil persistente: sin `--use-mock-keychain` ni `--password-store=basic` (cookies cifradas, D10). */
  persistent: boolean;
  /** Solo para scripts de medida en el mismo proceso (F2-T14): parámetro de función, nunca entorno ni mensaje. */
  headlessForTests?: boolean;
}

/**
 * Argumentos fijos del navegador de captura. Nada de la persona ni de la página: la URL se abre por CDP.
 * Nunca `--no-sandbox`, `--remote-debugging-port`, `--remote-allow-origins` ni `--disable-web-security`.
 * Las tres banderas de fondo evitan que Chrome congele la pestaña cuando el editor la tapa (occlusion).
 */
export function headedChromeArgs(profile: string, size: WindowSize, options: HeadedArgsOptions): string[] {
  const w = Math.round(size.width), h = Math.round(size.height);
  return [
    ...(options.headlessForTests ? ["--headless=new"] : []),
    "--remote-debugging-pipe",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-sync",
    "--disable-background-networking",
    "--disable-component-update",
    "--deny-permission-prompts",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling",
    // Temporal: como 025 (sin Llavero; el perfil se borra al cerrar). Persistente: el almacén del sistema cifra.
    ...(options.persistent ? [] : ["--use-mock-keychain", "--password-store=basic"]),
    "--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication",
    `--window-size=${w},${h}`,
    "about:blank",
  ];
}

/** Variables extra por plataforma que necesita una ventana (lista cerrada). macOS no necesita ninguna. */
const PLATFORM_ENV: Readonly<Partial<Record<NodeJS.Platform, readonly string[]>>> = Object.freeze({
  linux: Object.freeze(["DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR"]),
});

const SAFE_VALUE = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 4096 && !/[\0\r\n]/.test(v);

/**
 * Entorno del navegador de captura: la base mínima de `chromeEnv` (nada de `JAV_*`, `ANTHROPIC_*`, `OPENAI_*`),
 * más la lista blanca de la plataforma. `HOME` real solo en el perfil persistente: el Llavero (macOS) y libsecret
 * (Linux) cuelgan de él y, sin almacén, Chrome cifraría las cookies con la clave fija y anularía D10.
 */
export function headedChromeEnv(platform: NodeJS.Platform, env: Env, options: { persistent: boolean; profile: string }): Record<string, string> {
  const out = chromeEnv(options.profile, platform, env);
  for (const key of PLATFORM_ENV[platform] ?? []) {
    const value = env[key];
    if (SAFE_VALUE(value)) out[key] = value;
  }
  if (options.persistent && platform !== "win32") {
    const home = env.HOME;
    if (SAFE_VALUE(home) && home.startsWith("/")) out.HOME = home;
  }
  return out;
}

export interface HeadedLaunchOptions {
  chromePath: string;
  size: WindowSize;
  /** Carpeta del perfil: la de `ensureProfile` (persistente) o la de `tempProfile` (temporal). */
  profile: string;
  persistent: boolean;
  /** Variables de las que se copian solo las permitidas. Por defecto `process.env`. */
  baseEnv?: Env;
  platform?: NodeJS.Platform;
  headlessForTests?: boolean;
}

export interface HeadedExit {
  code: number | null;
  signal: NodeJS.Signals | null;
}

export interface HeadedChromeProcess {
  child: ChildProcess;
  profile: string;
  persistent: boolean;
  /** fd 3 del hijo: comandos CDP. */
  input: Writable;
  /** fd 4 del hijo: respuestas y eventos. */
  output: Readable;
  /** Resuelve al salir (o si el arranque falló: `code: null`, `signal: null`). Sirve para distinguir `crashed`. */
  exited: Promise<HeadedExit>;
  /** Mata el grupo, espera ≤ 2 s y borra el perfil **solo** si es temporal. Idempotente. */
  kill(): Promise<void>;
}

const EXIT_WAIT_MS = 2000;

/** `profile/tmp` para `TMPDIR`: carpeta real 0700, nunca un enlace (el perfil persistente ya existía). */
async function ensureTmp(profile: string): Promise<void> {
  const dir = join(profile, "tmp");
  await mkdir(dir, { mode: 0o700 }).catch((e: unknown) => {
    if ((e as { code?: unknown })?.code !== "EEXIST") throw e;
  });
  const st = await lstat(dir);
  if (!st.isDirectory() || st.isSymbolicLink()) throw new Error("la carpeta temporal del perfil no es válida");
}

/** Nombre que da `tempProfile` (`mkdtemp` con el prefijo `jav-capture-` y seis caracteres). */
const TEMP_PROFILE_NAME = /^jav-capture-[A-Za-z0-9]{6}$/;

/**
 * ¿Es `profile` un perfil temporal que se puede borrar entero? Solo si tiene el nombre de `tempProfile`, es una
 * carpeta real (no un enlace) del uid del proceso y su ruta real cae dentro de `realpath(tmpdir())`. Con
 * `persistent: false` y otra ruta, `launchHeadedChrome` se niega a arrancar (y a borrar nada).
 */
export async function isTempProfile(profile: string): Promise<boolean> {
  try {
    if (!TEMP_PROFILE_NAME.test(basename(profile))) return false;
    const st = await lstat(profile);
    if (!st.isDirectory() || st.isSymbolicLink()) return false;
    const uid = typeof process.getuid === "function" ? process.getuid() : null;
    if (uid !== null && st.uid !== uid) return false;
    const [real, root] = await Promise.all([realpath(profile), realpath(tmpdir())]);
    return real.startsWith(root.endsWith(sep) ? root : root + sep) && TEMP_PROFILE_NAME.test(basename(real));
  } catch {
    return false;
  }
}

/** Lanza Chrome con ventana. Si falla al arrancar, no deja proceso y borra el perfil temporal. */
export async function launchHeadedChrome(options: HeadedLaunchOptions): Promise<HeadedChromeProcess> {
  const platform = options.platform ?? process.platform;
  const { profile, persistent } = options;
  // Un perfil «temporal» se borra con `rm -rf`: antes, comprobar que de verdad es uno de `tempProfile`.
  if (!persistent && !(await isTempProfile(profile))) throw new Error("el perfil temporal no es válido");
  const dropTemp = async () => {
    if (!persistent) await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  };
  try {
    await ensureTmp(profile);
    const child = spawn(options.chromePath, headedChromeArgs(profile, options.size, { persistent, headlessForTests: options.headlessForTests }), {
      stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
      detached: platform !== "win32",
      env: headedChromeEnv(platform, options.baseEnv ?? process.env, { persistent, profile }),
      windowsHide: true,
    });
    const input = child.stdio[3] as Writable | null;
    const output = child.stdio[4] as Readable | null;
    let done = false;
    const exited = new Promise<HeadedExit>((resolve) => {
      child.once("exit", (code, signal) => ((done = true), resolve({ code, signal })));
      // Un spawn fallido (ENOENT, EACCES) no emite `exit`.
      child.once("error", () => ((done = true), resolve({ code: null, signal: null })));
    });
    input?.on("error", () => {});
    output?.on("error", () => {});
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
        await dropTemp();
      })();
      return killing;
    };
    if (!input || !output) {
      await kill();
      throw new Error("el navegador no abrió el canal de depuración");
    }
    return { child, profile, persistent, input, output, exited, kill };
  } catch (err) {
    await dropTemp();
    throw err;
  }
}
