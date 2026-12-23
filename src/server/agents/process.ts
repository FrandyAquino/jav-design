import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";

// Lanzar y parar los CLI de agentes (Claude Code, Codex) en macOS, Linux y Windows (Sprint 7 · escritorio).
//
// Windows no ejecuta `.cmd`/`.bat` sin `cmd.exe` (Node lo rechaza con EINVAL desde CVE-2024-27980) y pasar por
// `cmd.exe` exige escapar argumentos con JSON, comillas y `%`: un error ahí es inyección de órdenes. Por eso aquí
// **nunca** se usa una shell: los atajos de npm (`claude.cmd`, `codex.cmd`) se leen para sacar el script que
// lanzan y se ejecuta ese script con Node directamente; un `.cmd` que no es un atajo de npm se rechaza.

type Platform = NodeJS.Platform;
type Env = Readonly<Record<string, string | undefined>>;

/** Extensiones que se pueden lanzar en Windows, en el orden de `PATHEXT` (solo estas, aunque `PATHEXT` traiga más). */
const WIN_LAUNCHABLE = [".exe", ".com", ".cmd", ".bat"] as const;
const DEFAULT_PATHEXT = ".COM;.EXE;.BAT;.CMD";
/** Un atajo de npm ocupa ~1 KB; más que esto no es un atajo. */
const MAX_SHIM_BYTES = 64 * 1024;

export interface LookupEnv {
  platform: Platform;
  env: Env;
  home: string;
  /** ¿Archivo regular? (siguiendo enlaces: los binarios de Homebrew o de npm suelen ser enlaces). */
  isFile: (path: string) => boolean;
}

const pathOf = (platform: Platform) => (platform === "win32" ? win32 : posix);

/** Carpetas donde se buscan los CLI: el PATH (solo absolutas, nunca `node_modules`) y las de instalación habituales. */
export function executableDirs({ platform, env, home }: Omit<LookupEnv, "isFile">): string[] {
  const p = pathOf(platform);
  const pathVar = platform === "win32" ? (env.Path ?? env.PATH ?? "") : (env.PATH ?? "");
  const extra =
    platform === "win32"
      ? [p.join(home, ".local", "bin"), ...(env.APPDATA ? [p.join(env.APPDATA, "npm")] : [])]
      : [p.join(home, ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  const seen = new Set<string>();
  const dirs: string[] = [];
  for (const raw of [...pathVar.split(p.delimiter), ...extra]) {
    const dir = raw.trim().replace(/^"(.*)"$/, "$1");
    // Relativas (`.` incluida) no: el directorio de trabajo podría colar un binario.
    if (!dir || !p.isAbsolute(dir)) continue;
    // `npm run` antepone node_modules/.bin de cada carpeta ancestro: ahí suele haber CLIs viejos
    // (o ajenos al proyecto) que taparían el instalado globalmente.
    if (dir.split(/[\\/]/).includes("node_modules")) continue;
    const key = platform === "win32" ? dir.toLowerCase() : dir;
    if (seen.has(key)) continue;
    seen.add(key);
    dirs.push(dir);
  }
  return dirs;
}

/** Extensiones a probar en Windows, en el orden de `PATHEXT`, filtradas a las que Jav sabe lanzar. */
export function windowsExtensions(env: Env): string[] {
  const listed = (env.PATHEXT ?? DEFAULT_PATHEXT).split(";").map((e) => e.trim().toLowerCase()).filter((e) => /^\.[a-z0-9]+$/.test(e));
  const ordered = listed.filter((e): e is (typeof WIN_LAUNCHABLE)[number] => (WIN_LAUNCHABLE as readonly string[]).includes(e));
  return ordered.length ? [...new Set(ordered)] : [".exe", ".cmd"];
}

/** Primer ejecutable `name` en las carpetas de `executableDirs`; en Windows prueba cada extensión de `PATHEXT`. */
export function findExecutable(name: string, lookup: LookupEnv): string | null {
  if (!/^[\w.-]+$/.test(name)) return null;
  const p = pathOf(lookup.platform);
  const exts = lookup.platform === "win32" ? (p.extname(name) ? [""] : windowsExtensions(lookup.env)) : [""];
  for (const dir of executableDirs(lookup)) {
    for (const ext of exts) {
      const file = p.join(dir, name + ext);
      if (lookup.isFile(file)) return file;
    }
  }
  return null;
}

export const isRegularFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** Búsqueda con el entorno real del proceso. */
export function systemLookup(): LookupEnv {
  return { platform: process.platform, env: process.env, home: homedir(), isFile: isRegularFile };
}

/**
 * Script al que llama un atajo `.cmd` de npm/cmd-shim (`"%dp0%\node_modules\…\cli.js" %*` o, en los antiguos,
 * `"%~dp0\…" %*`), relativo a la carpeta del atajo. `null` si el texto no tiene esa forma o la ruta trae variables,
 * comillas o saltos (nada que haya que expandir).
 */
export function parseNpmCmdShim(text: string): string | null {
  const re = /"%(?:dp0%|~dp0)\\([^"%\r\n]+)"\s+%\*/g;
  let last: string | null = null;
  for (let m = re.exec(text); m; m = re.exec(text)) last = m[1]!;
  if (!last) return null;
  if (/[<>|&^!]/.test(last) || win32.isAbsolute(last)) return null;
  return last;
}

export interface Launch {
  command: string;
  args: string[];
}

export interface LaunchEnv {
  platform: Platform;
  /** Texto de un archivo pequeño, o `null` si no es un archivo regular legible. */
  readSmallText: (path: string) => string | null;
  isFile: (path: string) => boolean;
  /** Node para scripts `.js` de atajos sin `node.exe` al lado. */
  findNode: () => string | null;
}

export class LaunchError extends Error {}

/**
 * Orden real a lanzar para `bin` con `args`, sin shell. En macOS y Linux, tal cual. En Windows, `.exe`/`.com` tal cual;
 * un `.cmd`/`.bat` solo si es un atajo de npm: se lanza Node (el `node.exe` de al lado, si está) con su script.
 */
export function resolveLaunch(bin: string, args: readonly string[], env: LaunchEnv): Launch {
  if (env.platform !== "win32") return { command: bin, args: [...args] };
  const ext = win32.extname(bin).toLowerCase();
  if (ext === ".exe" || ext === ".com") return { command: bin, args: [...args] };
  const name = win32.basename(bin);
  if (ext !== ".cmd" && ext !== ".bat") throw new LaunchError(`no se puede lanzar ${name}: solo .exe o atajos .cmd de npm`);
  const text = env.readSmallText(bin);
  const rel = text === null ? null : parseNpmCmdShim(text);
  if (!rel) {
    throw new LaunchError(`${name} no es un atajo de npm y Jav no lanza scripts por cmd.exe. Instala la versión .exe o el paquete de npm.`);
  }
  const dir = win32.dirname(bin);
  const target = win32.resolve(dir, rel);
  if (!env.isFile(target)) throw new LaunchError(`${name} apunta a un archivo que no existe`);
  const targetExt = win32.extname(target).toLowerCase();
  if (targetExt === ".exe") return { command: target, args: [...args] };
  if (![".js", ".cjs", ".mjs"].includes(targetExt)) throw new LaunchError(`${name} apunta a un tipo de archivo que Jav no lanza`);
  const localNode = win32.join(dir, "node.exe");
  const node = env.isFile(localNode) ? localNode : env.findNode();
  if (!node) throw new LaunchError(`${name} necesita Node.js y no se encontró node.exe en el PATH`);
  return { command: node, args: [target, ...args] };
}

/** Lee como mucho `MAX_SHIM_BYTES` de un archivo regular (sin seguir enlaces en el último tramo cuando se puede). */
export function readSmallText(path: string): string | null {
  let fd: number | undefined;
  try {
    const before = lstatSync(path, { bigint: true });
    if (!before.isFile() || before.size > BigInt(MAX_SHIM_BYTES)) return null;
    // O_NOFOLLOW no existe en Windows: ahí el `lstat` previo + la identidad de `fstat` hacen de barrera.
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const after = fstatSync(fd, { bigint: true });
    if (!after.isFile() || after.ino !== before.ino || after.dev !== before.dev) return null;
    const buf = Buffer.alloc(Math.min(Number(after.size), MAX_SHIM_BYTES));
    const n = readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, n).toString("utf8");
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function systemLaunchEnv(lookup: LookupEnv = systemLookup()): LaunchEnv {
  return {
    platform: lookup.platform,
    readSmallText,
    isFile: lookup.isFile,
    findNode: () => findExecutable("node", lookup),
  };
}

/**
 * Opciones de `spawn` por plataforma: en POSIX, grupo propio (`detached`) para poder matar al agente y a sus hijos
 * (el MCP) de una vez; en Windows no (`detached` abriría consola propia) y sin ventana de consola (`windowsHide`).
 */
export function processGroupOptions(platform: Platform): Pick<SpawnOptions, "detached" | "windowsHide"> {
  return { detached: platform !== "win32", windowsHide: true };
}

export interface KillDeps {
  platform: Platform;
  kill: (pid: number, signal: NodeJS.Signals) => void;
  spawn: (command: string, args: string[], options: SpawnOptions) => Pick<ChildProcess, "on">;
  env: Env;
}

const systemKillDeps = (): KillDeps => ({
  platform: process.platform,
  kill: (pid, signal) => process.kill(pid, signal),
  spawn: (command, args, options) => nodeSpawn(command, args, options),
  env: process.env,
});

/** `taskkill.exe` por ruta absoluta (`SystemRoot`), no por el PATH. */
export function taskkillPath(env: Env): string {
  const root = env.SystemRoot ?? env.SYSTEMROOT ?? env.windir;
  return root && win32.isAbsolute(root) ? win32.join(root, "System32", "taskkill.exe") : "taskkill.exe";
}

/**
 * Para el árbol de procesos de `pid`. POSIX: señal al grupo (`-pid`, el hijo es líder por `detached`) y, si falla, al
 * proceso. Windows no tiene grupos ni señales: `taskkill /T /F` termina el árbol entero (sin cierre ordenado).
 * Devuelve si se pudo solicitar la parada. Solo el cierre del hijo la confirma.
 */
export function killProcessTree(pid: number | undefined, signal: NodeJS.Signals = "SIGTERM", deps: KillDeps = systemKillDeps()): boolean {
  if (!pid || !Number.isInteger(pid) || pid <= 0) return false;
  if (deps.platform === "win32") {
    try {
      deps.spawn(taskkillPath(deps.env), ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => {});
    } catch {
      // Sin taskkill: al menos el proceso directo.
      try {
        deps.kill(pid, signal);
      } catch {
        return false;
      }
    }
    return true;
  }
  try {
    deps.kill(-pid, signal);
  } catch {
    if (signal === "SIGKILL") return false;
    try {
      deps.kill(pid, signal);
    } catch {
      return false;
    }
  }
  return true;
}

const STOP_GRACE_MS = 1_500;
export const PROCESS_STOP_TIMEOUT_MS = 4_000;

/** Un controlador por spawn. El líder puede salir antes de que sus pipes entreguen las últimas líneas. */
export function superviseProcess(
  child: Pick<ChildProcess, "pid" | "exitCode" | "signalCode"> & {
    once(event: "exit", listener: () => void): unknown;
    off(event: "exit", listener: () => void): unknown;
  },
  hooks: { current(): boolean; onIdle(): void; onUnconfirmed(): void; inactivityMs?: number },
  deps: KillDeps = systemKillDeps(),
) {
  const pid = child.pid;
  let exited = false;
  let disposed = false;
  let stopping = false;
  let idle: NodeJS.Timeout | undefined;
  let force: NodeJS.Timeout | undefined;
  let deadline: NodeJS.Timeout | undefined;
  const live = () => !disposed && !exited && hooks.current() && child.pid === pid && child.exitCode === null && child.signalCode === null;
  const onExit = () => {
    exited = true;
    clearTimeout(force);
    clearTimeout(idle);
  };
  child.once("exit", onExit);
  const activity = () => {
    if (!hooks.inactivityMs || stopping || !live()) return;
    clearTimeout(idle);
    idle = setTimeout(() => {
      if (live() && !stopping) hooks.onIdle();
    }, hooks.inactivityMs);
  };
  return {
    activity,
    stop() {
      if (stopping || disposed || !hooks.current()) return;
      stopping = true;
      clearTimeout(idle);
      deadline = setTimeout(() => {
        if (!disposed && hooks.current()) hooks.onUnconfirmed();
      }, PROCESS_STOP_TIMEOUT_MS);
      if (!live() || pid === undefined) return;
      killProcessTree(pid, "SIGTERM", deps);
      if (deps.platform !== "win32") force = setTimeout(() => {
        if (live()) killProcessTree(pid, "SIGKILL", deps);
      }, STOP_GRACE_MS);
    },
    dispose() {
      disposed = true;
      clearTimeout(idle);
      clearTimeout(force);
      clearTimeout(deadline);
      child.off("exit", onExit);
    },
  };
}
