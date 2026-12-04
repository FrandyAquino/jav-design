// Perfil del navegador de captura (spec 066 · D10; F2-T3). Persistente en `JAV_PRIVATE_DIR/capture-profile`
// (carpeta 0700 del propio proceso, nunca un enlace), separado del perfil del editor y del Chrome personal. El
// escritorio y `npm start` pueden compartir `~/.jav-design/private`: un candado (`capture-profile.lock`, escrito en un
// temporal y publicado con `link` exclusivo; pid + `JAV_INSTANCE_ID`) impide que dos instancias abran el mismo perfil a la vez. «Cerrar sesión y borrar datos»
// borra la carpeta entera sin seguir enlaces y solo si es la ruta esperada. Con «Recordar sesiones» apagado se
// usa `tempProfile()`: un perfil temporal 0700 que `launchHeadedChrome` borra siempre (como 025).
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { chmod, link, lstat, mkdir, mkdtemp, open, realpath, rename, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CaptureError } from "./captureSource.ts";

export const CAPTURE_PROFILE_DIR = "capture-profile";
export const CAPTURE_PROFILE_LOCK = "capture-profile.lock";
/** Texto fijo (sin rutas ni detalles del sistema) cuando la carpeta del perfil no es la que debe ser. */
export const CAPTURE_PROFILE_INVALID = "La carpeta del navegador de captura no es válida. Revisa los permisos de la carpeta privada de Jav.";
const LOCK_MAX_BYTES = 512;

/** Error con texto fijo: nunca la ruta ni el `message` del sistema. */
export class CaptureProfileError extends Error {
  constructor() {
    super(CAPTURE_PROFILE_INVALID);
    this.name = "CaptureProfileError";
  }
}

export interface ProfileDeps {
  /** Pid propio (por defecto `process.pid`). */
  pid?: number;
  /** `JAV_INSTANCE_ID` de esta instancia (informativo: la vida la decide el pid). */
  instanceId?: string | null;
  /** ¿Vive ese proceso? Por defecto `process.kill(pid, 0)` (EPERM = vive, de otro usuario). */
  isAlive?: (pid: number) => boolean;
  /** Uid esperado del dueño de la carpeta (por defecto `process.getuid()`; sin él, no se comprueba). */
  uid?: number | null;
}

const errCode = (e: unknown) => (typeof (e as { code?: unknown })?.code === "string" ? (e as { code: string }).code : "");

function defaultAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return errCode(e) === "EPERM";
  }
}

const ownUid = (deps: ProfileDeps) => (deps.uid !== undefined ? deps.uid : typeof process.getuid === "function" ? process.getuid() : null);

export function captureProfileDir(privateDir: string): string {
  return join(privateDir, CAPTURE_PROFILE_DIR);
}

/**
 * Carpeta privada: se crea 0700 si falta; nunca un enlace ni algo que no sea carpeta; del uid del proceso (si se
 * sabe) y, si ya existía con permisos más abiertos, se deja en 0700 (como el perfil).
 */
async function ensurePrivateDir(privateDir: string, deps: ProfileDeps): Promise<void> {
  await mkdir(privateDir, { recursive: true, mode: 0o700 });
  const st = await lstat(privateDir);
  if (!st.isDirectory() || st.isSymbolicLink()) throw new CaptureProfileError();
  const uid = ownUid(deps);
  if (uid !== null && st.uid !== uid) throw new CaptureProfileError();
  if ((st.mode & 0o777) !== 0o700) await chmod(privateDir, 0o700);
}

/** Comprueba que `dir` es una carpeta real del proceso, sin enlace y con `realpath` = la ruta esperada; deja 0700. */
async function checkProfileDir(privateDir: string, dir: string, deps: ProfileDeps): Promise<void> {
  const st = await lstat(dir);
  if (!st.isDirectory() || st.isSymbolicLink()) throw new CaptureProfileError();
  const uid = ownUid(deps);
  if (uid !== null && st.uid !== uid) throw new CaptureProfileError();
  if ((await realpath(dir)) !== join(await realpath(privateDir), CAPTURE_PROFILE_DIR)) throw new CaptureProfileError();
  if ((st.mode & 0o777) !== 0o700) await chmod(dir, 0o700);
}

/**
 * Prepara el perfil persistente y devuelve su ruta: crea la carpeta 0700 si falta, rechaza un enlace o una carpeta
 * ajena (`CaptureProfileError`) y corrige permisos más abiertos a 0700.
 */
export async function ensureProfile(privateDir: string, deps: ProfileDeps = {}): Promise<string> {
  const dir = captureProfileDir(privateDir);
  try {
    await ensurePrivateDir(privateDir, deps);
    await mkdir(dir, { mode: 0o700 }).catch((e: unknown) => {
      if (errCode(e) !== "EEXIST") throw e;
    });
    await checkProfileDir(privateDir, dir, deps);
    return dir;
  } catch (e) {
    if (e instanceof CaptureProfileError) throw e;
    throw new CaptureProfileError();
  }
}

/** Un candado ilegible que es un archivo normal y se tocó hace menos de esto cuenta como ocupado (otro lo escribe). */
export const LOCK_FRESH_MS = 10_000;

/** Lectura del candado: identidad (`ino`) para no quitar nunca uno distinto del que se juzgó. */
type LockRead =
  | { kind: "none" }
  | { kind: "ok"; pid: number; token: string; ino: number }
  /** Ilegible, roto, enlace o no regular. `fresh` = archivo normal modificado hace menos de `LOCK_FRESH_MS`. */
  | { kind: "bad"; ino: number | null; fresh: boolean };

async function badRead(path: string): Promise<LockRead> {
  try {
    const st = await lstat(path);
    return { kind: "bad", ino: st.ino, fresh: st.isFile() && Date.now() - st.mtimeMs < LOCK_FRESH_MS };
  } catch (e) {
    return errCode(e) === "ENOENT" ? { kind: "none" } : { kind: "bad", ino: null, fresh: false };
  }
}

/** Lee el candado sin seguir enlaces y con tope. */
async function readLock(path: string): Promise<LockRead> {
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (e) {
    return errCode(e) === "ENOENT" ? { kind: "none" } : badRead(path);
  }
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.size > LOCK_MAX_BYTES) return badRead(path);
    const buf = Buffer.alloc(LOCK_MAX_BYTES + 1);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    const bad: LockRead = { kind: "bad", ino: st.ino, fresh: Date.now() - st.mtimeMs < LOCK_FRESH_MS };
    if (bytesRead > LOCK_MAX_BYTES) return bad;
    let raw: unknown;
    try {
      raw = JSON.parse(buf.subarray(0, bytesRead).toString("utf8"));
    } catch {
      return bad;
    }
    if (!raw || typeof raw !== "object") return bad;
    const { pid, token } = raw as Record<string, unknown>;
    if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0 || typeof token !== "string") return bad;
    return { kind: "ok", pid, token, ino: st.ino };
  } catch {
    return badRead(path);
  } finally {
    await handle.close().catch(() => {});
  }
}

/** ¿Está ocupado por otro? Otro pid vivo, o un archivo ilegible recién tocado (alguien lo está escribiendo). */
function occupied(info: LockRead, deps: ProfileDeps): boolean {
  const pid = deps.pid ?? process.pid;
  if (info.kind === "ok") return info.pid !== pid && (deps.isAlive ?? defaultAlive)(info.pid);
  return info.kind === "bad" && info.fresh;
}

/** ¿Tiene el candado otro proceso vivo? (El propio pid nunca cuenta como ajeno.) */
async function lockedByOther(privateDir: string, deps: ProfileDeps): Promise<boolean> {
  return occupied(await readLock(join(privateDir, CAPTURE_PROFILE_LOCK)), deps);
}

/**
 * Quita el candado solo si sigue siendo el que se juzgó (mismo `ino` y, si lo tenía, mismo token). Se aparta con
 * `rename` (atómico) a un nombre propio, se vuelve a leer ahí y, si resultó ser otro (lo cambiaron entre la lectura
 * y el `rename`), se devuelve a su sitio con `link` exclusivo. Así nunca se borra el candado nuevo de otro.
 */
async function removeIfSame(privateDir: string, path: string, judged: { ino: number | null; token?: string }): Promise<void> {
  if (judged.ino === null) return;
  const grave = join(privateDir, `${CAPTURE_PROFILE_LOCK}.${randomBytes(8).toString("hex")}.old`);
  try {
    await rename(path, grave);
  } catch {
    return;
  }
  const now = await readLock(grave);
  const ino = now.kind === "ok" || now.kind === "bad" ? now.ino : null;
  const same = ino === judged.ino && (judged.token === undefined || (now.kind === "ok" && now.token === judged.token));
  if (!same) await link(grave, path).catch(() => {});
  await unlink(grave).catch(() => {});
}

export interface ProfileLock {
  /** Suelta el candado si sigue siendo el nuestro. Idempotente. */
  release(): Promise<void>;
}

/**
 * Toma el candado del perfil persistente. Si lo tiene otro proceso vivo (o es un archivo ilegible recién tocado)
 * → `CaptureError("profileLocked")`; si el pid que lo tomó ya no vive (o el archivo está roto y viejo, o es un
 * enlace) se recupera. El candado se escribe entero en un temporal y se publica con `link` (exclusivo): nunca existe
 * a medias.
 */
export async function lockProfile(privateDir: string, deps: ProfileDeps = {}): Promise<ProfileLock> {
  const path = join(privateDir, CAPTURE_PROFILE_LOCK);
  const pid = deps.pid ?? process.pid;
  const token = randomBytes(12).toString("hex");
  const body = `${JSON.stringify({ pid, instance: deps.instanceId ?? null, token })}\n`;
  try {
    await ensurePrivateDir(privateDir, deps);
  } catch {
    throw new CaptureProfileError();
  }
  const tmp = join(privateDir, `${CAPTURE_PROFILE_LOCK}.${token}.tmp`);
  try {
    const handle = await open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
      await handle.writeFile(body, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    await unlink(tmp).catch(() => {});
    throw new CaptureProfileError();
  }
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await link(tmp, path);
      } catch (e) {
        if (errCode(e) !== "EEXIST") throw new CaptureProfileError();
        const info = await readLock(path);
        if (info.kind === "none") continue;
        if (occupied(info, deps)) throw new CaptureError("profileLocked");
        // Huérfano (o nuestro de una apertura anterior): se quita solo si sigue siendo ese mismo, y se reintenta.
        await removeIfSame(privateDir, path, info.kind === "ok" ? { ino: info.ino, token: info.token } : { ino: info.ino });
        continue;
      }
      let released = false;
      return {
        async release() {
          if (released) return;
          released = true;
          const info = await readLock(path);
          if (info.kind === "ok" && info.token === token) await removeIfSame(privateDir, path, { ino: info.ino, token });
        },
      };
    }
    throw new CaptureError("profileLocked");
  } finally {
    await unlink(tmp).catch(() => {});
  }
}

/**
 * «Cerrar sesión y borrar datos»: borra el perfil persistente entero y lo vuelve a crear vacío en 0700. Quien llama
 * cierra antes el navegador. No borra si el candado es de otro proceso vivo (`profileLocked`) ni si la carpeta no es
 * la ruta esperada dentro de `realpath(privateDir)` (`CaptureProfileError`). `rm` no sigue enlaces: un enlace dentro
 * del perfil se borra y su destino sobrevive.
 */
export async function clearProfile(privateDir: string, deps: ProfileDeps = {}): Promise<void> {
  if (await lockedByOther(privateDir, deps)) throw new CaptureError("profileLocked");
  const dir = captureProfileDir(privateDir);
  try {
    await ensurePrivateDir(privateDir, deps);
    let exists = true;
    try {
      await checkProfileDir(privateDir, dir, deps);
    } catch (e) {
      if (errCode(e) !== "ENOENT") throw e;
      exists = false;
    }
    if (exists) await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch (e) {
    if (e instanceof CaptureProfileError) throw e;
    throw new CaptureProfileError();
  }
  await ensureProfile(privateDir, deps);
}

/** Perfil temporal 0700 (`jav-capture-*`) para «Recordar sesiones» apagado; lo borra `launchHeadedChrome`. */
export async function tempProfile(tmpRoot: string = tmpdir()): Promise<string> {
  const dir = await mkdtemp(join(tmpRoot, "jav-capture-"));
  try {
    await chmod(dir, 0o700);
  } catch (e) {
    await rm(dir, { recursive: true, force: true });
    throw e;
  }
  return dir;
}
