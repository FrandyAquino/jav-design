/**
 * Historial duradero de un documento abierto en el IDE (Sprint 7 · R1).
 *
 * El servidor de una sesión vive en una carpeta temporal que se borra al cerrar; su historial (deshacer/rehacer y
 * versiones con nombre) no. Va a una carpeta privada del `globalStorage` de la extensión, una por documento:
 *
 * ```
 * <globalStorage>/history/                 0700
 *   <clave>/                               0700  clave = sha256 de la identidad del archivo (sin rutas en el nombre)
 *     owners/<token>.json                  0600  quién lo tiene abierto: { hostPid, serverPid }
 *     data/.jav-history/documento/…        lo que escribe `DocStore` (`historyParent`), con sus topes y modos
 * ```
 *
 * Exclusión entre ventanas y procesos: cada sesión deja un archivo de dueño con nombre propio y luego mira los demás.
 * Un dueño vivo (proceso del host o del servidor que sigue en marcha) → `busy` y la sesión se abre con historial solo de
 * la sesión. Un dueño muerto se borra: su nombre es único, así que nunca se borra el de otra sesión viva. Si dos sesiones
 * reclaman a la vez, las dos ven a la otra y ceden (conservador, nunca dos escritores del mismo diario). Un pid
 * reutilizado por otro proceso cuenta como vivo: falso «ocupado», nunca corrupción.
 */
import { createHash, randomBytes } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { chmod, lstat, mkdir, open, readdir, readFile, realpath, rename, unlink } from "node:fs/promises";
import { join } from "node:path";

const KEY_RE = /^[0-9a-f]{32}$/;
const OWNER_RE = /^([0-9a-f]{24})\.json$/;
/** Un archivo de dueño ilegible más reciente que esto podría estar escribiéndose: cuenta como vivo. */
const MALFORMED_GRACE_MS = 60_000;
const NOFOLLOW = fsConstants.O_NOFOLLOW ?? 0;

/** Tokens de las sesiones de este proceso que siguen abiertas (un mismo pid de host puede tener varias). */
const liveTokens = new Set<string>();

/** Lo mínimo de `vscode.Uri` que hace falta (las pruebas pasan objetos simples). */
export interface UriLike {
  scheme: string;
  fsPath: string;
  toString(): string;
}

/**
 * Identidad estable de un documento: ruta real para `file:` (enlaces y `..` resueltos), la URI canónica del IDE para
 * otros esquemas. `untitled:` no tiene identidad: «Sin título-1» se reutiliza para documentos distintos.
 */
export async function documentIdentity(uri: UriLike): Promise<string | null> {
  if (uri.scheme === "untitled") return null;
  if (uri.scheme === "file") {
    const real = await realpath(uri.fsPath).catch(() => uri.fsPath);
    return `file:${real}`;
  }
  return uri.toString();
}

/** Clave de la carpeta: huella de la identidad, sin ninguna parte del nombre ni de la ruta. */
export function historyKey(identity: string): string {
  return createHash("sha256").update(`jav-ide-history\0${identity}`, "utf8").digest("hex").slice(0, 32);
}

export function historyRoot(storageDir: string): string {
  return join(storageDir, "history");
}

export interface HistoryClaim {
  /** Carpeta que el servidor recibe como `JAV_IDE_HISTORY_DIR` (contiene `.jav-history/`). */
  readonly dataDir: string;
  /** Anota el pid del servidor: mientras siga vivo (aunque el host haya caído), nadie más escribe el diario. */
  setServerPid(pid: number): Promise<void>;
  /** Deja de ser dueño (después de que el servidor salga). Idempotente. */
  release(): Promise<void>;
}

export type ClaimResult = { kind: "ok"; claim: HistoryClaim } | { kind: "busy" };

export interface ClaimOptions {
  /** Pid del host (por defecto, este proceso). */
  hostPid?: number;
  /** ¿Sigue vivo un proceso? (pruebas). */
  alive?: (pid: number) => boolean;
}

export function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: existe, pero es de otro usuario.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Crea (o comprueba) una carpeta privada que no sea un enlace. */
async function privateDir(path: string): Promise<void> {
  await mkdir(path, { mode: 0o700 }).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "EEXIST") throw err;
  });
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("la carpeta del historial no es una carpeta normal");
  if ((info.mode & 0o077) !== 0) await chmod(path, 0o700).catch(() => {});
}

/** Escribe el archivo de dueño entero de una vez (temporal + `rename`): quien lo lea lo ve completo o no lo ve. */
async function writeOwner(file: string, body: { hostPid: number; serverPid: number | null }): Promise<void> {
  const tmp = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  const handle = await open(tmp, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | NOFOLLOW, 0o600);
  try {
    await handle.writeFile(JSON.stringify(body) + "\n");
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await rename(tmp, file);
  } catch (err) {
    await unlink(tmp).catch(() => {});
    throw err;
  }
}

type OwnerState = "live" | "stale";

async function ownerState(file: string, token: string, hostPid: number, alive: (pid: number) => boolean): Promise<OwnerState> {
  const info = await lstat(file).catch(() => null);
  if (!info) return "stale";
  if (!info.isFile()) return "live";
  const body =
    info.size <= 4096
      ? await readFile(file, "utf8")
          .then((raw) => JSON.parse(raw) as { hostPid?: unknown; serverPid?: unknown } | null)
          .catch(() => null)
      : null;
  const host = typeof body?.hostPid === "number" ? body.hostPid : null;
  const server = typeof body?.serverPid === "number" ? body.serverPid : null;
  if (host === null) return Date.now() - info.mtimeMs < MALFORMED_GRACE_MS ? "live" : "stale";
  if (server !== null && alive(server)) return "live";
  // Mismo host: lo decide la lista de sesiones abiertas de este proceso (su pid siempre «vive»).
  if (host === hostPid) return liveTokens.has(token) ? "live" : "stale";
  return alive(host) ? "live" : "stale";
}

/**
 * Reclama el historial de `key`. `busy` si otra sesión viva (otra ventana, otro host, un servidor que aún guarda) lo
 * tiene: quien llama abre con historial solo de la sesión y lo avisa.
 */
export async function claimHistory(storageDir: string, key: string, options: ClaimOptions = {}): Promise<ClaimResult> {
  if (!KEY_RE.test(key)) throw new Error("clave de historial inválida");
  const hostPid = options.hostPid ?? process.pid;
  const alive = options.alive ?? processAlive;
  const root = historyRoot(storageDir);
  await privateDir(storageDir);
  await privateDir(root);
  const base = join(root, key);
  await privateDir(base);
  const owners = join(base, "owners");
  await privateDir(owners);
  const dataDir = join(base, "data");
  await privateDir(dataDir);

  const token = randomBytes(12).toString("hex");
  const mine = join(owners, `${token}.json`);
  liveTokens.add(token);
  try {
    await writeOwner(mine, { hostPid, serverPid: null });
    let busy = false;
    for (const name of await readdir(owners)) {
      const file = join(owners, name);
      if (name.endsWith(".tmp")) {
        // Temporal de una escritura cortada: solo si es viejo (uno reciente puede ser de una sesión arrancando).
        const info = await lstat(file).catch(() => null);
        if (info && Date.now() - info.mtimeMs > MALFORMED_GRACE_MS) await unlink(file).catch(() => {});
        continue;
      }
      const m = OWNER_RE.exec(name);
      if (!m || m[1] === token) continue;
      if ((await ownerState(file, m[1]!, hostPid, alive)) === "live") busy = true;
      else await unlink(file).catch(() => {});
    }
    if (busy) {
      await unlink(mine).catch(() => {});
      liveTokens.delete(token);
      return { kind: "busy" };
    }
  } catch (err) {
    await unlink(mine).catch(() => {});
    liveTokens.delete(token);
    throw err;
  }

  let released = false;
  return {
    kind: "ok",
    claim: {
      dataDir,
      async setServerPid(pid: number) {
        if (released) return;
        await writeOwner(mine, { hostPid, serverPid: pid });
      },
      async release() {
        if (released) return;
        released = true;
        await unlink(mine).catch(() => {});
        liveTokens.delete(token);
      },
    },
  };
}
